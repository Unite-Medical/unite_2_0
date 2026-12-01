import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createMessengerTokenHandler } from '../api/intercom/messenger-token.js';
import { intercomUserJwt } from '../api/_lib/intercomIdentity.js';

const secret = 'intercom-test-secret-with-sufficient-length';
const session = { user_id: 123, org_id: 'o1', role: 'customer', session_revision: 3, email: 'ava@example.com' };
const profile = { id: '123', org_id: 'o1', role: 'customer', status: 'active', session_revision: 3, email: 'ava@example.com', full_name: '', name: 'Ava Chen' };
const organization = { id: 'o1', status: 'active', name: 'Acme Medical' };
const environmentKeys = ['UNITE_ENVIRONMENT', 'INTERCOM_MESSENGER_SECRET'];
const originalEnvironment = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]));

afterEach(() => {
  for (const key of environmentKeys) {
    if (originalEnvironment[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnvironment[key];
  }
});

function configure(environment = 'staging', configuredSecret = secret) {
  process.env.UNITE_ENVIRONMENT = environment;
  if (configuredSecret === null) delete process.env.INTERCOM_MESSENGER_SECRET;
  else process.env.INTERCOM_MESSENGER_SECRET = configuredSecret;
}

function mockSql({ currentProfile = profile, currentOrganization = organization, membership = { status: 'active' } } = {}) {
  return async strings => {
    const query = strings.join('');
    if (query.includes("tbl='profiles'")) return [{ data: currentProfile }];
    if (query.includes("tbl='organizations'")) return [{ data: currentOrganization }];
    return [{ data: membership }];
  };
}

function response() {
  const headers = {};
  return {
    headers,
    setHeader(name, value) { headers[name] = value; },
    end(body) { this.body = JSON.parse(body); },
  };
}

async function invoke(handler, { method = 'POST', origin = 'https://staging.unitemedical.net' } = {}) {
  const res = response();
  await handler({ method, headers: { origin } }, res);
  return { status: res.statusCode, headers: res.headers, body: res.body };
}

test('Intercom JWT uses HS256 and signs the required customer identity fields', () => {
  const now = 1_700_000_000_000;
  const token = intercomUserJwt({ session, profile, organization }, { secret, now });
  const [headerPart, payloadPart, signature] = token.split('.');
  const signingInput = `${headerPart}.${payloadPart}`;
  const expected = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
  const header = JSON.parse(Buffer.from(headerPart, 'base64url'));
  const payload = JSON.parse(Buffer.from(payloadPart, 'base64url'));

  assert.deepEqual(header, { alg: 'HS256', typ: 'JWT' });
  assert.equal(signature, expected);
  assert.equal(payload.user_id, '123');
  assert.equal(typeof payload.user_id, 'string');
  assert.equal(payload.email, 'ava@example.com');
  assert.equal(payload.name, 'Ava Chen');
  assert.equal(payload.unite_company, 'Acme Medical');
  assert.equal(payload.exp - payload.iat, 3600);
});

test('Intercom JWT omits empty optional identity fields and requires its raw secret', () => {
  const token = intercomUserJwt({
    session,
    profile: { email: '  ', full_name: '', name: '' },
    organization: { name: '  ' },
  }, { secret, now: 1_700_000_000_000 });
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  for (const key of ['email', 'name', 'unite_company']) assert.equal(Object.hasOwn(payload, key), false);
  assert.throws(() => intercomUserJwt({ session, profile, organization }), { message: 'intercom_not_configured' });
  assert.throws(() => intercomUserJwt({ session, profile, organization }, { secret: 'too-short' }), { message: 'intercom_not_configured' });
});

test('messenger-token endpoint hides itself without a secret or live environment and rejects non-POST requests', async () => {
  configure('staging', null);
  const handler = createMessengerTokenHandler();
  const disabled = await invoke(handler);
  assert.equal(disabled.status, 404);
  assert.deepEqual(disabled.body, { error: 'not_enabled' });
  assert.equal(disabled.headers['Cache-Control'], 'no-store, private');

  configure();
  const get = await invoke(handler, { method: 'GET' });
  assert.equal(get.status, 405);
  assert.deepEqual(get.body, { error: 'method_not_allowed' });

  const unsetEnvironment = createMessengerTokenHandler({
    env: { INTERCOM_MESSENGER_SECRET: secret },
    getSession: () => session,
    createSql: () => mockSql(),
  });
  assert.equal((await invoke(unsetEnvironment, { origin: 'https://unitemedical.net' })).status, 404);
});

test('messenger-token endpoint enforces origin and customer sessions', async () => {
  configure();
  const makeHandler = getSession => createMessengerTokenHandler({ getSession, createSql: () => mockSql() });
  assert.equal((await invoke(makeHandler(() => session), { origin: 'https://unitemedical.net' })).status, 403);
  assert.equal((await invoke(makeHandler(() => null))).status, 401);
  assert.equal((await invoke(makeHandler(() => ({ ...session, role: 'admin' })))).status, 401);
});

test('messenger-token endpoint accepts production origins and rejects other origins', async () => {
  const handler = createMessengerTokenHandler({
    env: {
      UNITE_ENVIRONMENT: 'production',
      PUBLIC_APP_ORIGIN: 'https://unitemedical.net',
      INTERCOM_MESSENGER_SECRET: secret,
    },
    getSession: () => session,
    createSql: () => mockSql(),
  });
  for (const origin of ['https://unitemedical.net', 'https://www.unitemedical.net']) {
    assert.equal((await invoke(handler, { origin })).status, 200);
  }
  assert.equal((await invoke(handler, { origin: 'https://evil.example' })).status, 403);
});

test('messenger-token endpoint returns a JWT for an authorized customer', async () => {
  configure();
  const handler = createMessengerTokenHandler({ getSession: () => session, createSql: () => mockSql() });
  const result = await invoke(handler);
  assert.equal(result.status, 200);
  assert.equal(result.body.expires_in, 3600);
  assert.equal(typeof result.body.token, 'string');
  const payload = JSON.parse(Buffer.from(result.body.token.split('.')[1], 'base64url'));
  assert.equal(payload.user_id, '123');
  assert.equal(payload.unite_company, 'Acme Medical');
});
