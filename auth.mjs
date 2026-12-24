/**
 * Pure WebCrypto Authentication, Google OAuth (PKCE), and D1 Account Store.
 * Zero Node.js built-in imports — runs identically on Cloudflare Workers and Node 22+.
 * Never stores mutable request-scoped state at module level.
 */

import {
  buildDeclarativePushPayload,
  isPushConfigured,
  sanitizeTimeZone,
  sendWebPushNotification
} from './push.mjs';
import {
  buildExistingAccountNoticeEmail,
  buildPasswordResetEmail,
  buildVerificationEmail,
  isEmailConfigured,
  sendTransactionalEmail
} from './email.mjs';

export const SESSION_COOKIE_NAME = 'swp_session';
export const OAUTH_STATE_COOKIE_NAME = 'swp_oauth_state';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
export const OAUTH_STATE_TTL_SECONDS = 60 * 10; // 10 minutes
export const PBKDF2_ITERATIONS = 100000; // Cloudflare Workers production WebCrypto maximum
export const MAX_SYNC_PAYLOAD_BYTES = 1500000; // 1.5 MB ceiling (safely below D1 2 MB row limit)
export const MAX_AUTH_BODY_BYTES = 16384; // 16 KB ceiling for auth/profile JSON bodies

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Precomputed valid dummy PBKDF2 hash used to equalize timing when login email does not exist
const DUMMY_SALT_B64 = 'AAAAAAAAAAAAAAAAAAAAAA';

/* ==========================================================================
   Secret & Input Helpers
   ========================================================================== */

export function isConfiguredSecret(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^your[_-]/i.test(trimmed)) return false;
  if (/^<[^>]+>$/.test(trimmed)) return false;
  if (/^(?:changeme|placeholder|replace[_-]?me|example|dummy|sample|none|null|undefined|xxx+|\.\.\.)$/i.test(trimmed)) {
    return false;
  }
  if (/your_.*_here/i.test(trimmed)) return false;
  return true;
}

export function isGoogleOAuthConfigured(env = {}) {
  return isConfiguredSecret(env?.GOOGLE_CLIENT_ID) && isConfiguredSecret(env?.GOOGLE_CLIENT_SECRET);
}

export function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function isValidEmail(email) {
  if (typeof email !== 'string' || email.length < 3 || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function deriveInitials(name, email = '') {
  const clean = String(name || '').trim();
  if (clean) {
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase().slice(0, 3);
    }
    return clean.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 2) || clean.slice(0, 2).toUpperCase();
  }
  const local = String(email || '').split('@')[0] || 'U';
  return local.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 2) || 'U';
}

export function sanitizeName(raw, email = '') {
  const clean = String(raw || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean) return clean.slice(0, 40);
  const local = String(email || '').split('@')[0] || 'User';
  return local.replace(/[._-]+/g, ' ').trim().slice(0, 40) || 'User';
}

export function sanitizeInitials(raw, fallbackName = '', email = '') {
  const clean = String(raw || '').replace(/\s+/g, '').trim().toUpperCase().slice(0, 3);
  return clean || deriveInitials(fallbackName, email);
}

export function toPublicUser(row, providers = []) {
  if (!row) return null;
  const authProviders = Array.isArray(providers) && providers.length
    ? [...new Set(providers)]
    : (row.password_hash ? ['password'] : []);
  return {
    id: row.id,
    email: row.email,
    emailVerified: Boolean(row.email_verified),
    name: row.name,
    initials: row.initials,
    avatarUrl: row.avatar_url || null,
    hasPassword: Boolean(row.password_hash),
    providers: authProviders,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/* ==========================================================================
   Base64url & WebCrypto Primitives
   ========================================================================== */

export function bytesToBase64Url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(str) {
  if (typeof str !== 'string' || !str) return null;
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  try {
    const binary = atob(normalized + pad);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function randomToken(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function sha256Base64Url(input) {
  const data = typeof input === 'string' ? encoder.encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToBase64Url(new Uint8Array(digest));
}

export async function timingSafeEqualStrings(a, b) {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(String(a ?? ''))),
    crypto.subtle.digest('SHA-256', encoder.encode(String(b ?? '')))
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(bytesA, bytesB);
  }
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

async function derivePbkdf2(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(derived)}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > PBKDF2_ITERATIONS) return false;
  const salt = base64UrlToBytes(parts[2]);
  const expected = parts[3];
  if (!salt || salt.length < 8 || !expected) return false;
  const derived = await derivePbkdf2(password, salt, iterations);
  const actual = bytesToBase64Url(derived);
  return timingSafeEqualStrings(actual, expected);
}

async function burnDummyPasswordVerify(password) {
  const salt = base64UrlToBytes(DUMMY_SALT_B64);
  if (salt) {
    await derivePbkdf2(String(password || 'dummy'), salt, PBKDF2_ITERATIONS).catch(() => {});
  }
}

/* ==========================================================================
   Cookie, Origin & Response Helpers
   ========================================================================== */

export function parseCookies(cookieHeader) {
  const out = {};
  if (typeof cookieHeader !== 'string' || !cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function serializeCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || '/'}`);
  if (options.httpOnly !== false) parts.push('HttpOnly');
  parts.push(`SameSite=${options.sameSite || 'Lax'}`);
  if (options.secure) parts.push('Secure');
  if (Number.isInteger(options.maxAge)) {
    parts.push(`Max-Age=${options.maxAge}`);
  }
  if (options.expires instanceof Date) {
    parts.push(`Expires=${options.expires.toUTCString()}`);
  }
  return parts.join('; ');
}

function isHttpsRequest(request, url) {
  if (url.protocol === 'https:') return true;
  const forwarded = request.headers.get('x-forwarded-proto');
  if (forwarded && forwarded.split(',')[0].trim().toLowerCase() === 'https') return true;
  return false;
}

export function getPublicOrigin(request, env = {}) {
  if (isConfiguredSecret(env?.PUBLIC_ORIGIN)) {
    try {
      return new URL(env.PUBLIC_ORIGIN.trim()).origin;
    } catch {
      // ignore invalid override
    }
  }
  const url = new URL(request.url);
  const proto = isHttpsRequest(request, url) ? 'https' : 'http';
  return `${proto}://${url.host}`;
}

function isSameOriginWrite(request, env = {}) {
  const originHeader = request.headers.get('origin');
  if (!originHeader) return true; // Non-browser clients / same-origin curl / fetch without Origin
  const url = new URL(request.url);
  const allowed = new Set([url.origin, getPublicOrigin(request, env)]);
  try {
    return allowed.has(new URL(originHeader).origin);
  } catch {
    return false;
  }
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  for (const [k, v] of Object.entries(extraHeaders)) {
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else if (v !== undefined && v !== null) {
      headers.set(k, String(v));
    }
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function redirectResponse(location, cookies = []) {
  const headers = new Headers({
    Location: location,
    'Cache-Control': 'no-store'
  });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

async function readBoundedJson(request, maxBytes) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { error: `Request body exceeds ${maxBytes} bytes.`, status: 413 };
  }
  let text = '';
  try {
    if (request.body && typeof request.body.getReader === 'function') {
      const reader = request.body.getReader();
      let total = 0;
      const chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { error: `Request body exceeds ${maxBytes} bytes.`, status: 413 };
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      text = decoder.decode(merged);
    } else {
      text = await request.text();
      if (encoder.encode(text).byteLength > maxBytes) {
        return { error: `Request body exceeds ${maxBytes} bytes.`, status: 413 };
      }
    }
  } catch {
    return { error: 'Could not read request body.', status: 400 };
  }
  if (!text.trim()) return { data: {} };
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: 'Request body must be a JSON object.', status: 400 };
    }
    return { data: parsed };
  } catch {
    return { error: 'Invalid JSON body.', status: 400 };
  }
}

function isMissingTableError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('no such table') || msg.includes('sqlite_error: no such table');
}

function isUniqueConstraintError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('unique constraint') || err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || err?.code === 'UNIQUE_CONSTRAINT';
}

/* ==========================================================================
   Cloudflare D1 Account Store
   ========================================================================== */

export function createD1AccountStore(db) {
  if (!db || typeof db.prepare !== 'function') return null;

  return {
    async findUserById(id) {
      return await db.prepare(
        'SELECT id, email, email_verified, name, initials, avatar_url, password_hash, created_at, updated_at FROM users WHERE id = ?'
      ).bind(id).first() || null;
    },

    async findUserByEmail(email) {
      return await db.prepare(
        'SELECT id, email, email_verified, name, initials, avatar_url, password_hash, created_at, updated_at FROM users WHERE email = ?'
      ).bind(email).first() || null;
    },

    async findOAuthAccount(provider, providerAccountId) {
      return await db.prepare(
        'SELECT provider, provider_account_id, user_id, email, created_at FROM oauth_accounts WHERE provider = ? AND provider_account_id = ?'
      ).bind(provider, providerAccountId).first() || null;
    },

    async listUserProviders(user) {
      if (!user) return [];
      const providers = user.password_hash ? ['password'] : [];
      const res = await db.prepare(
        'SELECT provider FROM oauth_accounts WHERE user_id = ?'
      ).bind(user.id).all();
      for (const row of res?.results || []) {
        if (row?.provider && !providers.includes(row.provider)) providers.push(row.provider);
      }
      return providers;
    },

    async createUser({ id, email, emailVerified = false, name, initials, avatarUrl = null, passwordHash = null, nowIso }) {
      const statements = [
        db.prepare(
          'INSERT INTO users (id, email, email_verified, name, initials, avatar_url, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, email, emailVerified ? 1 : 0, name, initials, avatarUrl, passwordHash, nowIso, nowIso),
        db.prepare(
          'INSERT INTO user_data (user_id, events_json, tasks_json, settings_json, version, updated_at) VALUES (?, ?, ?, ?, 0, ?)'
        ).bind(id, '[]', '[]', '{}', nowIso)
      ];
      if (typeof db.batch === 'function') {
        await db.batch(statements);
      } else {
        for (const stmt of statements) await stmt.run();
      }
      return this.findUserById(id);
    },

    async linkOAuthAccount({ provider, providerAccountId, userId, email, nowIso }) {
      await db.prepare(
        'INSERT OR IGNORE INTO oauth_accounts (provider, provider_account_id, user_id, email, created_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(provider, providerAccountId, userId, email, nowIso).run();
    },

    async updateUser(userId, fields, nowIso) {
      const sets = [];
      const vals = [];
      if (fields.name !== undefined) { sets.push('name = ?'); vals.push(fields.name); }
      if (fields.initials !== undefined) { sets.push('initials = ?'); vals.push(fields.initials); }
      if (fields.avatarUrl !== undefined) { sets.push('avatar_url = ?'); vals.push(fields.avatarUrl); }
      if (fields.emailVerified !== undefined) { sets.push('email_verified = ?'); vals.push(fields.emailVerified ? 1 : 0); }
      if (fields.passwordHash !== undefined) { sets.push('password_hash = ?'); vals.push(fields.passwordHash); }
      if (!sets.length) return this.findUserById(userId);
      sets.push('updated_at = ?');
      vals.push(nowIso, userId);
      await db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
      return this.findUserById(userId);
    },

    async deleteUser(userId) {
      // Explicit child deletes alongside ON DELETE CASCADE in case PRAGMA foreign_keys is off per connection
      const statements = [
        db.prepare('DELETE FROM push_sent_log WHERE subscription_id IN (SELECT id FROM push_subscriptions WHERE user_id = ?)').bind(userId),
        db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(userId),
        db.prepare('DELETE FROM calendar_feeds WHERE user_id = ?').bind(userId),
        db.prepare('DELETE FROM auth_tokens WHERE user_id = ?').bind(userId),
        db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
        db.prepare('DELETE FROM oauth_accounts WHERE user_id = ?').bind(userId),
        db.prepare('DELETE FROM user_data WHERE user_id = ?').bind(userId),
        db.prepare('DELETE FROM users WHERE id = ?').bind(userId)
      ];
      if (typeof db.batch === 'function') {
        await db.batch(statements);
      } else {
        for (const stmt of statements) await stmt.run();
      }
    },

    async deleteAllSessionsForUser(userId) {
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
    },

    async createSession({ id, userId, tokenHash, expiresAt, nowIso, userAgent = null }) {
      await db.prepare(
        'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(id, userId, tokenHash, expiresAt, nowIso, nowIso, userAgent).run();
    },

    async findSessionByTokenHash(tokenHash) {
      return await db.prepare(
        'SELECT id, user_id, token_hash, expires_at, created_at, last_seen_at, user_agent FROM sessions WHERE token_hash = ?'
      ).bind(tokenHash).first() || null;
    },

    async touchSession(sessionId, nowIso) {
      await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(nowIso, sessionId).run();
    },

    async deleteSessionByTokenHash(tokenHash) {
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    },

    async deleteSessionById(sessionId) {
      await db.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
    },

    async purgeExpiredSessions(nowIso) {
      await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(nowIso).run();
    },

    async getUserData(userId) {
      const row = await db.prepare(
        'SELECT user_id, events_json, tasks_json, settings_json, version, updated_at FROM user_data WHERE user_id = ?'
      ).bind(userId).first();
      if (!row) return null;
      return {
        events: safeJsonParse(row.events_json, []),
        tasks: safeJsonParse(row.tasks_json, []),
        settings: safeJsonParse(row.settings_json, {}),
        version: Number(row.version) || 0,
        updatedAt: row.updated_at
      };
    },

    async saveUserData(userId, { events, tasks, settings, baseVersion = null, force = false, nowIso }) {
      const eventsJson = JSON.stringify(events);
      const tasksJson = JSON.stringify(tasks);
      const settingsJson = JSON.stringify(settings);

      const existing = await this.getUserData(userId);
      if (!existing) {
        const nextVersion = 1;
        await db.prepare(
          'INSERT INTO user_data (user_id, events_json, tasks_json, settings_json, version, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).bind(userId, eventsJson, tasksJson, settingsJson, nextVersion, nowIso).run();
        return { ok: true, version: nextVersion, updatedAt: nowIso };
      }

      if (!force && baseVersion !== null && baseVersion !== undefined && Number(baseVersion) !== existing.version) {
        return { ok: false, conflict: true, current: existing };
      }

      const nextVersion = existing.version + 1;
      if (!force && baseVersion !== null && baseVersion !== undefined) {
        const res = await db.prepare(
          'UPDATE user_data SET events_json = ?, tasks_json = ?, settings_json = ?, version = ?, updated_at = ? WHERE user_id = ? AND version = ?'
        ).bind(eventsJson, tasksJson, settingsJson, nextVersion, nowIso, userId, Number(baseVersion)).run();
        if (res?.meta && typeof res.meta.changes === 'number' && res.meta.changes === 0) {
          const latest = await this.getUserData(userId);
          return { ok: false, conflict: true, current: latest || existing };
        }
      } else {
        await db.prepare(
          'UPDATE user_data SET events_json = ?, tasks_json = ?, settings_json = ?, version = ?, updated_at = ? WHERE user_id = ?'
        ).bind(eventsJson, tasksJson, settingsJson, nextVersion, nowIso, userId).run();
      }
      return { ok: true, version: nextVersion, updatedAt: nowIso };
    },

    // Calendar WebCal feeds (hashed tokens only)
    async getCalendarFeedByUserId(userId) {
      return await db.prepare(
        'SELECT id, user_id, token_hash, label, created_at, rotated_at, last_accessed_at FROM calendar_feeds WHERE user_id = ?'
      ).bind(userId).first() || null;
    },

    async findCalendarFeedByTokenHash(tokenHash) {
      return await db.prepare(
        'SELECT id, user_id, token_hash, label, created_at, rotated_at, last_accessed_at FROM calendar_feeds WHERE token_hash = ?'
      ).bind(tokenHash).first() || null;
    },

    async upsertCalendarFeed({ id, userId, tokenHash, label = 'Smart Week Planner', nowIso }) {
      const existing = await this.getCalendarFeedByUserId(userId);
      if (existing) {
        await db.prepare(
          'UPDATE calendar_feeds SET token_hash = ?, label = ?, rotated_at = ? WHERE user_id = ?'
        ).bind(tokenHash, label, nowIso, userId).run();
        return this.getCalendarFeedByUserId(userId);
      }
      await db.prepare(
        'INSERT INTO calendar_feeds (id, user_id, token_hash, label, created_at, rotated_at, last_accessed_at) VALUES (?, ?, ?, ?, ?, ?, NULL)'
      ).bind(id, userId, tokenHash, label, nowIso, nowIso).run();
      return this.getCalendarFeedByUserId(userId);
    },

    async touchCalendarFeedAccess(feedId, nowIso) {
      await db.prepare(
        'UPDATE calendar_feeds SET last_accessed_at = ? WHERE id = ?'
      ).bind(nowIso, feedId).run();
    },

    async deleteCalendarFeedByUserId(userId) {
      await db.prepare('DELETE FROM calendar_feeds WHERE user_id = ?').bind(userId).run();
    },

    // Web Push subscriptions & deduplication log
    async listPushSubscriptionsByUserId(userId) {
      const res = await db.prepare(
        'SELECT id, user_id, endpoint, p256dh, auth_key, timezone, user_agent, created_at, updated_at FROM push_subscriptions WHERE user_id = ?'
      ).bind(userId).all();
      return res?.results || [];
    },

    async listActivePushSubscriptionsWithData(limit = 25) {
      const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
      const res = await db.prepare(
        'SELECT ps.id, ps.user_id, ps.endpoint, ps.p256dh, ps.auth_key, ps.timezone, ps.user_agent, ud.events_json, ud.settings_json FROM push_subscriptions ps INNER JOIN user_data ud ON ud.user_id = ps.user_id ORDER BY ps.updated_at DESC LIMIT ?'
      ).bind(safeLimit).all();
      return (res?.results || []).map((row) => ({
        id: row.id,
        user_id: row.user_id,
        endpoint: row.endpoint,
        p256dh: row.p256dh,
        auth_key: row.auth_key,
        timezone: row.timezone || 'UTC',
        user_agent: row.user_agent || null,
        events: safeJsonParse(row.events_json, []),
        settings: safeJsonParse(row.settings_json, {})
      }));
    },

    async upsertPushSubscription({ id, userId, endpoint, p256dh, authKey, timezone = 'UTC', userAgent = null, nowIso }) {
      const existing = await db.prepare(
        'SELECT id FROM push_subscriptions WHERE endpoint = ?'
      ).bind(endpoint).first();
      if (existing) {
        await db.prepare(
          'UPDATE push_subscriptions SET user_id = ?, p256dh = ?, auth_key = ?, timezone = ?, user_agent = ?, updated_at = ? WHERE endpoint = ?'
        ).bind(userId, p256dh, authKey, timezone, userAgent, nowIso, endpoint).run();
        return await db.prepare(
          'SELECT id, user_id, endpoint, p256dh, auth_key, timezone, user_agent, created_at, updated_at FROM push_subscriptions WHERE endpoint = ?'
        ).bind(endpoint).first();
      }
      await db.prepare(
        'INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth_key, timezone, user_agent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(id, userId, endpoint, p256dh, authKey, timezone, userAgent, nowIso, nowIso).run();
      return await db.prepare(
        'SELECT id, user_id, endpoint, p256dh, auth_key, timezone, user_agent, created_at, updated_at FROM push_subscriptions WHERE id = ?'
      ).bind(id).first();
    },

    async deletePushSubscriptionByEndpoint(userId, endpoint) {
      await db.prepare(
        'DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?'
      ).bind(userId, endpoint).run();
    },

    async deletePushSubscriptionById(id) {
      await db.prepare('DELETE FROM push_sent_log WHERE subscription_id = ?').bind(id).run();
      await db.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(id).run();
    },

    async hasPushBeenSent(subscriptionId, occurrenceKey) {
      const row = await db.prepare(
        'SELECT 1 AS hit FROM push_sent_log WHERE subscription_id = ? AND occurrence_key = ?'
      ).bind(subscriptionId, occurrenceKey).first();
      return Boolean(row);
    },

    async recordPushSent(subscriptionId, occurrenceKey, nowIso) {
      await db.prepare(
        'INSERT OR IGNORE INTO push_sent_log (subscription_id, occurrence_key, sent_at) VALUES (?, ?, ?)'
      ).bind(subscriptionId, occurrenceKey, nowIso).run();
    },

    async purgeOldPushSentLog(cutoffIso) {
      await db.prepare('DELETE FROM push_sent_log WHERE sent_at <= ?').bind(cutoffIso).run();
    },

    // One-time auth tokens (password_reset / email_verify)
    async createAuthToken({ id, userId, purpose, tokenHash, expiresAt, nowIso }) {
      await db.prepare(
        'INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)'
      ).bind(id, userId, purpose, tokenHash, expiresAt, nowIso).run();
      return { id, user_id: userId, purpose, token_hash: tokenHash, expires_at: expiresAt, used_at: null, created_at: nowIso };
    },

    async invalidateUnusedAuthTokens(userId, purpose, nowIso) {
      await db.prepare(
        'UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL'
      ).bind(nowIso, userId, purpose).run();
    },

    async findAuthTokenByHash(tokenHash, purpose) {
      return await db.prepare(
        'SELECT id, user_id, purpose, token_hash, expires_at, used_at, created_at FROM auth_tokens WHERE token_hash = ? AND purpose = ?'
      ).bind(tokenHash, purpose).first() || null;
    },

    async markAuthTokenUsed(tokenId, nowIso) {
      await db.prepare(
        'UPDATE auth_tokens SET used_at = ? WHERE id = ?'
      ).bind(nowIso, tokenId).run();
    },

    async purgeExpiredAuthTokens(nowIso) {
      await db.prepare('DELETE FROM auth_tokens WHERE expires_at <= ?').bind(nowIso).run();
    }
  };
}

function safeJsonParse(raw, fallback) {
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

/* ==========================================================================
   Session Resolution & Issue Helpers
   ========================================================================== */

function runBackground(ctx, promise) {
  const safe = Promise.resolve(promise).catch(() => {});
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(safe);
  }
}

async function resolveAuthenticatedSession(request, store, ctx) {
  const cookies = parseCookies(request.headers.get('cookie') || '');
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken || rawToken.length < 16) return null;

  const tokenHash = await sha256Base64Url(rawToken);
  const session = await store.findSessionByTokenHash(tokenHash);
  if (!session) return null;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (Date.parse(session.expires_at) <= nowMs) {
    runBackground(ctx, store.deleteSessionById(session.id));
    return { expired: true, user: null, session: null };
  }

  const user = await store.findUserById(session.user_id);
  if (!user) {
    runBackground(ctx, store.deleteSessionById(session.id));
    return { expired: true, user: null, session: null };
  }

  // Throttle last_seen_at writes to at most once every 15 minutes
  const lastSeenMs = Date.parse(session.last_seen_at || '');
  if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs > 15 * 60 * 1000) {
    runBackground(ctx, store.touchSession(session.id, nowIso));
  }

  return { expired: false, user, session, tokenHash };
}

async function issueSessionCookie(store, userId, request, secure) {
  const rawToken = randomToken(32);
  const tokenHash = await sha256Base64Url(rawToken);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + SESSION_TTL_SECONDS * 1000).toISOString();
  const userAgent = (request.headers.get('user-agent') || '').slice(0, 200) || null;

  await store.createSession({
    id: crypto.randomUUID(),
    userId,
    tokenHash,
    expiresAt,
    nowIso,
    userAgent
  });

  return serializeCookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    maxAge: SESSION_TTL_SECONDS,
    path: '/'
  });
}

function clearSessionCookie(secure) {
  return serializeCookie(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    maxAge: 0,
    path: '/'
  });
}

function clearOAuthStateCookie(secure) {
  return serializeCookie(OAUTH_STATE_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    maxAge: 0,
    path: '/api/auth/google'
  });
}

/* ==========================================================================
   Route Handler
   ========================================================================== */

export function isAuthOrAccountPath(pathname) {
  return pathname.startsWith('/api/auth/') || pathname === '/api/auth' ||
    pathname.startsWith('/api/account/') || pathname === '/api/account';
}

export async function handleAuthAndAccountRequest(request, env = {}, ctx = null, options = {}) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();
  const secure = isHttpsRequest(request, url);
  const fetchFn = options.fetchImpl || globalThis.fetch;
  const store = options.store || createD1AccountStore(env?.DB);
  const dbConfigured = Boolean(store);
  const googleConfigured = isGoogleOAuthConfigured(env);

  // Enforce same-origin CSRF check on state-changing routes
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !isSameOriginWrite(request, env)) {
    return jsonResponse({ error: 'Cross-origin request rejected.', code: 'csrf_origin_mismatch' }, 403);
  }

  try {
    // 0. GET /api/auth/config (capabilities without changing /api/auth/me shape)
    if (pathname === '/api/auth/config') {
      if (method !== 'GET') return jsonResponse({ error: 'Use GET.' }, 405, { Allow: 'GET' });
      return jsonResponse({
        emailConfigured: isEmailConfigured(env),
        pushConfigured: isPushConfigured(env)
      });
    }

    // 1. GET /api/auth/me
    if (pathname === '/api/auth/me') {
      if (method !== 'GET') return jsonResponse({ error: 'Use GET.' }, 405, { Allow: 'GET' });
      if (!dbConfigured) {
        return jsonResponse({
          authenticated: false,
          user: null,
          dbConfigured: false,
          googleConfigured,
          authConfigured: false
        });
      }
      const resolved = await resolveAuthenticatedSession(request, store, ctx);
      if (!resolved || !resolved.user) {
        const headers = resolved?.expired ? { 'Set-Cookie': clearSessionCookie(secure) } : {};
        return jsonResponse({
          authenticated: false,
          user: null,
          dbConfigured: true,
          googleConfigured,
          authConfigured: true
        }, 200, headers);
      }
      const providers = await store.listUserProviders(resolved.user);
      return jsonResponse({
        authenticated: true,
        user: toPublicUser(resolved.user, providers),
        dbConfigured: true,
        googleConfigured,
        authConfigured: true
      });
    }

    // 2. GET /api/auth/google — initiate OAuth 2.0 PKCE
    if (pathname === '/api/auth/google') {
      if (method !== 'GET') return jsonResponse({ error: 'Use GET.' }, 405, { Allow: 'GET' });
      const origin = getPublicOrigin(request, env);
      if (!dbConfigured) {
        return redirectResponse(`${origin}/?auth_error=db_unconfigured`);
      }
      if (!googleConfigured) {
        return redirectResponse(`${origin}/?auth_error=google_unconfigured`);
      }

      const state = randomToken(24);
      const codeVerifier = randomToken(32);
      const codeChallenge = await sha256Base64Url(codeVerifier);
      const redirectUri = `${origin}/api/auth/google/callback`;

      const cookiePayload = bytesToBase64Url(encoder.encode(JSON.stringify({ state, codeVerifier })));
      const stateCookie = serializeCookie(OAUTH_STATE_COOKIE_NAME, cookiePayload, {
        httpOnly: true,
        sameSite: 'Lax',
        secure,
        maxAge: OAUTH_STATE_TTL_SECONDS,
        path: '/api/auth/google'
      });

      const googleUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      googleUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID.trim());
      googleUrl.searchParams.set('redirect_uri', redirectUri);
      googleUrl.searchParams.set('response_type', 'code');
      googleUrl.searchParams.set('scope', 'openid email profile');
      googleUrl.searchParams.set('state', state);
      googleUrl.searchParams.set('code_challenge', codeChallenge);
      googleUrl.searchParams.set('code_challenge_method', 'S256');
      googleUrl.searchParams.set('prompt', 'select_account');

      return redirectResponse(googleUrl.toString(), [stateCookie]);
    }

    // 3. GET /api/auth/google/callback — exchange code & establish session
    if (pathname === '/api/auth/google/callback') {
      if (method !== 'GET') return jsonResponse({ error: 'Use GET.' }, 405, { Allow: 'GET' });
      const origin = getPublicOrigin(request, env);
      const clearState = clearOAuthStateCookie(secure);

      if (!dbConfigured) return redirectResponse(`${origin}/?auth_error=db_unconfigured`, [clearState]);
      if (!googleConfigured) return redirectResponse(`${origin}/?auth_error=google_unconfigured`, [clearState]);

      const oauthError = url.searchParams.get('error');
      if (oauthError) {
        const code = oauthError === 'access_denied' ? 'google_cancelled' : 'google_failed';
        return redirectResponse(`${origin}/?auth_error=${code}`, [clearState]);
      }

      const code = url.searchParams.get('code') || '';
      const returnedState = url.searchParams.get('state') || '';
      const cookies = parseCookies(request.headers.get('cookie') || '');
      const rawCookie = cookies[OAUTH_STATE_COOKIE_NAME];
      const decodedBytes = base64UrlToBytes(rawCookie);
      let saved = null;
      if (decodedBytes) {
        saved = safeJsonParse(decoder.decode(decodedBytes), null);
      }

      if (!code || !returnedState || !saved?.state || !saved?.codeVerifier) {
        return redirectResponse(`${origin}/?auth_error=invalid_state`, [clearState]);
      }
      const stateMatch = await timingSafeEqualStrings(returnedState, saved.state);
      if (!stateMatch) {
        return redirectResponse(`${origin}/?auth_error=invalid_state`, [clearState]);
      }

      const redirectUri = `${origin}/api/auth/google/callback`;
      const tokenBody = new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID.trim(),
        client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: saved.codeVerifier
      });

      let tokenData;
      try {
        const tokenResp = await fetchFn('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: tokenBody.toString(),
          signal: AbortSignal.timeout(10000)
        });
        tokenData = await tokenResp.json().catch(() => null);
        if (!tokenResp.ok || !tokenData?.access_token) {
          return redirectResponse(`${origin}/?auth_error=google_token_failed`, [clearState]);
        }
      } catch {
        return redirectResponse(`${origin}/?auth_error=google_token_failed`, [clearState]);
      }

      let profile;
      try {
        const profileResp = await fetchFn('https://openidconnect.googleapis.com/v1/userinfo', {
          method: 'GET',
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
          signal: AbortSignal.timeout(10000)
        });
        profile = await profileResp.json().catch(() => null);
        if (!profileResp.ok || !profile) {
          return redirectResponse(`${origin}/?auth_error=google_profile_failed`, [clearState]);
        }
      } catch {
        return redirectResponse(`${origin}/?auth_error=google_profile_failed`, [clearState]);
      }

      const sub = typeof profile.sub === 'string' ? profile.sub.trim() : '';
      const email = normalizeEmail(profile.email);
      const emailVerified = profile.email_verified === true;
      const avatarUrl = typeof profile.picture === 'string' && /^https:\/\//i.test(profile.picture)
        ? profile.picture.slice(0, 500)
        : null;

      if (!sub || !isValidEmail(email) || !emailVerified) {
        return redirectResponse(`${origin}/?auth_error=google_email_unverified`, [clearState]);
      }

      const nowIso = new Date().toISOString();
      let user = null;
      let isNewUser = false;

      const existingLink = await store.findOAuthAccount('google', sub);
      if (existingLink) {
        user = await store.findUserById(existingLink.user_id);
        if (user && avatarUrl && user.avatar_url !== avatarUrl) {
          user = await store.updateUser(user.id, { avatarUrl }, nowIso);
        }
      }

      if (!user) {
        const existingByEmail = await store.findUserByEmail(email);
        if (existingByEmail) {
          user = await store.updateUser(existingByEmail.id, {
            emailVerified: true,
            ...(avatarUrl && !existingByEmail.avatar_url ? { avatarUrl } : {})
          }, nowIso);
          await store.linkOAuthAccount({
            provider: 'google',
            providerAccountId: sub,
            userId: user.id,
            email,
            nowIso
          });
        } else {
          const name = sanitizeName(profile.name || profile.given_name, email);
          const initials = deriveInitials(name, email);
          user = await store.createUser({
            id: crypto.randomUUID(),
            email,
            emailVerified: true,
            name,
            initials,
            avatarUrl,
            passwordHash: null,
            nowIso
          });
          await store.linkOAuthAccount({
            provider: 'google',
            providerAccountId: sub,
            userId: user.id,
            email,
            nowIso
          });
          isNewUser = true;
        }
      }

      runBackground(ctx, store.purgeExpiredSessions(nowIso));
      const sessionCookie = await issueSessionCookie(store, user.id, request, secure);
      const suffix = isNewUser ? '?auth=google_ok&new_user=1' : '?auth=google_ok';
      return redirectResponse(`${origin}/${suffix}`, [clearState, sessionCookie]);
    }

    // All remaining routes require a configured DB
    if (!dbConfigured) {
      if (pathname === '/api/auth/logout' && method === 'POST') {
        return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(secure) });
      }
      return jsonResponse({
        error: 'Cloud accounts are not configured yet (missing D1 DB binding). Continue as guest to save locally.',
        code: 'db_unconfigured'
      }, 503);
    }

    // 4. POST /api/auth/register
    if (pathname === '/api/auth/register') {
      if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
      const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
      if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

      const email = normalizeEmail(parsed.data.email);
      const password = typeof parsed.data.password === 'string' ? parsed.data.password : '';
      if (!isValidEmail(email)) {
        return jsonResponse({ error: 'Please enter a valid email address.', code: 'invalid_email' }, 400);
      }
      if (password.length < 8) {
        return jsonResponse({ error: 'Password must be at least 8 characters long.', code: 'weak_password' }, 400);
      }
      if (password.length > 128) {
        return jsonResponse({ error: 'Password must be 128 characters or fewer.', code: 'password_too_long' }, 400);
      }

      const existing = await store.findUserByEmail(email);
      if (existing) {
        await burnDummyPasswordVerify(password);
        if (isEmailConfigured(env)) {
          const origin = getPublicOrigin(request, env);
          const msg = buildExistingAccountNoticeEmail({
            signInUrl: `${origin}/`,
            resetUrl: `${origin}/?forgot=1`
          });
          runBackground(ctx, sendTransactionalEmail(env, { to: email, ...msg }, fetchFn));
        }
        return jsonResponse({
          error: 'Unable to create an account with these details. Try signing in or resetting your password.',
          code: 'registration_failed'
        }, 400);
      }

      const name = sanitizeName(parsed.data.name, email);
      const initials = sanitizeInitials(parsed.data.initials, name, email);
      const passwordHash = await hashPassword(password);
      const nowIso = new Date().toISOString();

      let user;
      try {
        user = await store.createUser({
          id: crypto.randomUUID(),
          email,
          emailVerified: false,
          name,
          initials,
          avatarUrl: null,
          passwordHash,
          nowIso
        });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          await burnDummyPasswordVerify(password);
          return jsonResponse({
            error: 'Unable to create an account with these details. Try signing in or resetting your password.',
            code: 'registration_failed'
          }, 400);
        }
        throw err;
      }

      if (isEmailConfigured(env)) {
        const rawVerify = randomToken(32);
        const verifyHash = await sha256Base64Url(rawVerify);
        const verifyExp = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        await store.createAuthToken({
          id: crypto.randomUUID(),
          userId: user.id,
          purpose: 'email_verify',
          tokenHash: verifyHash,
          expiresAt: verifyExp,
          nowIso
        });
        const origin = getPublicOrigin(request, env);
        const verifyMsg = buildVerificationEmail({
          name: user.name,
          verifyUrl: `${origin}/?verify_token=${encodeURIComponent(rawVerify)}`
        });
        runBackground(ctx, sendTransactionalEmail(env, { to: email, ...verifyMsg }, fetchFn));
      }

      const sessionCookie = await issueSessionCookie(store, user.id, request, secure);
      return jsonResponse({
        authenticated: true,
        isNewUser: true,
        user: toPublicUser(user, ['password'])
      }, 201, { 'Set-Cookie': sessionCookie });
    }

    // 5. POST /api/auth/login
    if (pathname === '/api/auth/login') {
      if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
      const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
      if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

      const email = normalizeEmail(parsed.data.email);
      const password = typeof parsed.data.password === 'string' ? parsed.data.password : '';
      if (!isValidEmail(email) || !password || password.length > 128) {
        return jsonResponse({ error: 'Please enter your email and password.', code: 'invalid_credentials' }, 400);
      }

      const user = await store.findUserByEmail(email);
      if (!user || !user.password_hash) {
        await burnDummyPasswordVerify(password);
        return jsonResponse({
          error: 'Invalid email or password. If you signed up with Google, use Continue with Google.',
          code: 'invalid_credentials'
        }, 401);
      }

      const ok = await verifyPassword(password, user.password_hash);
      if (!ok) {
        return jsonResponse({
          error: 'Invalid email or password. If you signed up with Google, use Continue with Google.',
          code: 'invalid_credentials'
        }, 401);
      }

      const nowIso = new Date().toISOString();
      runBackground(ctx, store.purgeExpiredSessions(nowIso));
      const sessionCookie = await issueSessionCookie(store, user.id, request, secure);
      const providers = await store.listUserProviders(user);
      return jsonResponse({
        authenticated: true,
        user: toPublicUser(user, providers)
      }, 200, { 'Set-Cookie': sessionCookie });
    }

    // 6. POST /api/auth/logout
    if (pathname === '/api/auth/logout') {
      if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
      const cookies = parseCookies(request.headers.get('cookie') || '');
      const rawToken = cookies[SESSION_COOKIE_NAME];
      if (rawToken && rawToken.length >= 16) {
        const tokenHash = await sha256Base64Url(rawToken);
        await store.deleteSessionByTokenHash(tokenHash).catch(() => {});
      }
      return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(secure) });
    }

    // 6b. POST /api/auth/forgot-password
    if (pathname === '/api/auth/forgot-password') {
      if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
      const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
      if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

      const email = normalizeEmail(parsed.data.email);
      if (!isValidEmail(email)) {
        return jsonResponse({ error: 'Please enter a valid email address.', code: 'invalid_email' }, 400);
      }

      const emailConfigured = isEmailConfigured(env);
      const user = await store.findUserByEmail(email);
      if (user && emailConfigured) {
        const nowIso = new Date().toISOString();
        await store.invalidateUnusedAuthTokens(user.id, 'password_reset', nowIso);
        const rawReset = randomToken(32);
        const tokenHash = await sha256Base64Url(rawReset);
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
        await store.createAuthToken({
          id: crypto.randomUUID(),
          userId: user.id,
          purpose: 'password_reset',
          tokenHash,
          expiresAt,
          nowIso
        });
        const origin = getPublicOrigin(request, env);
        const msg = buildPasswordResetEmail({
          name: user.name,
          resetUrl: `${origin}/?reset_token=${encodeURIComponent(rawReset)}`
        });
        await sendTransactionalEmail(env, { to: user.email, ...msg }, fetchFn).catch(() => {});
      }

      return jsonResponse({
        ok: true,
        emailConfigured,
        message: 'If an account matches that email, a password reset link has been sent.'
      });
    }

    // 6c. POST /api/auth/reset-password
    if (pathname === '/api/auth/reset-password') {
      if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
      const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
      if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

      const rawToken = typeof parsed.data.token === 'string' ? parsed.data.token.trim() : '';
      const newPassword = typeof parsed.data.newPassword === 'string' ? parsed.data.newPassword : '';
      if (!rawToken || rawToken.length < 16) {
        return jsonResponse({ error: 'Reset link is invalid or expired.', code: 'invalid_token' }, 400);
      }
      if (newPassword.length < 8 || newPassword.length > 128) {
        return jsonResponse({ error: 'Password must be between 8 and 128 characters.', code: 'weak_password' }, 400);
      }

      const tokenHash = await sha256Base64Url(rawToken);
      const tokenRow = await store.findAuthTokenByHash(tokenHash, 'password_reset');
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      if (!tokenRow || tokenRow.used_at || Date.parse(tokenRow.expires_at) <= nowMs) {
        return jsonResponse({ error: 'Reset link is invalid or expired.', code: 'invalid_token' }, 400);
      }

      const passwordHash = await hashPassword(newPassword);
      await store.markAuthTokenUsed(tokenRow.id, nowIso);
      await store.updateUser(tokenRow.user_id, { passwordHash }, nowIso);
      await store.deleteAllSessionsForUser(tokenRow.user_id);

      return jsonResponse({ ok: true });
    }

    // 6d. POST /api/auth/verify-email
    if (pathname === '/api/auth/verify-email') {
      if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
      const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
      if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

      const rawToken = typeof parsed.data.token === 'string' ? parsed.data.token.trim() : '';
      if (!rawToken || rawToken.length < 16) {
        return jsonResponse({ error: 'Verification link is invalid or expired.', code: 'invalid_token' }, 400);
      }

      const tokenHash = await sha256Base64Url(rawToken);
      const tokenRow = await store.findAuthTokenByHash(tokenHash, 'email_verify');
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      if (!tokenRow || tokenRow.used_at || Date.parse(tokenRow.expires_at) <= nowMs) {
        return jsonResponse({ error: 'Verification link is invalid or expired.', code: 'invalid_token' }, 400);
      }

      await store.markAuthTokenUsed(tokenRow.id, nowIso);
      await store.updateUser(tokenRow.user_id, { emailVerified: true }, nowIso);
      return jsonResponse({ ok: true });
    }

    // 6e. POST /api/account/resend-verification
    if (pathname === '/api/account/resend-verification') {
      if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
      const resolved = await resolveAuthenticatedSession(request, store, ctx);
      if (!resolved || !resolved.user) {
        return jsonResponse({ error: 'Authentication required.', code: 'unauthorized' }, 401);
      }
      if (resolved.user.email_verified) {
        return jsonResponse({ ok: true, alreadyVerified: true });
      }
      if (!isEmailConfigured(env)) {
        return jsonResponse({ error: 'Email sending is not configured on the server yet.', code: 'email_unconfigured' }, 503);
      }
      const nowIso = new Date().toISOString();
      await store.invalidateUnusedAuthTokens(resolved.user.id, 'email_verify', nowIso);
      const rawVerify = randomToken(32);
      const tokenHash = await sha256Base64Url(rawVerify);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      await store.createAuthToken({
        id: crypto.randomUUID(),
        userId: resolved.user.id,
        purpose: 'email_verify',
        tokenHash,
        expiresAt,
        nowIso
      });
      const origin = getPublicOrigin(request, env);
      const msg = buildVerificationEmail({
        name: resolved.user.name,
        verifyUrl: `${origin}/?verify_token=${encodeURIComponent(rawVerify)}`
      });
      const sent = await sendTransactionalEmail(env, { to: resolved.user.email, ...msg }, fetchFn);
      return jsonResponse({ ok: Boolean(sent?.sent), sent: Boolean(sent?.sent) });
    }

    // 7. Authenticated /api/account/* routes
    if (pathname === '/api/account/data') {
      const resolved = await resolveAuthenticatedSession(request, store, ctx);
      if (!resolved || !resolved.user) {
        return jsonResponse({ error: 'Authentication required.', code: 'unauthorized' }, 401);
      }

      if (method === 'GET') {
        const data = await store.getUserData(resolved.user.id);
        if (!data) {
          return jsonResponse({ events: [], tasks: [], settings: {}, version: 0, updatedAt: null, hasData: false });
        }
        return jsonResponse({
          events: Array.isArray(data.events) ? data.events : [],
          tasks: Array.isArray(data.tasks) ? data.tasks : [],
          settings: data.settings && typeof data.settings === 'object' ? data.settings : {},
          version: data.version,
          updatedAt: data.updatedAt,
          hasData: data.version > 0
        });
      }

      if (method === 'PUT') {
        const parsed = await readBoundedJson(request, MAX_SYNC_PAYLOAD_BYTES);
        if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

        const events = parsed.data.events;
        const tasks = parsed.data.tasks;
        const settings = parsed.data.settings;
        if (!Array.isArray(events) || !Array.isArray(tasks) || !settings || typeof settings !== 'object' || Array.isArray(settings)) {
          return jsonResponse({ error: 'Expected events (array), tasks (array), and settings (object).', code: 'invalid_payload' }, 400);
        }

        const baseVersion = parsed.data.baseVersion !== undefined && parsed.data.baseVersion !== null
          ? Number(parsed.data.baseVersion)
          : null;
        if (baseVersion !== null && (!Number.isInteger(baseVersion) || baseVersion < 0)) {
          return jsonResponse({ error: 'Invalid baseVersion.', code: 'invalid_payload' }, 400);
        }
        const force = parsed.data.force === true;
        const nowIso = new Date().toISOString();

        const result = await store.saveUserData(resolved.user.id, {
          events,
          tasks,
          settings,
          baseVersion,
          force,
          nowIso
        });

        if (result.conflict) {
          return jsonResponse({
            error: 'Account data was updated on another device.',
            code: 'version_conflict',
            serverVersion: result.current.version,
            data: {
              events: result.current.events,
              tasks: result.current.tasks,
              settings: result.current.settings,
              version: result.current.version,
              updatedAt: result.current.updatedAt,
              hasData: result.current.version > 0
            }
          }, 409);
        }

        return jsonResponse({ ok: true, version: result.version, updatedAt: result.updatedAt });
      }

      return jsonResponse({ error: 'Use GET or PUT.' }, 405, { Allow: 'GET, PUT' });
    }

    if (pathname === '/api/account/profile') {
      if (method !== 'PATCH') return jsonResponse({ error: 'Use PATCH.' }, 405, { Allow: 'PATCH' });
      const resolved = await resolveAuthenticatedSession(request, store, ctx);
      if (!resolved || !resolved.user) {
        return jsonResponse({ error: 'Authentication required.', code: 'unauthorized' }, 401);
      }

      const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
      if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

      const updates = {};
      if (parsed.data.name !== undefined) {
        const cleanName = sanitizeName(parsed.data.name, resolved.user.email);
        if (cleanName) updates.name = cleanName;
      }
      if (parsed.data.initials !== undefined) {
        updates.initials = sanitizeInitials(parsed.data.initials, updates.name || resolved.user.name, resolved.user.email);
      }

      if (parsed.data.newPassword !== undefined) {
        const newPassword = typeof parsed.data.newPassword === 'string' ? parsed.data.newPassword : '';
        if (newPassword.length < 8 || newPassword.length > 128) {
          return jsonResponse({ error: 'New password must be between 8 and 128 characters.', code: 'weak_password' }, 400);
        }
        if (resolved.user.password_hash) {
          const currentPassword = typeof parsed.data.currentPassword === 'string' ? parsed.data.currentPassword : '';
          const match = await verifyPassword(currentPassword, resolved.user.password_hash);
          if (!match) {
            return jsonResponse({ error: 'Current password is incorrect.', code: 'invalid_credentials' }, 401);
          }
        }
        updates.passwordHash = await hashPassword(newPassword);
      }

      const updated = await store.updateUser(resolved.user.id, updates, new Date().toISOString());
      const providers = await store.listUserProviders(updated);
      return jsonResponse({ ok: true, user: toPublicUser(updated, providers) });
    }

    if (pathname === '/api/account/feed') {
      const resolved = await resolveAuthenticatedSession(request, store, ctx);
      if (!resolved || !resolved.user) {
        return jsonResponse({ error: 'Authentication required.', code: 'unauthorized' }, 401);
      }

      if (method === 'GET') {
        const feed = await store.getCalendarFeedByUserId(resolved.user.id);
        if (!feed) return jsonResponse({ enabled: false });
        return jsonResponse({
          enabled: true,
          label: feed.label || 'Smart Week Planner',
          createdAt: feed.created_at,
          rotatedAt: feed.rotated_at,
          lastAccessedAt: feed.last_accessed_at || null
        });
      }

      if (method === 'POST') {
        const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
        if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);
        const label = sanitizeName(parsed.data.label || 'Smart Week Planner', resolved.user.email) || 'Smart Week Planner';
        const rawToken = randomToken(32);
        const tokenHash = await sha256Base64Url(rawToken);
        const nowIso = new Date().toISOString();
        const saved = await store.upsertCalendarFeed({
          id: crypto.randomUUID(),
          userId: resolved.user.id,
          tokenHash,
          label,
          nowIso
        });
        const origin = getPublicOrigin(request, env);
        const feedUrl = `${origin}/api/feed/${rawToken}.ics`;
        const webcalUrl = feedUrl.replace(/^https?:\/\//i, 'webcal://');
        return jsonResponse({
          enabled: true,
          feedUrl,
          webcalUrl,
          label: saved.label,
          createdAt: saved.created_at,
          rotatedAt: saved.rotated_at,
          lastAccessedAt: saved.last_accessed_at || null
        });
      }

      if (method === 'DELETE') {
        await store.deleteCalendarFeedByUserId(resolved.user.id);
        return jsonResponse({ enabled: false });
      }

      return jsonResponse({ error: 'Use GET, POST, or DELETE.' }, 405, { Allow: 'GET, POST, DELETE' });
    }

    if (
      pathname === '/api/account/push' ||
      pathname === '/api/account/push/subscribe' ||
      pathname === '/api/account/push/unsubscribe' ||
      pathname === '/api/account/push/test'
    ) {
      const resolved = await resolveAuthenticatedSession(request, store, ctx);
      if (!resolved || !resolved.user) {
        return jsonResponse({ error: 'Authentication required.', code: 'unauthorized' }, 401);
      }
      const pushConfigured = isPushConfigured(env);

      if (pathname === '/api/account/push') {
        if (method !== 'GET') return jsonResponse({ error: 'Use GET.' }, 405, { Allow: 'GET' });
        const subs = await store.listPushSubscriptionsByUserId(resolved.user.id);
        return jsonResponse({
          pushConfigured,
          vapidPublicKey: pushConfigured ? env.VAPID_PUBLIC_KEY.trim() : null,
          subscriptionCount: subs.length,
          subscriptions: subs.map((s) => ({
            id: s.id,
            timezone: s.timezone || 'UTC',
            updatedAt: s.updated_at
          }))
        });
      }

      if (pathname === '/api/account/push/subscribe') {
        if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
        if (!pushConfigured) {
          return jsonResponse({ error: 'Server Web Push keys (VAPID) are not configured yet.', code: 'push_unconfigured' }, 503);
        }
        const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
        if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

        const endpoint = typeof parsed.data.endpoint === 'string' ? parsed.data.endpoint.trim() : '';
        const p256dh = typeof parsed.data.keys?.p256dh === 'string' ? parsed.data.keys.p256dh.trim() : '';
        const authKey = typeof parsed.data.keys?.auth === 'string' ? parsed.data.keys.auth.trim() : '';
        const p256Bytes = base64UrlToBytes(p256dh);
        const authBytes = base64UrlToBytes(authKey);

        let endpointOk = false;
        try {
          endpointOk = new URL(endpoint).protocol === 'https:';
        } catch {
          endpointOk = false;
        }
        if (!endpointOk || endpoint.length > 2048) {
          return jsonResponse({ error: 'Valid https push endpoint required.', code: 'invalid_subscription' }, 400);
        }
        if (!p256Bytes || p256Bytes.byteLength !== 65 || p256Bytes[0] !== 0x04) {
          return jsonResponse({ error: 'Invalid p256dh key.', code: 'invalid_subscription' }, 400);
        }
        if (!authBytes || authBytes.byteLength !== 16) {
          return jsonResponse({ error: 'Invalid auth key.', code: 'invalid_subscription' }, 400);
        }

        const timezone = sanitizeTimeZone(parsed.data.timezone || 'UTC');
        const userAgent = (request.headers.get('user-agent') || '').slice(0, 200) || null;
        const nowIso = new Date().toISOString();
        const saved = await store.upsertPushSubscription({
          id: crypto.randomUUID(),
          userId: resolved.user.id,
          endpoint,
          p256dh,
          authKey,
          timezone,
          userAgent,
          nowIso
        });
        return jsonResponse({ ok: true, id: saved.id, timezone: saved.timezone });
      }

      if (pathname === '/api/account/push/unsubscribe') {
        if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
        const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
        if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);
        const endpoint = typeof parsed.data.endpoint === 'string' ? parsed.data.endpoint.trim() : '';
        if (!endpoint) return jsonResponse({ error: 'Endpoint is required.', code: 'invalid_payload' }, 400);
        await store.deletePushSubscriptionByEndpoint(resolved.user.id, endpoint);
        return jsonResponse({ ok: true });
      }

      if (pathname === '/api/account/push/test') {
        if (method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405, { Allow: 'POST' });
        if (!pushConfigured) {
          return jsonResponse({ error: 'Server Web Push keys (VAPID) are not configured yet.', code: 'push_unconfigured' }, 503);
        }
        const subs = await store.listPushSubscriptionsByUserId(resolved.user.id);
        const origin = getPublicOrigin(request, env);
        const payloadObj = buildDeclarativePushPayload({
          title: 'Smart Week Planner',
          body: 'Background push reminders are active on this device.',
          tag: 'swp-test-push',
          navigate: `${origin}/`,
          appBadge: '1'
        });
        let sent = 0;
        let failed = 0;
        let pruned = 0;
        for (const sub of subs) {
          try {
            const res = await sendWebPushNotification({ subscription: sub, payloadObj, env, fetchImpl: fetchFn, origin });
            if (res.ok) sent++;
            else if (res.gone) {
              await store.deletePushSubscriptionById(sub.id);
              pruned++;
            } else {
              failed++;
            }
          } catch {
            failed++;
          }
        }
        return jsonResponse({ ok: true, sent, failed, pruned });
      }
    }

    if (pathname === '/api/account') {
      if (method !== 'DELETE') return jsonResponse({ error: 'Use DELETE.' }, 405, { Allow: 'DELETE' });
      const resolved = await resolveAuthenticatedSession(request, store, ctx);
      if (!resolved || !resolved.user) {
        return jsonResponse({ error: 'Authentication required.', code: 'unauthorized' }, 401);
      }

      const parsed = await readBoundedJson(request, MAX_AUTH_BODY_BYTES);
      if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

      if (resolved.user.password_hash) {
        const password = typeof parsed.data.password === 'string' ? parsed.data.password : '';
        const ok = await verifyPassword(password, resolved.user.password_hash);
        if (!ok) {
          return jsonResponse({ error: 'Password is incorrect.', code: 'invalid_credentials' }, 401);
        }
      } else if (parsed.data.confirm !== 'DELETE') {
        return jsonResponse({ error: 'Type DELETE to confirm account deletion.', code: 'confirmation_required' }, 400);
      }

      await store.deleteUser(resolved.user.id);
      return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(secure) });
    }

    return jsonResponse({ error: 'Not found.' }, 404);
  } catch (err) {
    if (isMissingTableError(err)) {
      return jsonResponse({
        error: 'Account database schema is not initialized yet. Apply migrations/0001_init_accounts.sql to your D1 database.',
        code: 'db_not_initialized'
      }, 503);
    }
    console.error(JSON.stringify({
      message: 'auth_handler_error',
      path: pathname,
      method,
      error: err instanceof Error ? err.message : String(err)
    }));
    return jsonResponse({ error: 'Internal server error.', code: 'internal_error' }, 500);
  }
}
