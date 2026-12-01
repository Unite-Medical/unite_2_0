import { shopifyCatchupHash } from './shopifyCatchup.js';
import { isUniteCustomerReadIdentity } from '../../src/lib/uniteCustomerReadIdentity.js';
const CUSTOMER_READ_TARGETS = Object.freeze([
  Object.freeze({
    project: 'prj_PL5BOZooLBtLiPQlrn34SyC0MRKS',
    origin: 'https://staging.unitemedical.net',
    hosts: Object.freeze(['staging.unitemedical.net']),
    fingerprint: '6cf2357148ca8c7c686bf3bfde0db65e61a2a44ef823fcc0e2e5dd6e2f051aaa',
  }),
  Object.freeze({
    project: 'prj_TayCm6qqbWlZsTrsBaeIf9tz8cOo',
    origin: 'https://unitemedical.net',
    hosts: Object.freeze(['unitemedical.net', 'www.unitemedical.net', 'unite-2-0.vercel.app']),
    fingerprint: '40675365476f92ea19a4ae17a573fb77163b84e81b991c750dee7921e2d25672',
  }),
]);

function customerReadTarget(env = process.env) {
  return CUSTOMER_READ_TARGETS.find(target => target.project === env.VERCEL_PROJECT_ID);
}

export function canReadUniteCustomerBook(session, env, host) {
  const target = customerReadTarget(env);
  return Boolean(target)
    && env.PUBLIC_APP_ORIGIN === target.origin
    && target.hosts.includes(host)
    && isUniteCustomerReadIdentity(session);
}

export async function approvedCustomerDatabase(sql, connection, env = process.env) {
  const target = customerReadTarget(env);
  if (!target) return false;
  const [identity] = await sql`SELECT current_database() AS database_name, current_schema() AS schema_name`;
  const url = new URL(connection);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !identity) return false;
  return shopifyCatchupHash({ host: url.hostname.toLowerCase().replace(/-pooler(?=\.)/, ''), port: url.port || '5432',
    database: decodeURIComponent(url.pathname.slice(1)), actual_database: identity.database_name, schema: identity.schema_name,
  }) === target.fingerprint;
}
