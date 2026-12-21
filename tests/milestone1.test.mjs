import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import worker, { MAX_PARSE_BODY_BYTES, applySecurityHeaders } from '../worker.mjs';
import { handleHttpRequest, isBlockedStaticPath } from '../server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readRoot = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function makeMockRes() {
  const headers = {};
  const chunks = [];
  return {
    statusCode: 200,
    setHeader(name, val) {
      headers[String(name).toLowerCase()] = val;
    },
    getHeader(name) {
      return headers[String(name).toLowerCase()];
    },
    end(chunk = '') {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    },
    getBody() {
      return Buffer.concat(chunks).toString('utf8');
    }
  };
}

test('worker.mjs enforces rate limits (429 + Retry-After) on /api/parse, /api/auth/login, and /api/auth/register', async () => {
  const seenKeys = [];
  const denyLimiter = {
    async limit({ key }) {
      seenKeys.push(key);
      return { success: false };
    }
  };
  const allowLimiter = {
    async limit({ key }) {
      seenKeys.push(key);
      return { success: true };
    }
  };

  const parseDenied = await worker.fetch(
    new Request('https://planner.example/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
      body: JSON.stringify({ prompt: 'Gym Mon 6pm' })
    }),
    { PARSE_RATE_LIMITER: denyLimiter }
  );
  assert.equal(parseDenied.status, 429);
  assert.equal(parseDenied.headers.get('Retry-After'), '60');
  assert.equal((await parseDenied.json()).code, 'rate_limited');
  assert.ok(seenKeys.includes('parse:203.0.113.10'));

  const loginDenied = await worker.fetch(
    new Request('https://planner.example/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://planner.example', 'CF-Connecting-IP': '203.0.113.11' },
      body: JSON.stringify({ email: 'a@b.com', password: 'password123' })
    }),
    { AUTH_RATE_LIMITER: denyLimiter }
  );
  assert.equal(loginDenied.status, 429);
  assert.equal(loginDenied.headers.get('Retry-After'), '60');
  assert.equal((await loginDenied.json()).code, 'rate_limited');

  const regDenied = await worker.fetch(
    new Request('https://planner.example/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://planner.example', 'CF-Connecting-IP': '203.0.113.12' },
      body: JSON.stringify({ email: 'a@b.com', password: 'password123' })
    }),
    { AUTH_RATE_LIMITER: denyLimiter }
  );
  assert.equal(regDenied.status, 429);
  assert.equal((await regDenied.json()).code, 'rate_limited');

  const parseAllowed = await worker.fetch(
    new Request('https://planner.example/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.13' },
      body: JSON.stringify({ prompt: 'Gym Mon 6pm for 1h', modelId: 'local/rules', currentDate: '2026-12-21' })
    }),
    { PARSE_RATE_LIMITER: allowLimiter }
  );
  assert.equal(parseAllowed.status, 200);
});

test('worker.mjs and server.mjs enforce MAX_PARSE_BODY_BYTES (413 payload_too_large)', async () => {
  const oversized = JSON.stringify({ prompt: 'x'.repeat(MAX_PARSE_BODY_BYTES + 1024) });

  const wHeaderRes = await worker.fetch(
    new Request('https://planner.example/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(MAX_PARSE_BODY_BYTES + 10) },
      body: '{}'
    }),
    {}
  );
  assert.equal(wHeaderRes.status, 413);
  assert.equal((await wHeaderRes.json()).code, 'payload_too_large');

  const wBodyRes = await worker.fetch(
    new Request('https://planner.example/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversized
    }),
    {}
  );
  assert.equal(wBodyRes.status, 413);
  assert.equal((await wBodyRes.json()).code, 'payload_too_large');

  const sReq = Object.assign(Readable.from([oversized]), {
    method: 'POST',
    url: '/api/parse',
    headers: { host: 'localhost:4173', 'content-type': 'application/json' }
  });
  const sRes = makeMockRes();
  await handleHttpRequest(sReq, sRes);
  assert.equal(sRes.statusCode, 413);
  assert.equal(JSON.parse(sRes.getBody()).code, 'payload_too_large');
});

test('worker.mjs applies security headers (HTTPS HSTS, CSP, nosniff, DENY) while preserving Set-Cookie', () => {
  const base = new Response('{"ok":true}', {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Set-Cookie': 'swp_session=abc; HttpOnly; SameSite=Lax; Secure'
    }
  });
  const securedHttps = applySecurityHeaders(base, new URL('https://planner.example/api/models'), { isApi: true });
  assert.equal(securedHttps.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(securedHttps.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(securedHttps.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.match(securedHttps.headers.get('Permissions-Policy') || '', /camera=\(\)/);
  assert.match(securedHttps.headers.get('Content-Security-Policy') || '', /default-src 'none'/);
  assert.match(securedHttps.headers.get('Strict-Transport-Security') || '', /max-age=31536000/);
  assert.match(securedHttps.headers.get('Set-Cookie') || '', /swp_session=abc/);

  const securedHttp = applySecurityHeaders(
    new Response('ok', { status: 200 }),
    new URL('http://localhost/api/models'),
    { isApi: true }
  );
  assert.equal(securedHttp.headers.get('Strict-Transport-Security'), null);
});

test('_headers and .assetsignore protect static assets and publish new Milestone 1 root files', () => {
  const headersFile = readRoot('_headers');
  assert.match(headersFile, /Strict-Transport-Security:/);
  assert.match(headersFile, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headersFile, /X-Frame-Options:\s*DENY/);
  assert.match(headersFile, /Referrer-Policy:\s*strict-origin-when-cross-origin/);
  assert.match(headersFile, /Permissions-Policy:/);
  const cspLine = headersFile.split(/\r?\n/).find((l) => l.trim().startsWith('Content-Security-Policy:')) || '';
  const scriptSrc = /script-src\s+([^;]+)/.exec(cspLine)?.[1] || '';
  assert.equal(scriptSrc.trim(), "'self'");

  const ignoreFile = readRoot('.assetsignore');
  for (const line of [
    '!/_headers',
    '!/privacy.html',
    '!/terms.html',
    '!/robots.txt',
    '!/apple-touch-icon.png',
    '!/worlds/world-m.css',
    '!/worlds/world-m.js',
    '!/worlds/world-p.css',
    '!/worlds/world-p.js'
  ]) {
    assert.ok(ignoreFile.includes(line), `.assetsignore must include ${line}`);
  }
});

test('server.mjs blocks /_headers and serves /privacy, /terms, /robots.txt, and /apple-touch-icon.png', async () => {
  assert.equal(isBlockedStaticPath('/_headers'), true);

  for (const [urlPath, expectedMime] of [
    ['/privacy', 'text/html'],
    ['/terms', 'text/html'],
    ['/robots.txt', 'text/plain'],
    ['/apple-touch-icon.png', 'image/png']
  ]) {
    const res = makeMockRes();
    await handleHttpRequest({ method: 'GET', url: urlPath, headers: { host: 'localhost:4173' } }, res);
    assert.equal(res.statusCode, 200, `${urlPath} should return 200`);
    assert.match(res.getHeader('content-type') || '', new RegExp(expectedMime));
    assert.equal(res.getHeader('x-content-type-options'), 'nosniff');
    assert.equal(res.getHeader('x-frame-options'), 'DENY');
  }
});

test('apple-touch-icon.png is a valid 180x180 opaque RGB PNG', () => {
  const buf = readFileSync(join(ROOT, 'apple-touch-icon.png'));
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR');
  assert.equal(buf.readUInt32BE(16), 180);
  assert.equal(buf.readUInt32BE(20), 180);
  assert.equal(buf[24], 8, 'bit depth must be 8');
  assert.equal(buf[25], 2, 'colorType must be 2 (opaque RGB, no alpha)');
});

test('index.html, privacy.html, terms.html, and sw.js meet CSP, SEO, iOS PWA, and legal requirements', () => {
  const indexHtml = readRoot('index.html');
  const privacyHtml = readRoot('privacy.html');
  const termsHtml = readRoot('terms.html');
  const swJs = readRoot('sw.js');

  // Zero inline <script> blocks or inline on*= event handlers
  const inlineScripts = [...indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => !/\bsrc=/.test(m[1]) && m[2].trim().length > 0);
  assert.equal(inlineScripts.length, 0, 'index.html must have zero inline <script> blocks');
  assert.doesNotMatch(indexHtml, /\bon(click|change|input|submit|keydown)=/i);
  assert.doesNotMatch(privacyHtml, /<script\b/i);
  assert.doesNotMatch(termsHtml, /<script\b/i);

  // Single base Inter Google Fonts stylesheet
  const fontLinks = indexHtml.match(/fonts\.googleapis\.com\/css2/g) || [];
  assert.equal(fontLinks.length, 1, 'index.html should eagerly load only the base Inter font sheet');

  // SEO, icons, legal links, and new UI hooks
  for (const needle of [
    'name="description"',
    'property="og:title"',
    'rel="canonical"',
    'rel="apple-touch-icon"',
    'href="apple-touch-icon.png"',
    'name="mobile-web-app-capable"',
    'id="guestSyncBanner"',
    'id="copyFreeTimesBtn"',
    'id="iosInstallHint"',
    'href="/privacy"',
    'href="/terms"'
  ]) {
    assert.ok(indexHtml.includes(needle), `index.html missing ${needle}`);
  }

  // No internal "Cloudflare D1" copy inside #authGate
  const authGateStart = indexHtml.indexOf('id="authGate"');
  const authGateEnd = indexHtml.indexOf('id="syncMigrationBackdrop"');
  assert.equal(indexHtml.slice(authGateStart, authGateEnd).includes('Cloudflare D1'), false);

  // sw.js notificationclick + apple-touch-icon precache
  assert.ok(swJs.includes("'./apple-touch-icon.png'"));
  assert.match(swJs, /addEventListener\(\s*['"]notificationclick['"]/);
});

test('app.js and styles.css wire Milestone 1 UX, task status split, SW notifications, and accessibility', () => {
  const appSrc = readRoot('app.js');
  const cssSrc = readRoot('styles.css');

  assert.match(appSrc, /serviceWorker\.register\(['"]sw\.js['"]\)/);
  assert.match(appSrc, /reg\.showNotification\(/);
  assert.match(appSrc, /new AbortController\(\)/);
  assert.match(appSrc, /function ensureThemeFontsLoaded\(/);
  assert.match(appSrc, /function handleStartupDeepLinks\(/);

  // autoPlaceSingleTask must mark task as scheduled, NOT done = true
  const autoPlaceMatch = /function autoPlaceSingleTask\(task\)\s*\{([\s\S]*?)\n\}/.exec(appSrc);
  assert.ok(autoPlaceMatch, 'autoPlaceSingleTask not found');
  assert.match(autoPlaceMatch[1], /task\.status\s*=\s*['"]scheduled['"]/);
  assert.match(autoPlaceMatch[1], /task\.done\s*=\s*false/);
  assert.doesNotMatch(autoPlaceMatch[1], /task\.done\s*=\s*true/);

  // Guest-first initAuth must never auto-open non-dismissible authGate
  const initAuthMatch = /async function initAuth\(\)\s*\{([\s\S]*?)\n\}/.exec(appSrc);
  assert.ok(initAuthMatch, 'initAuth not found');
  assert.doesNotMatch(initAuthMatch[1], /canDismiss:\s*false/);

  // Reduced motion check inside drag start
  assert.match(appSrc, /if\s*\(!isReducedMotionActive\(\)\)\s*\{\s*const springProf/);

  // styles.css focus-visible + print stylesheet
  assert.match(cssSrc, /\[role="button"\]:focus-visible/);
  assert.match(cssSrc, /@media print\s*\{/);
});
