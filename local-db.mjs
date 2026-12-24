/**
 * Lightweight file-backed account store for local Node development (`node server.mjs`)
 * and automated tests. Mirrors the `createD1AccountStore` contract in `auth.mjs`.
 * Never imported by Cloudflare Workers (`worker.mjs`).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

function emptyState() {
  return {
    users: [],
    oauthAccounts: [],
    sessions: [],
    userData: {},
    calendarFeeds: [],
    pushSubscriptions: [],
    pushSentLog: [],
    authTokens: []
  };
}

function clone(val) {
  return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
}

export function createLocalAccountStore(filePath) {
  let state = emptyState();

  const load = () => {
    if (!filePath || !existsSync(filePath)) return;
    try {
      const raw = JSON.parse(readFileSync(filePath, 'utf8'));
      state = {
        users: Array.isArray(raw?.users) ? raw.users : [],
        oauthAccounts: Array.isArray(raw?.oauthAccounts) ? raw.oauthAccounts : [],
        sessions: Array.isArray(raw?.sessions) ? raw.sessions : [],
        userData: raw?.userData && typeof raw.userData === 'object' ? raw.userData : {},
        calendarFeeds: Array.isArray(raw?.calendarFeeds) ? raw.calendarFeeds : [],
        pushSubscriptions: Array.isArray(raw?.pushSubscriptions) ? raw.pushSubscriptions : [],
        pushSentLog: Array.isArray(raw?.pushSentLog) ? raw.pushSentLog : [],
        authTokens: Array.isArray(raw?.authTokens) ? raw.authTokens : []
      };
    } catch {
      state = emptyState();
    }
  };

  const persist = () => {
    if (!filePath) return;
    mkdirSync(dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    renameSync(tmpPath, filePath);
  };

  load();

  return {
    async findUserById(id) {
      return clone(state.users.find((u) => u.id === id) || null);
    },

    async findUserByEmail(email) {
      const target = String(email || '').toLowerCase();
      return clone(state.users.find((u) => u.email.toLowerCase() === target) || null);
    },

    async findOAuthAccount(provider, providerAccountId) {
      return clone(
        state.oauthAccounts.find(
          (a) => a.provider === provider && a.provider_account_id === providerAccountId
        ) || null
      );
    },

    async listUserProviders(user) {
      if (!user) return [];
      const providers = user.password_hash ? ['password'] : [];
      for (const acc of state.oauthAccounts) {
        if (acc.user_id === user.id && !providers.includes(acc.provider)) {
          providers.push(acc.provider);
        }
      }
      return providers;
    },

    async createUser({ id, email, emailVerified = false, name, initials, avatarUrl = null, passwordHash = null, nowIso }) {
      const lower = String(email || '').toLowerCase();
      if (state.users.some((u) => u.email.toLowerCase() === lower)) {
        const err = new Error('UNIQUE constraint failed: users.email');
        err.code = 'UNIQUE_CONSTRAINT';
        throw err;
      }
      const user = {
        id,
        email: lower,
        email_verified: emailVerified ? 1 : 0,
        name,
        initials,
        avatar_url: avatarUrl,
        password_hash: passwordHash,
        created_at: nowIso,
        updated_at: nowIso
      };
      state.users.push(user);
      state.userData[id] = {
        events: [],
        tasks: [],
        settings: {},
        version: 0,
        updatedAt: nowIso
      };
      persist();
      return clone(user);
    },

    async linkOAuthAccount({ provider, providerAccountId, userId, email, nowIso }) {
      const exists = state.oauthAccounts.some(
        (a) => a.provider === provider && a.provider_account_id === providerAccountId
      );
      if (exists) return;
      state.oauthAccounts.push({
        provider,
        provider_account_id: providerAccountId,
        user_id: userId,
        email,
        created_at: nowIso
      });
      persist();
    },

    async updateUser(userId, fields, nowIso) {
      const user = state.users.find((u) => u.id === userId);
      if (!user) return null;
      if (fields.name !== undefined) user.name = fields.name;
      if (fields.initials !== undefined) user.initials = fields.initials;
      if (fields.avatarUrl !== undefined) user.avatar_url = fields.avatarUrl;
      if (fields.emailVerified !== undefined) user.email_verified = fields.emailVerified ? 1 : 0;
      if (fields.passwordHash !== undefined) user.password_hash = fields.passwordHash;
      user.updated_at = nowIso;
      persist();
      return clone(user);
    },

    async deleteUser(userId) {
      const removedSubIds = new Set(
        state.pushSubscriptions.filter((s) => s.user_id === userId).map((s) => s.id)
      );
      state.pushSentLog = state.pushSentLog.filter((l) => !removedSubIds.has(l.subscription_id));
      state.pushSubscriptions = state.pushSubscriptions.filter((s) => s.user_id !== userId);
      state.calendarFeeds = state.calendarFeeds.filter((f) => f.user_id !== userId);
      state.authTokens = state.authTokens.filter((t) => t.user_id !== userId);
      state.sessions = state.sessions.filter((s) => s.user_id !== userId);
      state.oauthAccounts = state.oauthAccounts.filter((a) => a.user_id !== userId);
      delete state.userData[userId];
      state.users = state.users.filter((u) => u.id !== userId);
      persist();
    },

    async deleteAllSessionsForUser(userId) {
      const before = state.sessions.length;
      state.sessions = state.sessions.filter((s) => s.user_id !== userId);
      if (state.sessions.length !== before) persist();
    },

    async createSession({ id, userId, tokenHash, expiresAt, nowIso, userAgent = null }) {
      state.sessions.push({
        id,
        user_id: userId,
        token_hash: tokenHash,
        expires_at: expiresAt,
        created_at: nowIso,
        last_seen_at: nowIso,
        user_agent: userAgent
      });
      persist();
    },

    async findSessionByTokenHash(tokenHash) {
      return clone(state.sessions.find((s) => s.token_hash === tokenHash) || null);
    },

    async touchSession(sessionId, nowIso) {
      const session = state.sessions.find((s) => s.id === sessionId);
      if (!session) return;
      session.last_seen_at = nowIso;
      persist();
    },

    async deleteSessionByTokenHash(tokenHash) {
      const before = state.sessions.length;
      state.sessions = state.sessions.filter((s) => s.token_hash !== tokenHash);
      if (state.sessions.length !== before) persist();
    },

    async deleteSessionById(sessionId) {
      const before = state.sessions.length;
      state.sessions = state.sessions.filter((s) => s.id !== sessionId);
      if (state.sessions.length !== before) persist();
    },

    async purgeExpiredSessions(nowIso) {
      const nowMs = Date.parse(nowIso);
      const before = state.sessions.length;
      state.sessions = state.sessions.filter((s) => Date.parse(s.expires_at) > nowMs);
      if (state.sessions.length !== before) persist();
    },

    async getUserData(userId) {
      return clone(state.userData[userId] || null);
    },

    async saveUserData(userId, { events, tasks, settings, baseVersion = null, force = false, nowIso }) {
      const existing = state.userData[userId];
      if (!existing) {
        const record = {
          events: clone(events),
          tasks: clone(tasks),
          settings: clone(settings),
          version: 1,
          updatedAt: nowIso
        };
        state.userData[userId] = record;
        persist();
        return { ok: true, version: 1, updatedAt: nowIso };
      }

      if (!force && baseVersion !== null && baseVersion !== undefined && Number(baseVersion) !== existing.version) {
        return { ok: false, conflict: true, current: clone(existing) };
      }

      const nextVersion = existing.version + 1;
      state.userData[userId] = {
        events: clone(events),
        tasks: clone(tasks),
        settings: clone(settings),
        version: nextVersion,
        updatedAt: nowIso
      };
      persist();
      return { ok: true, version: nextVersion, updatedAt: nowIso };
    },

    // Calendar WebCal feeds (hashed tokens only)
    async getCalendarFeedByUserId(userId) {
      return clone(state.calendarFeeds.find((f) => f.user_id === userId) || null);
    },

    async findCalendarFeedByTokenHash(tokenHash) {
      return clone(state.calendarFeeds.find((f) => f.token_hash === tokenHash) || null);
    },

    async upsertCalendarFeed({ id, userId, tokenHash, label = 'Smart Week Planner', nowIso }) {
      const existing = state.calendarFeeds.find((f) => f.user_id === userId);
      if (existing) {
        existing.token_hash = tokenHash;
        existing.label = label;
        existing.rotated_at = nowIso;
        persist();
        return clone(existing);
      }
      const feed = {
        id,
        user_id: userId,
        token_hash: tokenHash,
        label,
        created_at: nowIso,
        rotated_at: nowIso,
        last_accessed_at: null
      };
      state.calendarFeeds.push(feed);
      persist();
      return clone(feed);
    },

    async touchCalendarFeedAccess(feedId, nowIso) {
      const feed = state.calendarFeeds.find((f) => f.id === feedId);
      if (!feed) return;
      feed.last_accessed_at = nowIso;
      persist();
    },

    async deleteCalendarFeedByUserId(userId) {
      const before = state.calendarFeeds.length;
      state.calendarFeeds = state.calendarFeeds.filter((f) => f.user_id !== userId);
      if (state.calendarFeeds.length !== before) persist();
    },

    // Web Push subscriptions & deduplication log
    async listPushSubscriptionsByUserId(userId) {
      return clone(state.pushSubscriptions.filter((s) => s.user_id === userId));
    },

    async listActivePushSubscriptionsWithData(limit = 25) {
      const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
      const sorted = [...state.pushSubscriptions]
        .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
        .slice(0, safeLimit);
      return sorted
        .filter((s) => state.userData[s.user_id])
        .map((s) => ({
          id: s.id,
          user_id: s.user_id,
          endpoint: s.endpoint,
          p256dh: s.p256dh,
          auth_key: s.auth_key,
          timezone: s.timezone || 'UTC',
          user_agent: s.user_agent || null,
          events: clone(state.userData[s.user_id].events || []),
          settings: clone(state.userData[s.user_id].settings || {})
        }));
    },

    async upsertPushSubscription({ id, userId, endpoint, p256dh, authKey, timezone = 'UTC', userAgent = null, nowIso }) {
      const existing = state.pushSubscriptions.find((s) => s.endpoint === endpoint);
      if (existing) {
        existing.user_id = userId;
        existing.p256dh = p256dh;
        existing.auth_key = authKey;
        existing.timezone = timezone;
        existing.user_agent = userAgent;
        existing.updated_at = nowIso;
        persist();
        return clone(existing);
      }
      const sub = {
        id,
        user_id: userId,
        endpoint,
        p256dh,
        auth_key: authKey,
        timezone,
        user_agent: userAgent,
        created_at: nowIso,
        updated_at: nowIso
      };
      state.pushSubscriptions.push(sub);
      persist();
      return clone(sub);
    },

    async deletePushSubscriptionByEndpoint(userId, endpoint) {
      const removedIds = new Set(
        state.pushSubscriptions.filter((s) => s.user_id === userId && s.endpoint === endpoint).map((s) => s.id)
      );
      if (!removedIds.size) return;
      state.pushSentLog = state.pushSentLog.filter((l) => !removedIds.has(l.subscription_id));
      state.pushSubscriptions = state.pushSubscriptions.filter((s) => !removedIds.has(s.id));
      persist();
    },

    async deletePushSubscriptionById(id) {
      const before = state.pushSubscriptions.length;
      state.pushSentLog = state.pushSentLog.filter((l) => l.subscription_id !== id);
      state.pushSubscriptions = state.pushSubscriptions.filter((s) => s.id !== id);
      if (state.pushSubscriptions.length !== before) persist();
    },

    async hasPushBeenSent(subscriptionId, occurrenceKey) {
      return state.pushSentLog.some((l) => l.subscription_id === subscriptionId && l.occurrence_key === occurrenceKey);
    },

    async recordPushSent(subscriptionId, occurrenceKey, nowIso) {
      if (state.pushSentLog.some((l) => l.subscription_id === subscriptionId && l.occurrence_key === occurrenceKey)) {
        return;
      }
      state.pushSentLog.push({ subscription_id: subscriptionId, occurrence_key: occurrenceKey, sent_at: nowIso });
      persist();
    },

    async purgeOldPushSentLog(cutoffIso) {
      const cutoffMs = Date.parse(cutoffIso);
      const before = state.pushSentLog.length;
      state.pushSentLog = state.pushSentLog.filter((l) => Date.parse(l.sent_at) > cutoffMs);
      if (state.pushSentLog.length !== before) persist();
    },

    // One-time auth tokens (password_reset / email_verify)
    async createAuthToken({ id, userId, purpose, tokenHash, expiresAt, nowIso }) {
      const rec = {
        id,
        user_id: userId,
        purpose,
        token_hash: tokenHash,
        expires_at: expiresAt,
        used_at: null,
        created_at: nowIso
      };
      state.authTokens.push(rec);
      persist();
      return clone(rec);
    },

    async invalidateUnusedAuthTokens(userId, purpose, nowIso) {
      let changed = false;
      for (const t of state.authTokens) {
        if (t.user_id === userId && t.purpose === purpose && !t.used_at) {
          t.used_at = nowIso;
          changed = true;
        }
      }
      if (changed) persist();
    },

    async findAuthTokenByHash(tokenHash, purpose) {
      return clone(state.authTokens.find((t) => t.token_hash === tokenHash && t.purpose === purpose) || null);
    },

    async markAuthTokenUsed(tokenId, nowIso) {
      const t = state.authTokens.find((x) => x.id === tokenId);
      if (!t) return;
      t.used_at = nowIso;
      persist();
    },

    async purgeExpiredAuthTokens(nowIso) {
      const cutoffMs = Date.parse(nowIso);
      const before = state.authTokens.length;
      state.authTokens = state.authTokens.filter((t) => Date.parse(t.expires_at) > cutoffMs);
      if (state.authTokens.length !== before) persist();
    }
  };
}
