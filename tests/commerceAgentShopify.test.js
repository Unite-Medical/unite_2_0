import test from 'node:test';
import assert from 'node:assert/strict';
import { searchShopifyCatalog } from '../api/_lib/commerceAgentShopify.js';

test('Shopify UCP agent profile uses the configured live app origin', async () => {
  const originalFetch = globalThis.fetch;
  const originalEnvironment = process.env.UNITE_ENVIRONMENT;
  const originalOrigin = process.env.PUBLIC_APP_ORIGIN;
  let request;
  process.env.UNITE_ENVIRONMENT = 'production';
  process.env.PUBLIC_APP_ORIGIN = 'https://unitemedical.net';
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ result: { structuredContent: { products: [] } } }) };
  };
  try {
    await searchShopifyCatalog({ query: 'gloves' });
    const payload = JSON.parse(request.options.body);
    assert.equal(payload.params.arguments.meta['ucp-agent'].profile, 'https://unitemedical.net/.well-known/unite-agent.json');
    assert.equal(request.url, 'https://unite-medical.myshopify.com/api/ucp/mcp');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalEnvironment === undefined) delete process.env.UNITE_ENVIRONMENT;
    else process.env.UNITE_ENVIRONMENT = originalEnvironment;
    if (originalOrigin === undefined) delete process.env.PUBLIC_APP_ORIGIN;
    else process.env.PUBLIC_APP_ORIGIN = originalOrigin;
  }
});
