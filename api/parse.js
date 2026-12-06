module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON body.' });
    }
  }

  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    return res.status(400).json({ error: 'A prompt is required.' });
  }

  const origin = req.headers?.host
    ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}`
    : 'http://localhost:4173';

  const { executeParseRequest } = await import('../ai-providers.mjs');
  try {
    const result = await executeParseRequest(body, process.env, origin);
    return res.status(200).json(result);
  } catch (err) {
    const fallback = await executeParseRequest({ ...body, modelId: 'local/rules' }, {}, origin);
    fallback.fallbackUsed = true;
    fallback.fallbackReason = 'provider_error';
    fallback.warning = err?.message || 'Unexpected error; fell back to local rules.';
    return res.status(200).json(fallback);
  }
};
