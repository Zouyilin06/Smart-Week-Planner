import { onRequestPost } from './functions/api/parse.js';

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/api/parse') {
      return env.ASSETS.fetch(request);
    }

    if (request.method !== 'POST') {
      return Response.json({ error: 'Use POST.' }, {
        status: 405,
        headers: { Allow: 'POST' }
      });
    }

    try {
      return await onRequestPost({ request, env });
    } catch {
      return Response.json({ error: 'The OpenRouter parser is unavailable.' }, { status: 502 });
    }
  }
};
