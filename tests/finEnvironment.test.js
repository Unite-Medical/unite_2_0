import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import customerToken from '../api/fin/customer-token.js';
import orders from '../api/fin/orders.js';
import catalog from '../api/fin/catalog.js';

const environmentKeys = [
  'UNITE_ENVIRONMENT',
  'UNITE_FIN_CUSTOMER_ENABLED',
  'PUBLIC_APP_ORIGIN',
  'SESSION_SECRET',
  'DATABASE_URL',
];
const originalEnvironment = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]));

afterEach(() => {
  for (const key of environmentKeys) {
    if (originalEnvironment[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnvironment[key];
  }
});

function configure(values = {}) {
  for (const key of environmentKeys) delete process.env[key];
  Object.assign(process.env, values);
}

async function invoke(handler, { method = 'POST', url = '/', origin, authorization } = {}) {
  const response = {
    statusCode: 200,
    setHeader() {},
    end(body) { this.body = JSON.parse(body); },
  };
  await handler({
    method,
    url,
    headers: {
      ...(origin ? { origin } : {}),
      ...(authorization ? { authorization } : {}),
    },
  }, response);
  return { status: response.statusCode, body: response.body };
}

test('Fin customer token requires a live environment and accepts only its approved origins', async () => {
  configure({
    UNITE_ENVIRONMENT: 'production',
    UNITE_FIN_CUSTOMER_ENABLED: 'true',
    PUBLIC_APP_ORIGIN: 'https://unitemedical.net',
  });
  for (const origin of ['https://unitemedical.net', 'https://www.unitemedical.net']) {
    assert.equal((await invoke(customerToken, { origin })).status, 401);
  }
  assert.equal((await invoke(customerToken, { origin: 'https://evil.example' })).status, 403);

  configure({
    UNITE_ENVIRONMENT: 'staging',
    UNITE_FIN_CUSTOMER_ENABLED: 'true',
    PUBLIC_APP_ORIGIN: 'https://staging.unitemedical.net',
  });
  assert.equal((await invoke(customerToken, { origin: 'https://staging.unitemedical.net' })).status, 401);
  assert.equal((await invoke(customerToken, { origin: 'https://unitemedical.net' })).status, 403);

  configure({ UNITE_FIN_CUSTOMER_ENABLED: 'true', PUBLIC_APP_ORIGIN: 'https://unitemedical.net' });
  assert.equal((await invoke(customerToken, { origin: 'https://unitemedical.net' })).status, 404);
  configure({ UNITE_ENVIRONMENT: 'production', PUBLIC_APP_ORIGIN: 'https://unitemedical.net' });
  assert.equal((await invoke(customerToken, { origin: 'https://unitemedical.net' })).status, 404);
});

test('Fin orders keep the customer feature flag and allow staging or production', async () => {
  for (const environment of ['staging', 'production']) {
    configure({ UNITE_ENVIRONMENT: environment, UNITE_FIN_CUSTOMER_ENABLED: 'true' });
    assert.equal((await invoke(orders, { method: 'GET', url: '/api/fin/orders?reference=PO-1', authorization: 'Bearer invalid' })).status, 401);
  }
  configure({ UNITE_ENVIRONMENT: 'production' });
  assert.equal((await invoke(orders, { method: 'GET', authorization: 'Bearer invalid' })).status, 404);
  configure({ UNITE_FIN_CUSTOMER_ENABLED: 'true' });
  assert.equal((await invoke(orders, { method: 'GET', authorization: 'Bearer invalid' })).status, 404);
});

test('Fin catalog is available only in staging or production', async () => {
  for (const environment of ['staging', 'production']) {
    configure({ UNITE_ENVIRONMENT: environment });
    assert.equal((await invoke(catalog, { method: 'GET', url: '/api/fin/catalog?query=x' })).status, 400);
  }
  configure({});
  assert.equal((await invoke(catalog, { method: 'GET', url: '/api/fin/catalog?query=x' })).status, 404);
});
