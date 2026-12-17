import { executeParseRequest } from './ai-providers.mjs';
import { handleAuthAndAccountRequest, isAuthOrAccountPath } from './auth.mjs';
import { onRequestGet as onModelsGet } from './functions/api/models.js';
import { onRequestPost as onParsePost } from './functions/api/parse.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (isAuthOrAccountPath(url.pathname)) {
      return handleAuthAndAccountRequest(request, env || {}, ctx);
    }

    if (url.pathname === '/api/models') {
      if (request.method !== 'GET') {
        return Response.json({ error: 'Use GET.' }, {
          status: 405,
          headers: { Allow: 'GET' }
        });
      }
      return onModelsGet({ request, env });
    }

    if (url.pathname === '/api/parse') {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Use POST.' }, {
          status: 405,
          headers: { Allow: 'POST' }
        });
      }
      try {
        return await onParsePost({ request, env });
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
        return Response.json(fallback, { status: 200 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};
