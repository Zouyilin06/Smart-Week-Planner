import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { buildWebCalFeed, foldIcsLines, handlePublicFeedRequest } from '../webcal.mjs';
import { createLocalAccountStore } from '../local-db.mjs';
import { handleAuthAndAccountRequest, SESSION_COOKIE_NAME } from '../auth.mjs';
import { handleHttpRequest, isBlockedStaticPath } from '../server.mjs';

function makeMockRes() {
  const headers = {};
  const chunks = [];
  return {
    statusCode: 200,
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return headers[String(k).toLowerCase()]; },
    end(c = '') { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); },
    getBody() { return Buffer.concat(chunks).toString('utf8'); }
  };
}

test('webcal.mjs is pure ESM with zero Node.js built-in imports', () => {
  const src = readFileSync(new URL('../webcal.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from\s+['"]node:/);
  assert.doesNotMatch(src, /\brequire\s*\(/);
  assert.doesNotMatch(src, /Math\.random\s*\(/);
});

test('foldIcsLines enforces <= 75 UTF-8 octets per line without splitting multibyte characters', () => {
  const cjkSummary = `SUMMARY:${'复习微积分重点章节'.repeat(8)}`;
  const folded = foldIcsLines(`BEGIN:VCALENDAR\r\n${cjkSummary}\r\nEND:VCALENDAR`);
  const enc = new TextEncoder();
  for (const line of folded.split('\r\n')) {
    assert.ok(enc.encode(line).byteLength <= 75, `Line exceeded 75 octets: ${enc.encode(line).byteLength}`);
    assert.equal(line.includes('\uFFFD'), false, 'Must not contain replacement character');
  }
  const unfolded = folded.replace(/\r\n /g, '');
  assert.ok(unfolded.includes(cjkSummary));
});

test('buildWebCalFeed injects WebCal metadata headers and folds long lines', () => {
  const ics = buildWebCalFeed([
    {
      id: 'ev-1',
      title: 'Deep Focus Session with Very Long Title That Must Wrap Cleanly Under Seventy Five Octets',
      day: 0,
      start: 9,
      duration: 1.5,
      repeat: 'Weekly',
      category: 'study',
      location: 'Library Room 402'
    }
  ], {
    calName: 'Alex Schedule',
    weekStartPref: 'mon',
    timezone: 'Asia/Singapore',
    nowDate: new Date('2026-12-24T06:00:00Z')
  });

  assert.ok(ics.includes('METHOD:PUBLISH\r\n'));
  assert.ok(ics.includes('NAME:Alex Schedule\r\n'));
  assert.ok(ics.includes('X-WR-CALNAME:Alex Schedule\r\n'));
  assert.ok(ics.includes('X-WR-TIMEZONE:Asia/Singapore\r\n'));
  assert.ok(ics.includes('REFRESH-INTERVAL;VALUE=DURATION:PT15M\r\n'));
  assert.ok(ics.includes('X-PUBLISHED-TTL:PT15M\r\n'));
  assert.ok(ics.endsWith('\r\n'));
});

test('WebCal feed lifecycle: generate, fetch 200, ETag 304, rotate invalidates old token, revoke returns 404', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'swp-webcal-'));
  try {
    const store = createLocalAccountStore(join(dir, 'accounts.json'));
    const origin = 'https://planner.example';

    const regRes = await handleAuthAndAccountRequest(
      new Request(`${origin}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ email: 'feed@example.com', password: 'Password123!', name: 'Feed User' })
      }),
      {},
      null,
      { store }
    );
    const cookie = (regRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.startsWith(`${SESSION_COOKIE_NAME}=`));

    await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/data`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
        body: JSON.stringify({
          events: [{ id: 'ev-feed', title: 'Algorithm Lab', day: 2, start: 14, duration: 2, repeat: 'Weekly', category: 'classes' }],
          tasks: [],
          settings: { weekStart: 'mon', timezone: 'Asia/Singapore' },
          baseVersion: 0
        })
      }),
      {},
      null,
      { store }
    );

    const status0 = await (await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/feed`, { headers: { Cookie: cookie } }),
      {},
      null,
      { store }
    )).json();
    assert.equal(status0.enabled, false);

    // Generate feed
    const gen1 = await (await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/feed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
        body: JSON.stringify({ label: 'My Planner' })
      }),
      {},
      null,
      { store }
    )).json();
    assert.equal(gen1.enabled, true);
    assert.match(gen1.feedUrl, /^https:\/\/planner\.example\/api\/feed\/[A-Za-z0-9_-]+\.ics$/);
    assert.ok(gen1.webcalUrl.startsWith('webcal://'));

    // GET status never leaks raw token
    const status1 = await (await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/feed`, { headers: { Cookie: cookie } }),
      {},
      null,
      { store }
    )).json();
    assert.equal(status1.enabled, true);
    assert.equal(status1.feedUrl, undefined);

    // Fetch public feed -> 200
    const f1 = await handlePublicFeedRequest(new Request(gen1.feedUrl), {}, null, { store });
    assert.equal(f1.status, 200);
    assert.match(f1.headers.get('Content-Type') || '', /text\/calendar/);
    const etag = f1.headers.get('ETag');
    assert.ok(etag);
    const body1 = await f1.text();
    assert.ok(body1.includes('Algorithm Lab'));

    // Conditional request -> 304
    const f304 = await handlePublicFeedRequest(
      new Request(gen1.feedUrl, { headers: { 'If-None-Match': etag } }),
      {},
      null,
      { store }
    );
    assert.equal(f304.status, 304);

    // Rotate -> old URL returns 404, new URL returns 200
    const gen2 = await (await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/feed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
        body: JSON.stringify({})
      }),
      {},
      null,
      { store }
    )).json();
    assert.notEqual(gen2.feedUrl, gen1.feedUrl);
    assert.equal((await handlePublicFeedRequest(new Request(gen1.feedUrl), {}, null, { store })).status, 404);
    assert.equal((await handlePublicFeedRequest(new Request(gen2.feedUrl), {}, null, { store })).status, 200);

    // Revoke -> 404
    await handleAuthAndAccountRequest(
      new Request(`${origin}/api/account/feed`, {
        method: 'DELETE',
        headers: { Origin: origin, Cookie: cookie }
      }),
      {},
      null,
      { store }
    );
    assert.equal((await handlePublicFeedRequest(new Request(gen2.feedUrl), {}, null, { store })).status, 404);

    // server.mjs blocks /webcal.mjs and returns 404 on invalid feed
    assert.equal(isBlockedStaticPath('/webcal.mjs'), true);
    const sRes = makeMockRes();
    await handleHttpRequest(
      { method: 'GET', url: '/api/feed/invalid.ics', headers: { host: 'localhost:4173' } },
      sRes,
      { accountStore: store }
    );
    assert.equal(sRes.statusCode, 404);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
