import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedAppOrigins, appOrigin, liveEnvironment } from '../api/_lib/appOrigin.js';

test('only staging and production are live environments', () => {
  for (const environment of ['staging', 'production']) {
    assert.equal(liveEnvironment({ UNITE_ENVIRONMENT: environment }), true);
  }
  for (const env of [{}, { UNITE_ENVIRONMENT: 'preview' }, { UNITE_ENVIRONMENT: 'development' }]) {
    assert.equal(liveEnvironment(env), false);
  }
});

test('app origin uses the configured URL and trims trailing slashes', () => {
  assert.equal(appOrigin({ PUBLIC_APP_ORIGIN: 'https://example.test///' }), 'https://example.test');
  assert.equal(appOrigin({ UNITE_ENVIRONMENT: 'staging' }), 'https://staging.unitemedical.net');
  assert.equal(appOrigin({ UNITE_ENVIRONMENT: 'production' }), 'https://unitemedical.net');
  assert.equal(appOrigin({}), 'https://unitemedical.net');
});

test('allowed app origins include the production www alias only for the canonical origin', () => {
  assert.deepEqual(
    [...allowedAppOrigins({ UNITE_ENVIRONMENT: 'staging' })],
    ['https://staging.unitemedical.net'],
  );
  assert.deepEqual(
    [...allowedAppOrigins({ UNITE_ENVIRONMENT: 'production', PUBLIC_APP_ORIGIN: 'https://unitemedical.net' })],
    ['https://unitemedical.net', 'https://www.unitemedical.net'],
  );
  assert.deepEqual(
    [...allowedAppOrigins({ PUBLIC_APP_ORIGIN: 'https://custom.example' })],
    ['https://custom.example'],
  );
});
