import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createD1AccountStore } from '../auth.mjs';
import { createLocalAccountStore } from '../local-db.mjs';

function createM2MockD1() {
  const users = new Map();
  const userData = new Map();
  const sessions = new Map();
  const oauth = new Map();
  const feeds = new Map();
  const subs = new Map();
  const sent = new Map();
  const tokens = new Map();

  const exec = (sql, params) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('INSERT INTO users ')) {
      const [id, email, email_verified, name, initials, avatar_url, password_hash, created_at, updated_at] = params;
      users.set(id, { id, email, email_verified, name, initials, avatar_url, password_hash, created_at, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO user_data ')) {
      const [user_id, events_json, tasks_json, settings_json, updated_at] = params;
      userData.set(user_id, { user_id, events_json, tasks_json, settings_json, version: 0, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('SELECT id, email, email_verified')) {
      const found = users.get(params[0]);
      return { first: found ? { ...found } : null };
    }
    if (q.startsWith('SELECT id, user_id, token_hash, label') && q.includes('WHERE user_id = ?')) {
      const found = [...feeds.values()].find((f) => f.user_id === params[0]);
      return { first: found ? { ...found } : null };
    }
    if (q.startsWith('SELECT id, user_id, token_hash, label') && q.includes('WHERE token_hash = ?')) {
      const found = [...feeds.values()].find((f) => f.token_hash === params[0]);
      return { first: found ? { ...found } : null };
    }
    if (q.startsWith('INSERT INTO calendar_feeds ')) {
      const [id, user_id, token_hash, label, created_at, rotated_at] = params;
      feeds.set(id, { id, user_id, token_hash, label, created_at, rotated_at, last_accessed_at: null });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE calendar_feeds SET token_hash = ?')) {
      const [token_hash, label, rotated_at, user_id] = params;
      for (const f of feeds.values()) if (f.user_id === user_id) Object.assign(f, { token_hash, label, rotated_at });
      return { meta: { changes: 1 } };
    }
    if (q === 'UPDATE calendar_feeds SET last_accessed_at = ? WHERE id = ?') {
      const f = feeds.get(params[1]);
      if (f) f.last_accessed_at = params[0];
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM calendar_feeds WHERE user_id = ?') {
      for (const [k, f] of feeds.entries()) if (f.user_id === params[0]) feeds.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'SELECT id FROM push_subscriptions WHERE endpoint = ?') {
      const found = [...subs.values()].find((s) => s.endpoint === params[0]);
      return { first: found ? { id: found.id } : null };
    }
    if (q.startsWith('SELECT id, user_id, endpoint, p256dh')) {
      if (q.includes('WHERE user_id = ?')) return { all: { results: [...subs.values()].filter((s) => s.user_id === params[0]).map((s) => ({ ...s })) } };
      if (q.includes('WHERE endpoint = ?')) {
        const found = [...subs.values()].find((s) => s.endpoint === params[0]);
        return { first: found ? { ...found } : null };
      }
      if (q.includes('WHERE id = ?')) return { first: subs.get(params[0]) ? { ...subs.get(params[0]) } : null };
    }
    if (q.startsWith('SELECT ps.id, ps.user_id, ps.endpoint')) {
      const results = [...subs.values()]
        .filter((s) => userData.has(s.user_id))
        .slice(0, Number(params[0]) || 25)
        .map((s) => ({ ...s, events_json: userData.get(s.user_id).events_json, settings_json: userData.get(s.user_id).settings_json }));
      return { all: { results } };
    }
    if (q.startsWith('INSERT INTO push_subscriptions ')) {
      const [id, user_id, endpoint, p256dh, auth_key, timezone, user_agent, created_at, updated_at] = params;
      subs.set(id, { id, user_id, endpoint, p256dh, auth_key, timezone, user_agent, created_at, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE push_subscriptions SET ')) {
      const [user_id, p256dh, auth_key, timezone, user_agent, updated_at, endpoint] = params;
      for (const s of subs.values()) if (s.endpoint === endpoint) Object.assign(s, { user_id, p256dh, auth_key, timezone, user_agent, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q === 'SELECT 1 AS hit FROM push_sent_log WHERE subscription_id = ? AND occurrence_key = ?') {
      return { first: sent.has(`${params[0]}::${params[1]}`) ? { hit: 1 } : null };
    }
    if (q.startsWith('INSERT OR IGNORE INTO push_sent_log ')) {
      const key = `${params[0]}::${params[1]}`;
      if (!sent.has(key)) sent.set(key, { subscription_id: params[0], occurrence_key: params[1], sent_at: params[2] });
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_sent_log WHERE sent_at <= ?') {
      const cutoff = Date.parse(params[0]);
      for (const [k, l] of sent.entries()) if (Date.parse(l.sent_at) <= cutoff) sent.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_sent_log WHERE subscription_id = ?') {
      for (const [k, l] of sent.entries()) if (l.subscription_id === params[0]) sent.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('DELETE FROM push_sent_log WHERE subscription_id IN')) {
      const ids = new Set([...subs.values()].filter((s) => s.user_id === params[0]).map((s) => s.id));
      for (const [k, l] of sent.entries()) if (ids.has(l.subscription_id)) sent.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_subscriptions WHERE user_id = ?') {
      for (const [k, s] of subs.entries()) if (s.user_id === params[0]) subs.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?') {
      for (const [k, s] of subs.entries()) if (s.user_id === params[0] && s.endpoint === params[1]) subs.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM push_subscriptions WHERE id = ?') {
      subs.delete(params[0]);
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO auth_tokens ')) {
      const [id, user_id, purpose, token_hash, expires_at, created_at] = params;
      tokens.set(id, { id, user_id, purpose, token_hash, expires_at, used_at: null, created_at });
      return { meta: { changes: 1 } };
    }
    if (q === 'UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL') {
      for (const t of tokens.values()) if (t.user_id === params[1] && t.purpose === params[2] && !t.used_at) t.used_at = params[0];
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('SELECT id, user_id, purpose, token_hash')) {
      const found = [...tokens.values()].find((t) => t.token_hash === params[0] && t.purpose === params[1]);
      return { first: found ? { ...found } : null };
    }
    if (q === 'UPDATE auth_tokens SET used_at = ? WHERE id = ?') {
      const t = tokens.get(params[1]);
      if (t) t.used_at = params[0];
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM auth_tokens WHERE expires_at <= ?') {
      const cutoff = Date.parse(params[0]);
      for (const [k, t] of tokens.entries()) if (Date.parse(t.expires_at) <= cutoff) tokens.delete(k);
      return { meta: { changes: 1 } };
    }
    if (q === 'DELETE FROM auth_tokens WHERE user_id = ?') {
      for (const [k, t] of tokens.entries()) if (t.user_id === params[0]) tokens.delete(k);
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
    throw new Error(`Unhandled SQL in milestone2-db mock: ${q}`);
  };

  return {
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) { bound = args; return stmt; },
        async first() { return exec(sql, bound).first; },
        async all() { return exec(sql, bound).all; },
        async run() { return exec(sql, bound); },
        _exec() { return exec(sql, bound); }
      };
      return stmt;
    },
    async batch(stmts) {
      return stmts.map((s) => s._exec());
    }
  };
}

async function exerciseStore(store, label) {
  const now = '2026-12-24T06:00:00.000Z';
  const later = '2026-12-24T07:00:00.000Z';
  const past = '2026-12-20T00:00:00.000Z';

  await store.createUser({
    id: 'u1',
    email: 'm2@example.com',
    name: 'M2 User',
    initials: 'M2',
    passwordHash: 'pbkdf2_sha256$100000$abc$def',
    nowIso: now
  });

  // Feeds
  assert.equal(await store.getCalendarFeedByUserId('u1'), null, `${label}: initial feed null`);
  const f1 = await store.upsertCalendarFeed({ id: 'f1', userId: 'u1', tokenHash: 'hash1', label: 'My Week', nowIso: now });
  assert.equal(f1.token_hash, 'hash1');
  const f2 = await store.upsertCalendarFeed({ id: 'f2', userId: 'u1', tokenHash: 'hash2', label: 'Rotated', nowIso: later });
  assert.equal(f2.token_hash, 'hash2');
  assert.equal(await store.findCalendarFeedByTokenHash('hash1'), null);
  assert.ok(await store.findCalendarFeedByTokenHash('hash2'));
  await store.touchCalendarFeedAccess(f2.id, later);
  assert.equal((await store.getCalendarFeedByUserId('u1')).last_accessed_at, later);

  // Push subscriptions + sent log
  const sub = await store.upsertPushSubscription({
    id: 's1',
    userId: 'u1',
    endpoint: 'https://push.example/ep1',
    p256dh: 'p256key',
    authKey: 'authkey',
    timezone: 'Asia/Singapore',
    userAgent: 'TestAgent',
    nowIso: now
  });
  assert.equal(sub.timezone, 'Asia/Singapore');
  assert.equal((await store.listPushSubscriptionsByUserId('u1')).length, 1);
  assert.equal((await store.listActivePushSubscriptionsWithData(10)).length, 1);

  assert.equal(await store.hasPushBeenSent('s1', 'occ-1'), false);
  await store.recordPushSent('s1', 'occ-1', past);
  await store.recordPushSent('s1', 'occ-2', now);
  assert.equal(await store.hasPushBeenSent('s1', 'occ-1'), true);
  await store.purgeOldPushSentLog('2026-12-22T00:00:00.000Z');
  assert.equal(await store.hasPushBeenSent('s1', 'occ-1'), false);
  assert.equal(await store.hasPushBeenSent('s1', 'occ-2'), true);

  // Auth tokens
  await store.createAuthToken({ id: 't1', userId: 'u1', purpose: 'password_reset', tokenHash: 'th1', expiresAt: later, nowIso: now });
  await store.createAuthToken({ id: 't2', userId: 'u1', purpose: 'password_reset', tokenHash: 'th2', expiresAt: past, nowIso: past });
  await store.invalidateUnusedAuthTokens('u1', 'password_reset', now);
  assert.ok((await store.findAuthTokenByHash('th1', 'password_reset')).used_at);
  await store.purgeExpiredAuthTokens(now);
  assert.equal(await store.findAuthTokenByHash('th2', 'password_reset'), null);

  // Cascade delete
  await store.deleteUser('u1');
  assert.equal(await store.findUserById('u1'), null);
  assert.equal(await store.getCalendarFeedByUserId('u1'), null);
  assert.equal((await store.listPushSubscriptionsByUserId('u1')).length, 0);
  assert.equal(await store.findAuthTokenByHash('th1', 'password_reset'), null);
}

test('migrations/0002_milestone2_travel.sql defines all 4 Milestone 2 tables with indexes and cascades', () => {
  const sql = readFileSync(new URL('../migrations/0002_milestone2_travel.sql', import.meta.url), 'utf8');
  for (const table of ['calendar_feeds', 'push_subscriptions', 'push_sent_log', 'auth_tokens']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
  }
  assert.match(sql, /ON DELETE CASCADE/);
});

test('D1 store and local-db store share full parity across Milestone 2 methods', async () => {
  await exerciseStore(createD1AccountStore(createM2MockD1()), 'D1');

  const dir = mkdtempSync(join(tmpdir(), 'swp-m2-db-'));
  try {
    const dbPath = join(dir, 'local.json');
    await exerciseStore(createLocalAccountStore(dbPath), 'local-db');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
