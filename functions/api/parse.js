import { executeParseRequest } from '../../ai-providers.mjs';

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    return Response.json({ error: 'A prompt is required.' }, { status: 400 });
  }

  const origin = new URL(request.url).origin;
  const result = await executeParseRequest(body, env || {}, origin);
  return Response.json(result, { status: 200 });
}
