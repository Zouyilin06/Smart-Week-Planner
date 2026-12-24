/**
 * Outbound tokenized WebCal / RFC 5545 `.ics` subscription feed generator and handler.
 * Pure WebCrypto ESM — zero Node.js built-in imports.
 */

import { getDateForDayInWeek, getStartOfWeek } from './calendar-engine.mjs';
import { serializeIcsEvents } from './ics-codec.mjs';
import { createD1AccountStore, sha256Base64Url } from './auth.mjs';

const utf8Encoder = new TextEncoder();
const FEED_PATH_RE = /^\/api\/feed\/([A-Za-z0-9_-]{24,128})\.ics$/;

function escapeHeaderValue(val) {
  return String(val || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .trim();
}

function sanitizeTimezone(tz) {
  const clean = String(tz || '').trim();
  if (!clean || clean.length > 64) return '';
  if (!/^[A-Za-z0-9_+\-/]+$/.test(clean)) return '';
  return clean;
}

/**
 * RFC 5545 Section 3.1 line folding: max 75 UTF-8 octets per content line,
 * continuing with CRLF + single space without splitting multibyte code points.
 */
export function foldIcsLines(icsText) {
  const normalized = String(icsText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const out = [];

  for (const line of rawLines) {
    if (utf8Encoder.encode(line).byteLength <= 75) {
      out.push(line);
      continue;
    }

    let current = '';
    let currentBytes = 0;
    let limit = 75;

    for (const ch of line) {
      const chBytes = utf8Encoder.encode(ch).byteLength;
      if (currentBytes + chBytes > limit && current.length > 0) {
        out.push(current);
        current = ` ${ch}`;
        currentBytes = 1 + chBytes;
        limit = 75;
      } else {
        current += ch;
        currentBytes += chBytes;
      }
    }
    if (current.length > 0) out.push(current);
  }

  return `${out.join('\r\n')}\r\n`;
}

/**
 * Wraps the frozen `serializeIcsEvents` output with WebCal subscription headers
 * and RFC 5545 75-octet UTF-8 line folding.
 */
export function buildWebCalFeed(events = [], options = {}) {
  const calName = escapeHeaderValue(options.calName || 'Smart Week Planner') || 'Smart Week Planner';
  const weekStartPref = options.weekStartPref === 'sun' ? 'sun' : 'mon';
  const tz = sanitizeTimezone(options.timezone);
  const refWeekStart = getStartOfWeek(options.nowDate || new Date(), weekStartPref);
  const safeEvents = Array.isArray(events) ? events.filter((ev) => ev && typeof ev === 'object') : [];

  const baseIcs = serializeIcsEvents(safeEvents, (dayIdx) =>
    getDateForDayInWeek(refWeekStart, Number(dayIdx) || 0, weekStartPref)
  );

  const extraHeaders = [
    'METHOD:PUBLISH',
    `NAME:${calName}`,
    `X-WR-CALNAME:${calName}`,
    ...(tz ? [`X-WR-TIMEZONE:${tz}`] : []),
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
    'X-PUBLISHED-TTL:PT15M'
  ];

  const withHeaders = baseIcs.replace(
    'CALSCALE:GREGORIAN',
    `CALSCALE:GREGORIAN\r\n${extraHeaders.join('\r\n')}`
  );

  return foldIcsLines(withHeaders);
}

export function isWebCalFeedPath(pathname) {
  return typeof pathname === 'string' && pathname.startsWith('/api/feed/');
}

export async function handlePublicFeedRequest(request, env = {}, ctx = null, options = {}) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  const match = FEED_PATH_RE.exec(url.pathname);
  if (!match) {
    return new Response('Calendar feed not found.', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  const store = options.store || createD1AccountStore(env?.DB);
  if (!store || typeof store.findCalendarFeedByTokenHash !== 'function') {
    return new Response('Calendar feed unavailable.', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  const rawToken = match[1];
  const tokenHash = await sha256Base64Url(rawToken);
  const feed = await store.findCalendarFeedByTokenHash(tokenHash);
  if (!feed) {
    return new Response('Calendar feed not found.', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  const data = await store.getUserData(feed.user_id);
  const settings = data?.settings && typeof data.settings === 'object' ? data.settings : {};
  const icsBody = buildWebCalFeed(Array.isArray(data?.events) ? data.events : [], {
    calName: feed.label || 'Smart Week Planner',
    weekStartPref: settings.weekStart || 'mon',
    timezone: settings.timezone || ''
  });

  const etagHash = await sha256Base64Url(icsBody);
  const etag = `"${etagHash.slice(0, 27)}"`;

  const nowIso = new Date().toISOString();
  const touchPromise = store.touchCalendarFeedAccess(feed.id, nowIso).catch(() => {});
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(touchPromise);
  } else {
    await touchPromise;
  }

  const commonHeaders = {
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': 'inline; filename="smart-week-planner.ics"',
    'Cache-Control': 'private, max-age=300',
    ETag: etag
  };

  const ifNoneMatch = request.headers.get('if-none-match');
  if (ifNoneMatch && (ifNoneMatch.trim() === etag || ifNoneMatch.includes(etag))) {
    return new Response(null, { status: 304, headers: commonHeaders });
  }

  return new Response(method === 'HEAD' ? null : icsBody, {
    status: 200,
    headers: commonHeaders
  });
}
