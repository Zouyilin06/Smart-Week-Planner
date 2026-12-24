import { executeParseRequest } from './ai-providers.mjs';
import { createD1AccountStore, getPublicOrigin, handleAuthAndAccountRequest, isAuthOrAccountPath } from './auth.mjs';
import { runScheduledMaintenanceAndPush } from './push.mjs';
import { handlePublicFeedRequest, isWebCalFeedPath } from './webcal.mjs';
import { onRequestGet as onModelsGet } from './functions/api/models.js';
import { onRequestPost as onParsePost } from './functions/api/parse.js';

export const MAX_PARSE_BODY_BYTES = 128 * 1024;
const textEncoder = new TextEncoder();

export function applySecurityHeaders(response, url, { isApi = true } = {}) {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (url?.protocol === 'https:') {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (isApi && !headers.has('Content-Security-Policy')) {
    headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function getClientIp(request) {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded) return forwarded.split(',')[0].trim() || 'unknown';
  return 'unknown';
}

async function checkRateLimit(limiter, key) {
  if (!limiter || typeof limiter.limit !== 'function') return true;
  try {
    const result = await limiter.limit({ key });
    return Boolean(result?.success);
  } catch {
    return true;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith('/api/');
    const finish = (response) => applySecurityHeaders(response, url, { isApi });

    if (isWebCalFeedPath(url.pathname)) {
      return finish(await handlePublicFeedRequest(request, env || {}, ctx));
    }

    if (isAuthOrAccountPath(url.pathname)) {
      const rateLimitedAuthPaths = new Set([
        '/api/auth/login',
        '/api/auth/register',
        '/api/auth/forgot-password',
        '/api/auth/reset-password',
        '/api/account/resend-verification'
      ]);
      if (request.method === 'POST' && rateLimitedAuthPaths.has(url.pathname)) {
        const ip = getClientIp(request);
        const allowed = await checkRateLimit(env?.AUTH_RATE_LIMITER, `auth:${url.pathname}:${ip}`);
        if (!allowed) {
          return finish(Response.json({
            error: 'Too many authentication attempts. Please wait a minute and try again.',
            code: 'rate_limited',
            retryAfterSeconds: 60
          }, {
            status: 429,
            headers: {
              'Retry-After': '60',
              'Cache-Control': 'no-store'
            }
          }));
        }
      }
      return finish(await handleAuthAndAccountRequest(request, env || {}, ctx));
    }

    if (url.pathname === '/api/models') {
      if (request.method !== 'GET') {
        return finish(Response.json({ error: 'Use GET.' }, {
          status: 405,
          headers: { Allow: 'GET' }
        }));
      }
      return finish(await onModelsGet({ request, env }));
    }

    if (url.pathname === '/api/parse') {
      if (request.method !== 'POST') {
        return finish(Response.json({ error: 'Use POST.' }, {
          status: 405,
          headers: { Allow: 'POST' }
        }));
      }

      const ip = getClientIp(request);
      const allowed = await checkRateLimit(env?.PARSE_RATE_LIMITER, `parse:${ip}`);
      if (!allowed) {
        return finish(Response.json({
          error: 'Too many AI requests. Please wait a minute and try again.',
          code: 'rate_limited',
          retryAfterSeconds: 60
        }, {
          status: 429,
          headers: {
            'Retry-After': '60',
            'Cache-Control': 'no-store'
          }
        }));
      }

      const declaredLength = Number(request.headers.get('Content-Length'));
      if (Number.isFinite(declaredLength) && declaredLength > MAX_PARSE_BODY_BYTES) {
        return finish(Response.json({
          error: 'Request payload is too large.',
          code: 'payload_too_large'
        }, {
          status: 413,
          headers: { 'Cache-Control': 'no-store' }
        }));
      }

      try {
        const rawBody = await request.text();
        if (textEncoder.encode(rawBody).byteLength > MAX_PARSE_BODY_BYTES) {
          return finish(Response.json({
            error: 'Request payload is too large.',
            code: 'payload_too_large'
          }, {
            status: 413,
            headers: { 'Cache-Control': 'no-store' }
          }));
        }

        const boundedReq = new Request(request.url, {
          method: 'POST',
          headers: request.headers,
          body: rawBody
        });
        return finish(await onParsePost({ request: boundedReq, env }));
      } catch (err) {
        const fallback = await executeParseRequest({ prompt: '', modelId: 'local/rules' }, {}, url.origin).catch(() => ({
          intent: 'create',
          actions: [],
          source: 'local-rules',
          modelId: 'local/rules',
          provider: 'local',
          latencyMs: 0,
          fallbackUsed: true,
          fallbackReason: 'provider_error',
          warning: err?.message || 'Fallback to local rules due to unexpected worker error.'
        }));
        fallback.fallbackUsed = true;
        fallback.fallbackReason = 'provider_error';
        fallback.warning = err?.message || 'Fallback to local rules due to unexpected worker error.';
        return finish(Response.json(fallback, { status: 200 }));
      }
    }

    return finish(await env.ASSETS.fetch(request));
  },

  async scheduled(_event, env, ctx) {
    const store = createD1AccountStore(env?.DB);
    const fakeReq = new Request('https://smart-week-planner.wilsondharmazou.workers.dev/');
    const origin = getPublicOrigin(fakeReq, env || {});
    ctx.waitUntil(runScheduledMaintenanceAndPush(env || {}, { store, origin }));
  }
};
