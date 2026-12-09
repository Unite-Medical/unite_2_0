import {Resend} from 'resend';
import {sendCustomerIoTransactional} from './customerio.js';

export const customerIoConfigured = (env = process.env) => Boolean(env.CUSTOMERIO_APP_API_KEY);

// Customer.io when it is set up; otherwise plain-text email through Resend.
export async function sendTransactionalEmail(args, {env = process.env} = {}) {
  if (customerIoConfigured(env)) return {...(await sendCustomerIoTransactional(args)), provider: 'customerio'};
  if (!env.RESEND_API_KEY) return {ok: false, reason: 'email_not_configured'};
  try {
    const result = await new Resend(env.RESEND_API_KEY).emails.send(
      {from: `Unite Medical <${args.from || 'support@unitemedical.net'}>`, to: args.to, subject: args.subject, text: args.body},
      args.idempotency_key ? {idempotencyKey: String(args.idempotency_key).slice(0, 256)} : undefined,
    );
    if (result?.error) return {ok: false, provider: 'resend', reason: String(result.error.message || 'resend_failed').slice(0, 200)};
    return {ok: true, provider: 'resend', provider_message_id: result?.data?.id || null};
  } catch (error) {
    return {ok: false, provider: 'resend', reason: String(error?.message || 'resend_failed').slice(0, 200)};
  }
}
