/**
 * Declarative Web Push (web_push: 8030), VAPID ES256 (RFC 8292),
 * RFC 8291 / RFC 8188 aes128gcm encryption, and scheduled reminder dispatcher.
 * Pure WebCrypto ESM leaf module — zero Node.js built-in imports, zero auth.mjs import.
 */

import { expandEventsForWeek, parseIsoDate } from './calendar-engine.mjs';

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();
const RECORD_SIZE = 4096;
const PUSH_LOG_RETENTION_MS = 48 * 60 * 60 * 1000;
const INFO_KEY_PREFIX = utf8Encoder.encode('WebPush: info\0');
const INFO_CEK = utf8Encoder.encode('Content-Encoding: aes128gcm\0');
const INFO_NONCE = utf8Encoder.encode('Content-Encoding: nonce\0');

function isConfiguredSecret(value) {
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

export function b64uEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function b64uDecode(str) {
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

function concatBytes(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a instanceof Uint8Array ? a : new Uint8Array(a), offset);
    offset += a.byteLength;
  }
  return out;
}

async function hkdfExpandBytes(salt, ikm, info, lengthBytes) {
  const keyMaterial = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    keyMaterial,
    lengthBytes * 8
  );
  return new Uint8Array(bits);
}

export function isPushConfigured(env = {}) {
  const pub = b64uDecode(env?.VAPID_PUBLIC_KEY);
  const priv = b64uDecode(env?.VAPID_PRIVATE_KEY);
  return (
    isConfiguredSecret(env?.VAPID_PUBLIC_KEY) &&
    isConfiguredSecret(env?.VAPID_PRIVATE_KEY) &&
    Boolean(pub && pub.byteLength === 65 && pub[0] === 0x04) &&
    Boolean(priv && priv.byteLength === 32)
  );
}

export function getVapidSubject(env = {}, origin = 'https://smart-week-planner.wilsondharmazou.workers.dev') {
  if (isConfiguredSecret(env?.VAPID_SUBJECT)) {
    const s = env.VAPID_SUBJECT.trim();
    if (/^(mailto:|https:\/\/)/i.test(s)) return s;
  }
  try {
    const u = new URL(origin);
    return `https://${u.host}`;
  } catch {
    return 'mailto:admin@example.com';
  }
}

/**
 * Generates an RFC 8292 VAPID Authorization header (`vapid t=<jwt>, k=<publicKeyB64>`).
 */
export async function createVapidAuthorizationHeader({
  endpoint,
  publicKeyB64,
  privateKeyB64,
  subject = 'mailto:admin@example.com',
  nowSec = Math.floor(Date.now() / 1000),
  ttlSec = 12 * 60 * 60
}) {
  const pubBytes = b64uDecode(publicKeyB64);
  const privBytes = b64uDecode(privateKeyB64);
  if (!pubBytes || pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('VAPID public key must be a 65-byte uncompressed P-256 point.');
  }
  if (!privBytes || privBytes.byteLength !== 32) {
    throw new Error('VAPID private key must be a 32-byte raw P-256 scalar.');
  }

  const audience = new URL(endpoint).origin;
  const headerB64 = b64uEncode(utf8Encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.min(nowSec + 24 * 60 * 60, nowSec + Math.max(60, Number(ttlSec) || 43200));
  const payloadB64 = b64uEncode(utf8Encoder.encode(JSON.stringify({ aud: audience, exp, sub: subject })));
  const unsigned = `${headerB64}.${payloadB64}`;

  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64uEncode(pubBytes.slice(1, 33)),
    y: b64uEncode(pubBytes.slice(33, 65)),
    d: b64uEncode(privBytes)
  };
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    utf8Encoder.encode(unsigned)
  );
  const jwt = `${unsigned}.${b64uEncode(new Uint8Array(sig))}`;
  return `vapid t=${jwt}, k=${publicKeyB64}`;
}

/**
 * Encrypts a Web Push payload using RFC 8291 + RFC 8188 (`aes128gcm`).
 */
export async function encryptWebPushPayload(payloadInput, { p256dh, auth }, options = {}) {
  const uaPublicRaw = b64uDecode(p256dh);
  const authSecret = b64uDecode(auth);
  if (!uaPublicRaw || uaPublicRaw.byteLength !== 65 || uaPublicRaw[0] !== 0x04) {
    throw new Error('Invalid subscription p256dh public key.');
  }
  if (!authSecret || authSecret.byteLength !== 16) {
    throw new Error('Invalid subscription auth secret.');
  }

  const payloadBytes = typeof payloadInput === 'string'
    ? utf8Encoder.encode(payloadInput)
    : (payloadInput instanceof Uint8Array ? payloadInput : new Uint8Array(payloadInput));

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicRaw,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  let asPrivateKey;
  let asPublicRaw;
  if (options.serverKeyPair?.privateKey && options.serverKeyPair?.publicKeyRaw) {
    asPrivateKey = options.serverKeyPair.privateKey;
    asPublicRaw = options.serverKeyPair.publicKeyRaw instanceof Uint8Array
      ? options.serverKeyPair.publicKeyRaw
      : new Uint8Array(options.serverKeyPair.publicKeyRaw);
  } else {
    const generated = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );
    asPrivateKey = generated.privateKey;
    asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', generated.publicKey));
  }

  const salt = options.salt
    ? (options.salt instanceof Uint8Array ? options.salt : new Uint8Array(options.salt))
    : crypto.getRandomValues(new Uint8Array(16));

  const ecdhBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaPublicKey },
    asPrivateKey,
    256
  );
  const ecdhSecret = new Uint8Array(ecdhBits);

  const keyInfo = concatBytes(INFO_KEY_PREFIX, uaPublicRaw, asPublicRaw);
  const ikm = await hkdfExpandBytes(authSecret, ecdhSecret, keyInfo, 32);
  const cekBytes = await hkdfExpandBytes(salt, ikm, INFO_CEK, 16);
  const nonceBytes = await hkdfExpandBytes(salt, ikm, INFO_NONCE, 12);

  const aesKey = await crypto.subtle.importKey('raw', cekBytes, { name: 'AES-GCM' }, false, ['encrypt']);
  const paddedPlaintext = concatBytes(payloadBytes, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonceBytes }, aesKey, paddedPlaintext)
  );

  const header = new Uint8Array(21 + asPublicRaw.byteLength);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE, false);
  header[20] = asPublicRaw.byteLength;
  header.set(asPublicRaw, 21);

  return concatBytes(header, ciphertext);
}

/**
 * Decrypts an RFC 8291 `aes128gcm` Web Push payload (used in unit verification).
 */
export async function decryptWebPushPayload(encryptedBody, { uaPrivateKey, uaPublicRaw, authSecret }) {
  const buf = encryptedBody instanceof Uint8Array ? encryptedBody : new Uint8Array(encryptedBody);
  const salt = buf.slice(0, 16);
  const idLen = buf[20];
  const asPublicRaw = buf.slice(21, 21 + idLen);
  const ciphertext = buf.slice(21 + idLen);

  const asPublicKey = await crypto.subtle.importKey(
    'raw',
    asPublicRaw,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublicKey }, uaPrivateKey, 256)
  );
  const keyInfo = concatBytes(INFO_KEY_PREFIX, uaPublicRaw, asPublicRaw);
  const ikm = await hkdfExpandBytes(authSecret, ecdhSecret, keyInfo, 32);
  const cekBytes = await hkdfExpandBytes(salt, ikm, INFO_CEK, 16);
  const nonceBytes = await hkdfExpandBytes(salt, ikm, INFO_NONCE, 12);

  const aesKey = await crypto.subtle.importKey('raw', cekBytes, { name: 'AES-GCM' }, false, ['decrypt']);
  const padded = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonceBytes }, aesKey, ciphertext)
  );

  let end = padded.byteLength - 1;
  while (end >= 0 && padded[end] === 0x00) end--;
  if (end < 0 || padded[end] !== 0x02) {
    throw new Error('Invalid RFC 8188 padding delimiter.');
  }
  return utf8Decoder.decode(padded.slice(0, end));
}

export function buildDeclarativePushPayload({
  title,
  body,
  tag = 'smart-week-planner',
  navigate = 'https://smart-week-planner.wilsondharmazou.workers.dev/',
  appBadge = '1'
}) {
  return {
    web_push: 8030,
    notification: {
      title: String(title || 'Smart Week Planner').slice(0, 120),
      body: String(body || '').slice(0, 240),
      lang: 'en',
      dir: 'ltr',
      navigate: String(navigate || 'https://smart-week-planner.wilsondharmazou.workers.dev/'),
      tag: String(tag || 'smart-week-planner').slice(0, 120),
      silent: false,
      app_badge: String(appBadge)
    }
  };
}

export function sanitizeTimeZone(tz) {
  const candidate = String(tz || 'UTC').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return 'UTC';
  }
}

export function getLocalDateAndMinutes(nowDate = new Date(), timeZone = 'UTC') {
  const safeTz = sanitizeTimeZone(timeZone);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(nowDate).map((p) => [p.type, p.value])
  );
  const rawHour = Number(parts.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.minute);
  return {
    dateIso: `${parts.year}-${parts.month}-${parts.day}`,
    minutesOfDay: hour * 60 + minute,
    timeZone: safeTz
  };
}

function formatClockSimple(floatHour, timeFormat = '12h') {
  const totalMins = Math.round(floatHour * 60);
  const hr24 = Math.floor(totalMins / 60) % 24;
  const min = totalMins % 60;
  if (timeFormat === '24h') {
    return `${String(hr24).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  const suffix = hr24 >= 12 ? 'PM' : 'AM';
  const hr12 = hr24 % 12 === 0 ? 12 : hr24 % 12;
  return `${hr12}:${String(min).padStart(2, '0')} ${suffix}`;
}

export function findDueRemindersForUser({ events = [], settings = {}, nowDate = new Date(), timeZone = 'UTC' }) {
  const safeEvents = Array.isArray(events) ? events : [];
  if (!safeEvents.length) return [];

  const { dateIso: todayIso, minutesOfDay: nowMins } = getLocalDateAndMinutes(nowDate, timeZone);
  const anchorDate = parseIsoDate(todayIso) || nowDate;
  const weekStartPref = settings?.weekStart === 'sun' ? 'sun' : 'mon';
  const timeFormat = settings?.timeFormat === '24h' ? '24h' : '12h';
  const occs = expandEventsForWeek(safeEvents, anchorDate, weekStartPref);

  const due = [];
  for (const occ of occs) {
    if (occ.dateIso !== todayIso) continue;
    if (occ.reminderMinutes === null || occ.reminderMinutes === undefined) continue;
    const remMins = Number(occ.reminderMinutes);
    if (!Number.isFinite(remMins) || remMins < 0) continue;
    const startMins = Math.round(Number(occ.start) * 60);
    const minsLeft = startMins - nowMins;
    if (minsLeft >= 0 && minsLeft <= remMins) {
      due.push({
        occurrenceKey: occ.occurrenceKey || `${occ.id}:${occ.dateIso}`,
        title: occ.title || 'Upcoming event',
        minsLeft,
        startLabel: formatClockSimple(occ.start, timeFormat),
        endLabel: formatClockSimple(occ.start + occ.duration, timeFormat),
        dateIso: occ.dateIso
      });
    }
  }
  return due;
}

export async function sendWebPushNotification({
  subscription,
  payloadObj,
  env = {},
  fetchImpl = globalThis.fetch,
  origin = 'https://smart-week-planner.wilsondharmazou.workers.dev',
  ttl = 300
}) {
  if (!isPushConfigured(env)) {
    return { ok: false, skipped: true, reason: 'push_unconfigured' };
  }
  const encrypted = await encryptWebPushPayload(JSON.stringify(payloadObj), {
    p256dh: subscription.p256dh,
    auth: subscription.auth_key || subscription.auth
  });
  const authHeader = await createVapidAuthorizationHeader({
    endpoint: subscription.endpoint,
    publicKeyB64: env.VAPID_PUBLIC_KEY.trim(),
    privateKeyB64: env.VAPID_PRIVATE_KEY.trim(),
    subject: getVapidSubject(env, origin)
  });

  const resp = await fetchImpl(subscription.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: String(Math.max(0, Number(ttl) || 300)),
      Urgency: 'high',
      Authorization: authHeader
    },
    body: encrypted
  });

  const gone = resp.status === 404 || resp.status === 410;
  return {
    ok: resp.ok,
    status: resp.status,
    gone
  };
}

export async function runScheduledMaintenanceAndPush(
  env = {},
  {
    store = null,
    fetchImpl = globalThis.fetch,
    nowDate = new Date(),
    origin = 'https://smart-week-planner.wilsondharmazou.workers.dev',
    limit = 25
  } = {}
) {
  const result = {
    maintenanceOk: false,
    pushConfigured: isPushConfigured(env),
    checkedSubscriptions: 0,
    sent: 0,
    failed: 0,
    pruned: 0
  };

  if (!store) return result;

  const nowIso = nowDate.toISOString();
  const pushCutoffIso = new Date(nowDate.getTime() - PUSH_LOG_RETENTION_MS).toISOString();

  await Promise.allSettled([
    store.purgeExpiredSessions?.(nowIso),
    store.purgeExpiredAuthTokens?.(nowIso),
    store.purgeOldPushSentLog?.(pushCutoffIso)
  ]);
  result.maintenanceOk = true;

  if (!result.pushConfigured || typeof store.listActivePushSubscriptionsWithData !== 'function') {
    return result;
  }

  const subs = await store.listActivePushSubscriptionsWithData(limit);
  result.checkedSubscriptions = subs.length;

  for (const sub of subs) {
    const due = findDueRemindersForUser({
      events: sub.events,
      settings: sub.settings,
      nowDate,
      timeZone: sub.timezone || sub.settings?.timezone || 'UTC'
    });
    if (!due.length) continue;

    for (const item of due) {
      const alreadySent = await store.hasPushBeenSent(sub.id, item.occurrenceKey);
      if (alreadySent) continue;

      const body = item.minsLeft === 0
        ? `Starting now (${item.startLabel} – ${item.endLabel})`
        : `Starts in ${item.minsLeft}m (${item.startLabel} – ${item.endLabel})`;
      const payloadObj = buildDeclarativePushPayload({
        title: item.title,
        body,
        tag: item.occurrenceKey,
        navigate: `${origin.replace(/\/$/, '')}/`,
        appBadge: '1'
      });

      try {
        const res = await sendWebPushNotification({
          subscription: sub,
          payloadObj,
          env,
          fetchImpl,
          origin
        });
        if (res.ok) {
          await store.recordPushSent(sub.id, item.occurrenceKey, nowIso);
          result.sent++;
        } else if (res.gone) {
          await store.deletePushSubscriptionById(sub.id);
          result.pruned++;
          break; // endpoint is gone; skip remaining reminders for this sub
        } else {
          result.failed++;
        }
      } catch {
        result.failed++;
      }
    }
  }

  return result;
}
