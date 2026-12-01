export const LIVE_ENVIRONMENTS = Object.freeze(['staging', 'production']);

export function liveEnvironment(env = process.env) {
  return LIVE_ENVIRONMENTS.includes(env.UNITE_ENVIRONMENT);
}

export function appOrigin(env = process.env) {
  const configured = String(env.PUBLIC_APP_ORIGIN || '').replace(/\/+$/, '');
  if (configured) return configured;
  return env.UNITE_ENVIRONMENT === 'staging' ? 'https://staging.unitemedical.net' : 'https://unitemedical.net';
}

export function allowedAppOrigins(env = process.env) {
  const origin = appOrigin(env);
  const origins = new Set([origin]);
  if (origin === 'https://unitemedical.net') origins.add('https://www.unitemedical.net');
  return origins;
}
