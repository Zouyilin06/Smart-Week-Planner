import { getModelsCatalogResponse } from '../../ai-providers.mjs';

export async function onRequestGet({ env }) {
  return Response.json(getModelsCatalogResponse(env || {}), {
    status: 200,
    headers: {
      'Cache-Control': 'no-store'
    }
  });
}
