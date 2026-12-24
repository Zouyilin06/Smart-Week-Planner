import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeParseRequest, getModelsCatalogResponse } from './ai-providers.mjs';
import { createD1AccountStore, handleAuthAndAccountRequest, isAuthOrAccountPath } from './auth.mjs';
import { handlePublicFeedRequest, isWebCalFeedPath } from './webcal.mjs';
import { createLocalAccountStore } from './local-db.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
let defaultLocalAccountStore = null;

function getDefaultLocalAccountStore() {
  if (!defaultLocalAccountStore) {
    const customPath = process.env.LOCAL_ACCOUNTS_DB_PATH?.trim();
    defaultLocalAccountStore = createLocalAccountStore(customPath || join(root, '.local-accounts.json'));
  }
  return defaultLocalAccountStore;
}
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

const MAX_PARSE_BODY_BYTES = 128 * 1024;

function applyLocalSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
}

const BLOCKED_EXACT_FILES = new Set([
  'ai-providers.mjs',
  'auth.mjs',
  'local-db.mjs',
  'schedule-solver.mjs',
  'wrangler.toml',
  'package.json',
  'package-lock.json',
  'server.mjs',
  'worker.mjs',
  'webcal.mjs',
  'push.mjs',
  'email.mjs',
  '_headers'
]);

const BLOCKED_PREFIXES = ['functions/', 'api/', 'tests/', 'migrations/'];

export function loadEnvFile(envPath = join(root, '.env')) {
  let raw;
  try {
    raw = readFileSync(envPath, 'utf8');
  } catch {
    return;
  }

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).replace(/^export\s+/, '').trim();
    if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) continue;
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

export function isBlockedStaticPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname || '/');
  } catch {
    return true;
  }

  const normalizedPosix = decoded.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalizedPosix) return false;

  const segments = normalizedPosix.split('/').filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.') || seg === 'node_modules')) {
    return true;
  }

  const lower = normalizedPosix.toLowerCase();
  if (BLOCKED_EXACT_FILES.has(lower)) return true;
  if (BLOCKED_PREFIXES.some((prefix) => lower.startsWith(prefix))) return true;
  return false;
}

export async function handleHttpRequest(req, res, options = {}) {
  applyLocalSecurityHeaders(res);
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;

  if (isWebCalFeedPath(pathname)) {
    const env = options.env || process.env;
    const store = options.accountStore !== undefined
      ? options.accountStore
      : (createD1AccountStore(env?.DB) || getDefaultLocalAccountStore());
    const webRequest = new Request(url.toString(), {
      method: (req.method || 'GET').toUpperCase(),
      headers: req.headers['if-none-match'] ? { 'if-none-match': String(req.headers['if-none-match']) } : {}
    });
    const webResponse = await handlePublicFeedRequest(webRequest, env, null, { store });
    res.statusCode = webResponse.status;
    webResponse.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    res.end(Buffer.from(await webResponse.arrayBuffer()));
    return;
  }

  if (isAuthOrAccountPath(pathname)) {
    const method = (req.method || 'GET').toUpperCase();
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else if (v !== undefined && v !== null) {
        headers.set(k, String(v));
      }
    }

    let bodyText;
    if (!['GET', 'HEAD'].includes(method) && req && typeof req[Symbol.asyncIterator] === 'function') {
      const chunks = [];
      let total = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        total += buf.byteLength;
        if (total > 1600000) {
          res.statusCode = 413;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'Request body too large.' }));
          return;
        }
        chunks.push(buf);
      }
      bodyText = Buffer.concat(chunks);
    }

    const webRequest = new Request(url.toString(), {
      method,
      headers,
      ...(bodyText !== undefined ? { body: bodyText } : {})
    });

    const env = options.env || process.env;
    const store = options.accountStore !== undefined
      ? options.accountStore
      : (createD1AccountStore(env?.DB) || getDefaultLocalAccountStore());

    const webResponse = await handleAuthAndAccountRequest(webRequest, env, null, {
      store,
      fetchImpl: options.fetchImpl
    });

    res.statusCode = webResponse.status;
    const setCookies = typeof webResponse.headers.getSetCookie === 'function'
      ? webResponse.headers.getSetCookie()
      : [];
    webResponse.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return;
      res.setHeader(key, value);
    });
    if (setCookies.length) {
      res.setHeader('Set-Cookie', setCookies.length === 1 ? setCookies[0] : setCookies);
    }
    const respBuf = Buffer.from(await webResponse.arrayBuffer());
    res.end(respBuf.toString('utf8'));
    return;
  }

  res.setHeader('Access-Control-Allow-Origin', '*');

  if (pathname === '/api/models') {
    if (req.method !== 'GET') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Use GET.' }));
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(getModelsCatalogResponse(process.env)));
    return;
  }

  if (pathname === '/api/parse') {
    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.setHeader('Allow', 'POST');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Use POST.' }));
      return;
    }

    const declaredLen = Number(req.headers?.['content-length']);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_PARSE_BODY_BYTES) {
      res.statusCode = 413;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Request payload is too large.', code: 'payload_too_large' }));
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of req) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      totalBytes += buf.byteLength;
      if (totalBytes > MAX_PARSE_BODY_BYTES) {
        res.statusCode = 413;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({ error: 'Request payload is too large.', code: 'payload_too_large' }));
        return;
      }
      chunks.push(buf);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Invalid JSON body.' }));
      return;
    }

    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'A prompt is required.' }));
      return;
    }

    try {
      const origin = url.origin;
      const result = await executeParseRequest(body, process.env, origin);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch (error) {
      const fallback = await executeParseRequest({ ...body, modelId: 'local/rules' }, {}, url.origin).catch(() => ({
        intent: 'create',
        actions: [],
        source: 'local-rules',
        modelId: 'local/rules',
        provider: 'local',
        latencyMs: 0,
        fallbackUsed: true,
        fallbackReason: 'provider_error',
        warning: error?.message || 'Fallback to local rules.'
      }));
      fallback.fallbackUsed = true;
      fallback.fallbackReason = 'provider_error';
      fallback.warning = error?.message || 'Unexpected error; fell back to local rules.';
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(fallback));
    }
    return;
  }

  const cleanRoutes = {
    '/': '/index.html',
    '/privacy': '/privacy.html',
    '/terms': '/terms.html'
  };
  const requested = cleanRoutes[pathname] || pathname;
  if (isBlockedStaticPath(requested)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  let decodedRequested;
  try {
    decodedRequested = decodeURIComponent(requested);
  } catch {
    res.statusCode = 400;
    res.end('Bad request');
    return;
  }

  const file = normalize(join(root, decodedRequested));
  if (!file.startsWith(root)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  try {
    res.statusCode = 200;
    res.setHeader('Content-Type', mime[extname(file).toLowerCase()] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch {
    res.statusCode = 404;
    res.end('Not found');
  }
}

loadEnvFile();

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const port = process.env.PORT || 4173;
  createServer(handleHttpRequest).listen(port, () => {
    console.log(`Smart Week Planner running on http://localhost:${port}`);
  });
}
