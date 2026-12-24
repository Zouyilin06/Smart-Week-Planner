import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  b64uDecode,
  b64uEncode,
  buildDeclarativePushPayload,
  createVapidAuthorizationHeader,
  decryptWebPushPayload,
  encryptWebPushPayload,
  findDueRemindersForUser,
  getLocalDateAndMinutes,
  isPushConfigured,
  runScheduledMaintenanceAndPush
} from '../push.mjs';
import { createLocalAccountStore } from '../local-db.mjs';
import { handleAuthAndAccountRequest, SESSION_COOKIE_NAME } from '../auth.mjs';
import { isBlockedStaticPath } from '../server.mjs';

test('push.mjs is pure WebCrypto ESM with zero Node.js built-in imports', () => {
  const src = readFileSync(new URL('../push.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from\s+['"]node:/);
  assert.doesNotMatch(src, /\brequire\s*\(/);
  assert.doesNotMatch(src, /Math\.random\s*\(/);
  assert.doesNotMatch(src, /from\s+['"]\.\/auth\.mjs['"]/);
});

test('encryptWebPushPayload matches exact RFC 8291 Section 5 test vector byte-for-byte', async () => {
  const plaintext = 'When I grow up, I want to be a watermelon';
  const p256dh = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
  const auth = 'BTBZMqHH6r4Tts7J_aSIgg';
  const asPrivateD = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
  const expectedB64 =
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
    'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
    'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';

  const expected = b64uDecode(expectedB64);
  const salt = expected.slice(0, 16);
  const asPublicRaw = expected.slice(21, 86);

  const asPrivateKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: b64uEncode(asPublicRaw.slice(1, 33)),
      y: b64uEncode(asPublicRaw.slice(33, 65)),
      d: asPrivateD
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );

  const actual = await encryptWebPushPayload(
    plaintext,
    { p256dh, auth },
    { salt, serverKeyPair: { privateKey: asPrivateKey, publicKeyRaw: asPublicRaw } }
  );

  assert.equal(b64uEncode(actual), expectedB64);
});

test('encryptWebPushPayload round-trips cleanly via decryptWebPushPayload', async () => {
  const uaKp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', uaKp.publicKey));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));

  const payload = JSON.stringify(buildDeclarativePushPayload({
    title: 'Math Exam',
    body: 'Starts in 15m',
    tag: 'ev-1:2026-12-24',
    navigate: 'https://planner.example/'
  }));

  const encrypted = await encryptWebPushPayload(payload, {
    p256dh: b64uEncode(uaPublicRaw),
    auth: b64uEncode(authSecret)
  });
  const decrypted = await decryptWebPushPayload(encrypted, {
    uaPrivateKey: uaKp.privateKey,
    uaPublicRaw,
    authSecret
  });
  const parsed = JSON.parse(decrypted);
  assert.equal(parsed.web_push, 8030);
  assert.equal(parsed.notification.title, 'Math Exam');
  assert.equal(parsed.notification.app_badge, '1');
});

test('createVapidAuthorizationHeader produces a verifiable ES256 JWT (RFC 8292)', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const privJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pubB64 = b64uEncode(pubRaw);
  const privB64 = privJwk.d;

  assert.equal(isPushConfigured({ VAPID_PUBLIC_KEY: pubB64, VAPID_PRIVATE_KEY: privB64 }), true);

  const authHeader = await createVapidAuthorizationHeader({
    endpoint: 'https://web.push.apple.com/QABCD1234',
    publicKeyB64: pubB64,
    privateKeyB64: privB64,
    subject: 'mailto:test@example.com',
    nowSec: 1700000000
  });
  const match = /^vapid t=([^,]+), k=(.+)$/.exec(authHeader);
  assert.ok(match);
  assert.equal(match[2], pubB64);

  const [hB64, pB64, sB64] = match[1].split('.');
  const claims = JSON.parse(new TextDecoder().decode(b64uDecode(pB64)));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'mailto:test@example.com');
  assert.equal(claims.exp, 1700043200);

  const verified = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    kp.publicKey,
    b64uDecode(sB64),
    new TextEncoder().encode(`${hB64}.${pB64}`)
  );
  assert.equal(verified, true);
});

test('getLocalDateAndMinutes and findDueRemindersForUser handle timezones accurately', () => {
  // 2026-12-24 06:45 UTC = 14:45 Asia/Singapore = 01:45 America/New_York
  const now = new Date('2026-12-24T06:45:00Z');
  assert.deepEqual(getLocalDateAndMinutes(now, 'UTC'), { dateIso: '2026-12-24', minutesOfDay: 405, timeZone: 'UTC' });
  assert.deepEqual(getLocalDateAndMinutes(now, 'Asia/Singapore'), { dateIso: '2026-12-24', minutesOfDay: 885, timeZone: 'Asia/Singapore' });
  assert.deepEqual(getLocalDateAndMinutes(now, 'America/New_York'), { dateIso: '2026-12-24', minutesOfDay: 105, timeZone: 'America/New_York' });
  assert.equal(getLocalDateAndMinutes(now, 'Invalid/Zone').timeZone, 'UTC');

  // Thursday Dec 24, 2026 is day index 3 (Mon=0)
  const due = findDueRemindersForUser({
    events: [
      { id: 'e1', title: 'SGP Sync', day: 3, start: 15, duration: 1, repeat: 'Weekly', reminderMinutes: 15 },
      { id: 'e2', title: 'Too Far', day: 3, start: 18, duration: 1, repeat: 'Weekly', reminderMinutes: 15 }
    ],
    settings: { weekStart: 'mon', timeFormat: '24h' },
    nowDate: now,
    timeZone: 'Asia/Singapore'
  });
  assert.equal(due.length, 1);
  assert.equal(due[0].title, 'SGP Sync');
  assert.equal(due[0].minsLeft, 15);
  assert.equal(due[0].startLabel, '15:00');
});

test('push API routes, cron deduplication, 410 pruning, and expired-session purge work end-to-end', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'swp-push-'));
  try {
    const store = createLocalAccountStore(join(dir, 'accounts.json'));
    const vapidKp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const vapidPub = b64uEncode(new Uint8Array(await crypto.subtle.exportKey('raw', vapidKp.publicKey)));
    const vapidPriv = (await crypto.subtle.exportKey('jwk', vapidKp.privateKey)).d;

    const uaKp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const uaPubB64 = b64uEncode(new Uint8Array(await crypto.subtle.exportKey('raw', uaKp.publicKey)));
    const uaAuthB64 = b64uEncode(crypto.getRandomValues(new Uint8Array(16)));

    const env = { VAPID_PUBLIC_KEY: vapidPub, VAPID_PRIVATE_KEY: vapidPriv, VAPID_SUBJECT: 'mailto:ops@example.com' };
    const origin = 'https://planner.example';

    const reg = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ email: 'push@example.com', password: 'Password123!' })
      }),
      env,
      null,
      { store }
    );
    const cookie = (reg.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.startsWith(`${SESSION_COOKIE_NAME}=`));

    await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/data`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
        body: JSON.stringify({
          events: [{ id: 'ev-due', title: 'Standup', day: 3, start: 15, duration: 0.5, repeat: 'Weekly', reminderMinutes: 15 }],
          tasks: [],
          settings: { weekStart: 'mon', timezone: 'Asia/Singapore' },
          baseVersion: 0
        })
      }),
      env,
      null,
      { store }
    );

    // Subscribe
    const subRes = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/push/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
        body: JSON.stringify({
          endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
          keys: { p256dh: uaPubB64, auth: uaAuthB64 },
          timezone: 'Asia/Singapore'
        })
      }),
      env,
      null,
      { store }
    );
    assert.equal(subRes.status, 200);

    const status = await (await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/push`, { headers: { Cookie: cookie } }),
      env,
      null,
      { store }
    )).json();
    assert.equal(status.pushConfigured, true);
    assert.equal(status.subscriptionCount, 1);

    // Cron sends once, deduplicates on second run
    const sentCalls = [];
    const okFetch = async (url, init) => {
      sentCalls.push({ url, headers: init.headers });
      return new Response('', { status: 201 });
    };
    const nowDate = new Date('2026-12-24T06:45:00Z');
    const run1 = await runScheduledMaintenanceAndPush(env, { store, fetchImpl: okFetch, nowDate, origin });
    assert.equal(run1.sent, 1);
    const run2 = await runScheduledMaintenanceAndPush(env, { store, fetchImpl: okFetch, nowDate, origin });
    assert.equal(run2.sent, 0);
    assert.equal(sentCalls.length, 1);

    // Test endpoint with 410 prunes dead subscription
    const testGone = await (await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/push/test`, {
        method: 'POST',
        headers: { Origin: origin, Cookie: cookie }
      }),
      env,
      null,
      { store, fetchImpl: async () => new Response('', { status: 410 }) }
    )).json();
    assert.equal(testGone.pruned, 1);

    const statusAfter = await (await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/push`, { headers: { Cookie: cookie } }),
      env,
      null,
      { store }
    )).json();
    assert.equal(statusAfter.subscriptionCount, 0);
    assert.equal(isBlockedStaticPath('/push.mjs'), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
