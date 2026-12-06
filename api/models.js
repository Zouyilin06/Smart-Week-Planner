module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Use GET.' });
  }

  const { getModelsCatalogResponse } = await import('../ai-providers.mjs');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(getModelsCatalogResponse(process.env));
};
