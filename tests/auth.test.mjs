import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import {
  MAX_SYNC_PAYLOAD_BYTES,
  PBKDF2_ITERATIONS,
  SESSION_COOKIE_NAME,
  createD1AccountStore,
  handleAuthAndAccountRequest,
  hashPassword,
  isConfiguredSecret,
  isGoogleOAuthConfigured,
  parseCookies,
  sha256Base64Url,
  timingSafeEqualStrings,
  verifyPassword
} from '../auth.mjs';
import { createLocalAccountStore } from '../local-db.mjs';
import worker from '../worker.mjs';
import { handleHttpRequest, isBlockedStaticPath } from '../server.mjs';

function makeMockCtx() {
  const pending = [];
  return {
    waitUntil(p) {
      pending.push(Promise.resolve(p));
    },
    async flush() {
      await Promise.allSettled(pending);
    }
  };
}

function extractCookiePair(response, cookieName) {
  const list = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean);
  for (const header of list) {
    const first = header.split(';')[0] || '';
    if (first.startsWith(`${cookieName}=`)) return first;
  }
  return '';
}

function makeMockRes() {
  const headers = {};
  let body = '';
  return {
    statusCode: 200,
    setHeader(name, val) {
      headers[String(name).toLowerCase()] = val;
    },
    getHeader(name) {
      return headers[String(name).toLowerCase()];
    },
    end(chunk = '') {
      body += String(chunk);
    },
    getHeaders() {
      return headers;
    },
    getBody() {
      return body;
    }
  };
}

/**
 * Minimal in-memory Cloudflare D1Database mock supporting the exact SQL statements in auth.mjs.
 */
function createMockD1() {
  const users = new Map();
  const oauth = new Map();
  const sessions = new Map();
  const userData = new Map();
  const calendarFeeds = new Map();
  const pushSubscriptions = new Map();
  const pushSentLog = new Map();
  const authTokens = new Map();

  const exec = (sql, params) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('SELECT id, email, email_verified') && q.includes('WHERE id = ?')) {
      return { first: users.get(params[0]) ? { ...users.get(params[0]) } : null };
    }
    if (q.startsWith('SELECT id, email, email_verified') && q.includes('WHERE email = ?')) {
      const target = String(params[0]).toLowerCase();
      const found = [...users.values()].find((u) => u.email.toLowerCase() === target);
      return { first: found ? { ...found } : null };
    }
    if (q.startsWith('SELECT provider, provider_account_id')) {
      const found = oauth.get(`${params[0]}::${params[1]}`);
      return { first: found ? { ...found } : null };
    }
    if (q.startsWith('SELECT provider FROM oauth_accounts WHERE user_id = ?')) {
      const results = [...oauth.values()].filter((a) => a.user_id === params[0]).map((a) => ({ provider: a.provider }));
      return { all: { results } };
    }
    if (q.startsWith('INSERT INTO users ')) {
      const [id, email, email_verified, name, initials, avatar_url, password_hash, created_at, updated_at] = params;
      if ([...users.values()].some((u) => u.email.toLowerCase() === String(email).toLowerCase())) {
        const err = new Error('UNIQUE constraint failed: users.email');
        err.code = 'SQLITE_CONSTRAINT_UNIQUE';
        throw err;
      }
      users.set(id, { id, email, email_verified, name, initials, avatar_url, password_hash, created_at, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO user_data ')) {
      const hasExplicitVersion = !q.includes('VALUES (?, ?, ?, ?, 0, ?)');
      if (hasExplicitVersion) {
        const [user_id, events_json, tasks_json, settings_json, version, updated_at] = params;
        userData.set(user_id, { user_id, events_json, tasks_json, settings_json, version, updated_at });
      } else {
        const [user_id, events_json, tasks_json, settings_json, updated_at] = params;
        userData.set(user_id, { user_id, events_json, tasks_json, settings_json, version: 0, updated_at });
      }
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT OR IGNORE INTO oauth_accounts ')) {
      const [provider, provider_account_id, user_id, email, created_at] = params;
      const key = `${provider}::${provider_account_id}`;
      if (!oauth.has(key)) oauth.set(key, { provider, provider_account_id, user_id, email, created_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE users SET ')) {
      const setPart = q.slice('UPDATE users SET '.length, q.indexOf(' WHERE id = ?'));
      const cols = setPart.split(',').map((s) => s.trim().split(' = ?')[0]);
      const userId = params[params.length - 1];
      const u = users.get(userId);
      if (u) {
        cols.forEach((col, idx) => { u[col] = params[idx]; });
      }
      return { meta: { changes: u ? 1 : 0 } };
    }
    if (q.startsWith('DELETE FROM push_sent_log WHERE subscription_id IN')) {
      const subIds = new Set([...pushSubscriptions.values()].filter((s) => s.user_id === params[0]).map((s) => s.id));
      for (const [k, l] of pushSentLog.entries()) if (subIds.has(l.subscription_id)) pushSentLog.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_sent_log WHERE subscription_id = ?') {
      for (const [k, l] of pushSentLog.entries()) if (l.subscription_id === params[0]) pushSentLog.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_sent_log WHERE sent_at <= ?') {
      const cutoff = Date.parse(params[0]);
      for (const [k, l] of pushSentLog.entries()) if (Date.parse(l.sent_at) <= cutoff) pushSentLog.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_subscriptions WHERE user_id = ?') {
      for (const [k, s] of pushSubscriptions.entries()) if (s.user_id === params[0]) pushSubscriptions.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?') {
      for (const [k, s] of pushSubscriptions.entries()) if (s.user_id === params[0] && s.endpoint === params[1]) pushSubscriptions.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_subscriptions WHERE id = ?') {
      pushSubscriptions.delete(params[0]);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM calendar_feeds WHERE user_id = ?') {
      for (const [k, f] of calendarFeeds.entries()) if (f.user_id === params[0]) calendarFeeds.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM auth_tokens WHERE user_id = ?') {
      for (const [k, t] of authTokens.entries()) if (t.user_id === params[0]) authTokens.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM auth_tokens WHERE expires_at <= ?') {
      const cutoff = Date.parse(params[0]);
      for (const [k, t] of authTokens.entries()) if (Date.parse(t.expires_at) <= cutoff) authTokens.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM sessions WHERE user_id = ?') {
      for (const [k, s] of sessions.entries()) if (s.user_id === params[0]) sessions.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM oauth_accounts WHERE user_id = ?') {
      for (const [k, a] of oauth.entries()) if (a.user_id === params[0]) oauth.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM user_data WHERE user_id = ?') {
      userData.delete(params[0]);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM users WHERE id = ?') {
      users.delete(params[0]);
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO sessions ')) {
      const [id, user_id, token_hash, expires_at, created_at, last_seen_at, user_agent] = params;
      sessions.set(id, { id, user_id, token_hash, expires_at, created_at, last_seen_at, user_agent });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('SELECT id, user_id, token_hash') && q.includes('WHERE token_hash = ?')) {
      const found = [...sessions.values()].find((s) => s.token_hash === params[0]);
      return { first: found ? { ...found } : null };
    }
    if (q === 'UPDATE sessions SET last_seen_at = ? WHERE id = ?') {
      const s = sessions.get(params[1]);
      if (s) s.last_seen_at = params[0];
      return { meta: { changes: s ? 1 : 0 } };
    }
    if (q === 'DELETE FROM sessions WHERE token_hash = ?') {
      for (const [k, s] of sessions.entries()) if (s.token_hash === params[0]) sessions.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM sessions WHERE id = ?') {
      sessions.delete(params[0]);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM sessions WHERE expires_at <= ?') {
      const cutoff = Date.parse(params[0]);
      for (const [k, s] of sessions.entries()) if (Date.parse(s.expires_at) <= cutoff) sessions.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('SELECT user_id, events_json')) {
      const row = userData.get(params[0]);
      return { first: row ? { ...row } : null };
    }
    if (q.startsWith('UPDATE user_data SET ')) {
      if (q.includes('AND version = ?')) {
        const [events_json, tasks_json, settings_json, version, updated_at, user_id, expected] = params;
        const row = userData.get(user_id);
        if (!row || row.version !== expected) return { meta: { changes: 0 } };
        userData.set(user_id, { user_id, events_json, tasks_json, settings_json, version, updated_at });
        return { meta: { changes: 1 } };
      }
      const [events_json, tasks_json, settings_json, version, updated_at, user_id] = params;
      userData.set(user_id, { user_id, events_json, tasks_json, settings_json, version, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('SELECT id, user_id, token_hash, label')) {
      if (q.includes('WHERE user_id = ?')) {
        const found = [...calendarFeeds.values()].find((f) => f.user_id === params[0]);
        return { first: found ? { ...found } : null };
      }
      if (q.includes('WHERE token_hash = ?')) {
        const found = [...calendarFeeds.values()].find((f) => f.token_hash === params[0]);
        return { first: found ? { ...found } : null };
      }
    }
    if (q.startsWith('INSERT INTO calendar_feeds ')) {
      const [id, user_id, token_hash, label, created_at, rotated_at] = params;
      calendarFeeds.set(id, { id, user_id, token_hash, label, created_at, rotated_at, last_accessed_at: null });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE calendar_feeds SET token_hash = ?')) {
      const [token_hash, label, rotated_at, user_id] = params;
      for (const f of calendarFeeds.values()) {
        if (f.user_id === user_id) { f.token_hash = token_hash; f.label = label; f.rotated_at = rotated_at; }
      }
      return { meta: { changes: 1 } };
    }
    if (q === 'UPDATE calendar_feeds SET last_accessed_at = ? WHERE id = ?') {
      const f = calendarFeeds.get(params[1]);
      if (f) f.last_accessed_at = params[0];
      return { meta: { changes: f ? 1 : 0 } };
    }
    if (q === 'SELECT id FROM push_subscriptions WHERE endpoint = ?') {
      const found = [...pushSubscriptions.values()].find((s) => s.endpoint === params[0]);
      return { first: found ? { id: found.id } : null };
    }
    if (q.startsWith('SELECT id, user_id, endpoint, p256dh')) {
      if (q.includes('WHERE user_id = ?')) {
        return { all: { results: [...pushSubscriptions.values()].filter((s) => s.user_id === params[0]).map((s) => ({ ...s })) } };
      }
      if (q.includes('WHERE endpoint = ?')) {
        const found = [...pushSubscriptions.values()].find((s) => s.endpoint === params[0]);
        return { first: found ? { ...found } : null };
      }
      if (q.includes('WHERE id = ?')) {
        const found = pushSubscriptions.get(params[0]);
        return { first: found ? { ...found } : null };
      }
    }
    if (q.startsWith('SELECT ps.id, ps.user_id, ps.endpoint')) {
      const limit = Number(params[0]) || 25;
      const results = [...pushSubscriptions.values()]
        .filter((s) => userData.has(s.user_id))
        .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
        .slice(0, limit)
        .map((s) => {
          const ud = userData.get(s.user_id);
          return { ...s, events_json: ud.events_json, settings_json: ud.settings_json };
        });
      return { all: { results } };
    }
    if (q.startsWith('INSERT INTO push_subscriptions ')) {
      const [id, user_id, endpoint, p256dh, auth_key, timezone, user_agent, created_at, updated_at] = params;
      pushSubscriptions.set(id, { id, user_id, endpoint, p256dh, auth_key, timezone, user_agent, created_at, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE push_subscriptions SET ')) {
      const [user_id, p256dh, auth_key, timezone, user_agent, updated_at, endpoint] = params;
      for (const s of pushSubscriptions.values()) {
        if (s.endpoint === endpoint) {
          Object.assign(s, { user_id, p256dh, auth_key, timezone, user_agent, updated_at });
        }
      }
      return { meta: { changes: 1 } };
    }
    if (q === 'SELECT 1 AS hit FROM push_sent_log WHERE subscription_id = ? AND occurrence_key = ?') {
      return { first: pushSentLog.has(`${params[0]}::${params[1]}`) ? { hit: 1 } : null };
    }
    if (q.startsWith('INSERT OR IGNORE INTO push_sent_log ')) {
      const key = `${params[0]}::${params[1]}`;
      if (!pushSentLog.has(key)) pushSentLog.set(key, { subscription_id: params[0], occurrence_key: params[1], sent_at: params[2] });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO auth_tokens ')) {
      const [id, user_id, purpose, token_hash, expires_at, created_at] = params;
      authTokens.set(id, { id, user_id, purpose, token_hash, expires_at, used_at: null, created_at });
      return { meta: { changes: 1 } };
    }
    if (q === 'UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL') {
      for (const t of authTokens.values()) {
        if (t.user_id === params[1] && t.purpose === params[2] && !t.used_at) t.used_at = params[0];
      }
      return { meta: { changes: 1 } };
    }
    if (q === 'SELECT id, user_id, purpose, token_hash, expires_at, used_at, created_at FROM auth_tokens WHERE token_hash = ? AND purpose = ?') {
      const found = [...authTokens.values()].find((t) => t.token_hash === params[0] && t.purpose === params[1]);
      return { first: found ? { ...found } : null };
    }
    if (q === 'UPDATE auth_tokens SET used_at = ? WHERE id = ?') {
      const t = authTokens.get(params[1]);
      if (t) t.used_at = params[0];
      return { meta: { changes: t ? 1 : 0 } };
    }
    throw new Error(`Unhandled mock D1 SQL: ${q}`);
  };

  return {
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() { return exec(sql, bound).first; },
        async all() { return exec(sql, bound).all; },
        async run() { return exec(sql, bound); },
        _exec() { return exec(sql, bound); }
      };
      return stmt;
    },
    async batch(stmts) {
      return stmts.map((s) => s._exec());
    },
    _tables: { users, oauth, sessions, userData, calendarFeeds, pushSubscriptions, pushSentLog, authTokens }
  };
}

test('auth.mjs is pure WebCrypto ESM with zero Node.js built-in imports and caps PBKDF2 at 100,000', () => {
  const src = readFileSync(new URL('../auth.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from\s+['"]node:/, 'auth.mjs must not import node: built-ins');
  assert.doesNotMatch(src, /\brequire\s*\(/, 'auth.mjs must not call require()');
  assert.doesNotMatch(src, /Math\.random\s*\(/, 'auth.mjs must not use Math.random()');
  assert.equal(PBKDF2_ITERATIONS, 100000);
});

test('password hashing, constant-time comparison, and secret placeholder checks work accurately', async () => {
  const hash = await hashPassword('Correct-Horse-42');
  assert.match(hash, /^pbkdf2_sha256\$100000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  assert.equal(await verifyPassword('Correct-Horse-42', hash), true);
  assert.equal(await verifyPassword('wrong-password', hash), false);
  assert.equal(await verifyPassword('Correct-Horse-42', `${hash}x`), false);
  assert.equal(await verifyPassword('Correct-Horse-42', 'pbkdf2_sha256$600000$abc$def'), false);
  assert.equal(await verifyPassword('Correct-Horse-42', 'not-a-valid-hash'), false);

  assert.equal(await timingSafeEqualStrings('alpha', 'alpha'), true);
  assert.equal(await timingSafeEqualStrings('alpha', 'alphb'), false);
  assert.equal(await timingSafeEqualStrings('short', 'much-longer-string'), false);

  assert.equal(isConfiguredSecret('your_google_client_id_here'), false);
  assert.equal(isConfiguredSecret('changeme'), false);
  assert.equal(isConfiguredSecret('12345.apps.googleusercontent.com'), true);
  assert.equal(isGoogleOAuthConfigured({ GOOGLE_CLIENT_ID: 'your_google_client_id_here', GOOGLE_CLIENT_SECRET: 'real' }), false);
  assert.equal(isGoogleOAuthConfigured({ GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csec' }), true);
});

test('worker.mjs degrades gracefully when D1 binding is missing or schema is uninitialized', async () => {
  const meRes = await worker.fetch(new Request('https://planner.example/api/auth/me'), {}, makeMockCtx());
  assert.equal(meRes.status, 200);
  assert.equal(meRes.headers.get('Cache-Control'), 'no-store');
  const meJson = await meRes.json();
  assert.deepEqual(meJson, {
    authenticated: false,
    user: null,
    dbConfigured: false,
    googleConfigured: false,
    authConfigured: false
  });

  const regRes = await worker.fetch(new Request('https://planner.example/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://planner.example' },
    body: JSON.stringify({ email: 'a@b.com', password: 'password123' })
  }), {}, makeMockCtx());
  assert.equal(regRes.status, 503);
  const regJson = await regRes.json();
  assert.equal(regJson.code, 'db_unconfigured');

  const uninitDb = {
    prepare() {
      return {
        bind() { return this; },
        async first() { throw new Error('D1_ERROR: no such table: users: SQLITE_ERROR'); },
        async all() { throw new Error('D1_ERROR: no such table: users'); },
        async run() { throw new Error('D1_ERROR: no such table: users'); }
      };
    }
  };
  const missingTblRes = await worker.fetch(new Request('https://planner.example/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://planner.example' },
    body: JSON.stringify({ email: 'a@b.com', password: 'password123' })
  }), { DB: uninitDb }, makeMockCtx());
  assert.equal(missingTblRes.status, 503);
  const missingJson = await missingTblRes.json();
  assert.equal(missingJson.code, 'db_not_initialized');
});

test('full email/password lifecycle, optimistic sync, profile, CSRF, and deletion on D1 mock', async () => {
  const d1 = createMockD1();
  const env = { DB: d1 };
  const ctx = makeMockCtx();
  const origin = 'https://smart-week-planner.example';

  // Reject cross-origin POST
  const csrfRes = await worker.fetch(new Request(`${origin}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'Password123!' })
  }), env, ctx);
  assert.equal(csrfRes.status, 403);

  // Reject weak password
  const weakRes = await worker.fetch(new Request(`${origin}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email: 'alice@example.com', password: 'short' })
  }), env, ctx);
  assert.equal(weakRes.status, 400);

  // Register
  const regRes = await worker.fetch(new Request(`${origin}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'User-Agent': 'UnitTest' },
    body: JSON.stringify({ email: 'Alice@Example.com', password: 'Password123!', name: 'Alice Lin' })
  }), env, ctx);
  assert.equal(regRes.status, 201);
  const setCookie = regRes.headers.get('set-cookie') || '';
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Secure/);
  const cookie = extractCookiePair(regRes, SESSION_COOKIE_NAME);
  assert.ok(cookie.length > 30);
  const regBody = await regRes.json();
  assert.equal(regBody.user.email, 'alice@example.com');
  assert.equal(regBody.user.name, 'Alice Lin');
  assert.equal(regBody.user.initials, 'AL');
  assert.equal(regBody.user.hasPassword, true);
  assert.equal(regBody.user.password_hash, undefined);
  assert.equal(JSON.stringify(regBody).includes('Password123!'), false);

  // Verify session token is stored hashed, not plaintext
  const rawToken = parseCookies(cookie)[SESSION_COOKIE_NAME];
  const storedSessions = [...d1._tables.sessions.values()];
  assert.equal(storedSessions.length, 1);
  assert.notEqual(storedSessions[0].token_hash, rawToken);
  assert.equal(storedSessions[0].token_hash, await sha256Base64Url(rawToken));

  // Duplicate email -> non-enumerating 400 registration_failed
  const dupRes = await worker.fetch(new Request(`${origin}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email: 'alice@example.com', password: 'OtherPassword!' })
  }), env, ctx);
  assert.equal(dupRes.status, 400);
  const dupJson = await dupRes.json();
  assert.equal(dupJson.code, 'registration_failed');
  assert.equal(/already exists/i.test(dupJson.error || ''), false);

  // GET /api/auth/me authenticated
  const meRes = await worker.fetch(new Request(`${origin}/api/auth/me`, {
    headers: { Cookie: cookie }
  }), env, ctx);
  const meJson = await meRes.json();
  assert.equal(meJson.authenticated, true);
  assert.equal(meJson.user.id, regBody.user.id);

  // Initial empty account data
  const data0Res = await worker.fetch(new Request(`${origin}/api/account/data`, {
    headers: { Cookie: cookie }
  }), env, ctx);
  assert.equal(data0Res.status, 200);
  const data0 = await data0Res.json();
  assert.equal(data0.hasData, false);
  assert.equal(data0.version, 0);

  // PUT account data v0 -> v1
  const put1Res = await worker.fetch(new Request(`${origin}/api/account/data`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
    body: JSON.stringify({
      events: [{ id: 'ev-1', title: 'Algorithms', day: 0, start: 9, duration: 1.5 }],
      tasks: [{ id: 't-1', title: 'Read ch 4', done: false }],
      settings: { name: 'Alice Lin', uiStyle: 'm', theme: 'dark' },
      baseVersion: 0
    })
  }), env, ctx);
  assert.equal(put1Res.status, 200);
  const put1 = await put1Res.json();
  assert.equal(put1.version, 1);

  // Stale baseVersion -> 409 conflict
  const conflictRes = await worker.fetch(new Request(`${origin}/api/account/data`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
    body: JSON.stringify({
      events: [],
      tasks: [],
      settings: {},
      baseVersion: 0
    })
  }), env, ctx);
  assert.equal(conflictRes.status, 409);
  const conflictJson = await conflictRes.json();
  assert.equal(conflictJson.code, 'version_conflict');
  assert.equal(conflictJson.serverVersion, 1);
  assert.equal(conflictJson.data.events.length, 1);

  // Force overwrite -> v2
  const forceRes = await worker.fetch(new Request(`${origin}/api/account/data`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
    body: JSON.stringify({
      events: [{ id: 'ev-2', title: 'Gym', day: 2, start: 18, duration: 1 }],
      tasks: [],
      settings: { name: 'Alice Lin', uiStyle: 'n' },
      force: true
    })
  }), env, ctx);
  assert.equal(forceRes.status, 200);
  assert.equal((await forceRes.json()).version, 2);

  // Oversized payload -> 413
  const bigRes = await worker.fetch(new Request(`${origin}/api/account/data`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': String(MAX_SYNC_PAYLOAD_BYTES + 100),
      Origin: origin,
      Cookie: cookie
    },
    body: '{}'
  }), env, ctx);
  assert.equal(bigRes.status, 413);

  // Profile update & password change
  const badPwPatch = await worker.fetch(new Request(`${origin}/api/account/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
    body: JSON.stringify({ currentPassword: 'nope', newPassword: 'NewPassword456!' })
  }), env, ctx);
  assert.equal(badPwPatch.status, 401);

  const okPatch = await worker.fetch(new Request(`${origin}/api/account/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
    body: JSON.stringify({ name: 'Alice M', initials: 'AM', currentPassword: 'Password123!', newPassword: 'NewPassword456!' })
  }), env, ctx);
  assert.equal(okPatch.status, 200);
  assert.equal((await okPatch.json()).user.name, 'Alice M');

  // Logout revokes session
  const outRes = await worker.fetch(new Request(`${origin}/api/auth/logout`, {
    method: 'POST',
    headers: { Origin: origin, Cookie: cookie }
  }), env, ctx);
  assert.equal(outRes.status, 200);
  assert.equal(d1._tables.sessions.size, 0);

  const afterOutRes = await worker.fetch(new Request(`${origin}/api/account/data`, {
    headers: { Cookie: cookie }
  }), env, ctx);
  assert.equal(afterOutRes.status, 401);

  // Login fails with old password, succeeds with new password
  const oldLogin = await worker.fetch(new Request(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email: 'alice@example.com', password: 'Password123!' })
  }), env, ctx);
  assert.equal(oldLogin.status, 401);

  const newLogin = await worker.fetch(new Request(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email: 'alice@example.com', password: 'NewPassword456!' })
  }), env, ctx);
  assert.equal(newLogin.status, 200);
  const newCookie = extractCookiePair(newLogin, SESSION_COOKIE_NAME);

  // Delete account cascades all tables
  const badDel = await worker.fetch(new Request(`${origin}/api/account`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: newCookie },
    body: JSON.stringify({ password: 'wrong' })
  }), env, ctx);
  assert.equal(badDel.status, 401);

  const okDel = await worker.fetch(new Request(`${origin}/api/account`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: newCookie },
    body: JSON.stringify({ password: 'NewPassword456!' })
  }), env, ctx);
  assert.equal(okDel.status, 200);
  assert.equal(d1._tables.users.size, 0);
  assert.equal(d1._tables.sessions.size, 0);
  assert.equal(d1._tables.userData.size, 0);
  await ctx.flush();
});

test('Google OAuth 2.0 PKCE flow creates user, links matching verified email, rejects bad state, and hides secrets', async () => {
  const d1 = createMockD1();
  const store = createD1AccountStore(d1);
  const env = {
    DB: d1,
    GOOGLE_CLIENT_ID: 'test-google-client-id',
    GOOGLE_CLIENT_SECRET: 'super-secret-google-oauth-value'
  };
  const ctx = makeMockCtx();
  const origin = 'https://smart-week-planner.example';

  // Step 1: Start OAuth
  const startRes = await handleAuthAndAccountRequest(
    new Request(`${origin}/api/auth/google`),
    env,
    ctx,
    { store }
  );
  assert.equal(startRes.status, 302);
  const authUrl = new URL(startRes.headers.get('location'));
  assert.equal(authUrl.origin, 'https://accounts.google.com');
  assert.equal(authUrl.searchParams.get('client_id'), 'test-google-client-id');
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authUrl.searchParams.get('redirect_uri'), `${origin}/api/auth/google/callback`);
  const stateParam = authUrl.searchParams.get('state');
  const stateCookie = extractCookiePair(startRes, 'swp_oauth_state');
  assert.ok(stateParam && stateCookie);

  // Step 2: Mismatched state is rejected
  const badStateRes = await handleAuthAndAccountRequest(
    new Request(`${origin}/api/auth/google/callback?code=abc&state=wrong-state`, {
      headers: { Cookie: stateCookie }
    }),
    env,
    ctx,
    { store }
  );
  assert.equal(badStateRes.status, 302);
  assert.equal(badStateRes.headers.get('location'), `${origin}/?auth_error=invalid_state`);

  // Step 3: Cancelled by user
  const cancelRes = await handleAuthAndAccountRequest(
    new Request(`${origin}/api/auth/google/callback?error=access_denied`, {
      headers: { Cookie: stateCookie }
    }),
    env,
    ctx,
    { store }
  );
  assert.equal(cancelRes.headers.get('location'), `${origin}/?auth_error=google_cancelled`);

  // Step 4: Successful callback creates new Google user
  const fetchMock = async (url, init) => {
    if (String(url).includes('oauth2.googleapis.com/token')) {
      assert.match(init.body, /code_verifier=/);
      assert.match(init.body, /code=good-code/);
      return new Response(JSON.stringify({ access_token: 'ya29.fake-access' }), { status: 200 });
    }
    if (String(url).includes('openidconnect.googleapis.com/v1/userinfo')) {
      assert.equal(init.headers.Authorization, 'Bearer ya29.fake-access');
      return new Response(JSON.stringify({
        sub: 'google-sub-999',
        email: 'Wilson@Example.com',
        email_verified: true,
        name: 'Wilson Zou',
        picture: 'https://lh3.googleusercontent.com/avatar.png'
      }), { status: 200 });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const cbRes = await handleAuthAndAccountRequest(
    new Request(`${origin}/api/auth/google/callback?code=good-code&state=${encodeURIComponent(stateParam)}`, {
      headers: { Cookie: stateCookie }
    }),
    env,
    ctx,
    { store, fetchImpl: fetchMock }
  );
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get('location'), `${origin}/?auth=google_ok&new_user=1`);
  const sessionCookie = extractCookiePair(cbRes, SESSION_COOKIE_NAME);
  assert.ok(sessionCookie);

  const meRes = await handleAuthAndAccountRequest(
    new Request(`${origin}/api/auth/me`, { headers: { Cookie: sessionCookie } }),
    env,
    ctx,
    { store }
  );
  const meText = await meRes.text();
  assert.equal(meText.includes('super-secret-google-oauth-value'), false);
  const me = JSON.parse(meText);
  assert.equal(me.authenticated, true);
  assert.equal(me.user.email, 'wilson@example.com');
  assert.equal(me.user.hasPassword, false);
  assert.deepEqual(me.user.providers, ['google']);
  assert.equal(me.user.avatarUrl, 'https://lh3.googleusercontent.com/avatar.png');

  // Password login rejected on Google-only account
  const pwLogin = await handleAuthAndAccountRequest(
    new Request(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ email: 'wilson@example.com', password: 'Password123!' })
    }),
    env,
    ctx,
    { store }
  );
  assert.equal(pwLogin.status, 401);

  // Google-only user can delete account with confirm: "DELETE"
  const badDel = await handleAuthAndAccountRequest(
    new Request(`${origin}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: sessionCookie },
      body: JSON.stringify({ confirm: 'NOPE' })
    }),
    env,
    ctx,
    { store }
  );
  assert.equal(badDel.status, 400);

  const okDel = await handleAuthAndAccountRequest(
    new Request(`${origin}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: sessionCookie },
      body: JSON.stringify({ confirm: 'DELETE' })
    }),
    env,
    ctx,
    { store }
  );
  assert.equal(okDel.status, 200);
  assert.equal(d1._tables.users.size, 0);
  assert.equal(d1._tables.oauth.size, 0);
  await ctx.flush();
});

test('server.mjs blocks auth/db/migration files and forwards local-db auth cookies without wildcard CORS', async () => {
  assert.equal(isBlockedStaticPath('/auth.mjs'), true);
  assert.equal(isBlockedStaticPath('/local-db.mjs'), true);
  assert.equal(isBlockedStaticPath('/migrations/0001_init_accounts.sql'), true);
  assert.equal(isBlockedStaticPath('/.local-accounts.json'), true);

  const tmpDir = mkdtempSync(join(tmpdir(), 'swp-auth-'));
  try {
    const dbPath = join(tmpDir, 'accounts.json');
    const store = createLocalAccountStore(dbPath);

    const regReq = Object.assign(
      Readable.from([JSON.stringify({ email: 'dev@local.test', password: 'LocalPassword1!', name: 'Dev User' })]),
      {
        method: 'POST',
        url: '/api/auth/register',
        headers: {
          host: 'localhost:4173',
          origin: 'http://localhost:4173',
          'content-type': 'application/json'
        }
      }
    );
    const regRes = makeMockRes();
    await handleHttpRequest(regReq, regRes, { accountStore: store, env: {} });
    assert.equal(regRes.statusCode, 201);
    assert.equal(regRes.getHeader('access-control-allow-origin'), undefined);
    const setCookie = regRes.getHeader('set-cookie');
    assert.ok(typeof setCookie === 'string' && setCookie.includes(`${SESSION_COOKIE_NAME}=`));
    assert.equal(setCookie.includes('Secure'), false, 'HTTP localhost cookie omits Secure flag');

    // Reload store from disk to verify persistence across restarts
    const reloadedStore = createLocalAccountStore(dbPath);
    const cookiePair = setCookie.split(';')[0];
    const meRes = makeMockRes();
    await handleHttpRequest(
      { method: 'GET', url: '/api/auth/me', headers: { host: 'localhost:4173', cookie: cookiePair } },
      meRes,
      { accountStore: reloadedStore, env: {} }
    );
    assert.equal(meRes.statusCode, 200);
    const me = JSON.parse(meRes.getBody());
    assert.equal(me.authenticated, true);
    assert.equal(me.user.email, 'dev@local.test');
    assert.equal(me.dbConfigured, true);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('index.html has zero duplicate element IDs and a single #accountSection', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const seen = new Set();
  const duplicates = [];
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) {
    const id = m[1];
    if (seen.has(id)) duplicates.push(id);
    seen.add(id);
  }
  assert.deepEqual(duplicates, [], `Duplicate IDs found in index.html: ${duplicates.join(', ')}`);
  assert.equal((html.match(/\bid="accountSection"/g) || []).length, 1);
  assert.equal((html.match(/\bid="authGate"/g) || []).length, 1);
});
