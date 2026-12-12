import { neon } from '@neondatabase/serverless';
import { authorizeLiveRequest, sessionFromRequest } from '../_lib/auth.js';
import { allowedAppOrigins } from '../_lib/appOrigin.js';
import { readRawBody, sendJson } from '../_lib/http.js';
import { STAFF_BUG_ROLES, scrubText } from '../_lib/bugReport.js';

const MAX_AUDIO_BYTES = 2_600_000;
const ALLOWED_MIME_EXT = {
  'audio/webm': 'webm',
  'audio/mp4': 'mp4',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
};

function normalizeAudioMime(raw) {
  const base = String(raw || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (ALLOWED_MIME_EXT[base]) return { mime: base, ext: ALLOWED_MIME_EXT[base] };
  return null;
}

export async function transcribeAudioWithOpenAI({ buffer, mime, ext }, { env = process.env, fetchImpl = fetch } = {}) {
  const apiKey = env?.OPENAI_API_KEY;
  if (!apiKey) return { ok: false, skipped: true, reason: 'transcribe_not_configured' };

  const model = env.BUG_TRANSCRIBE_MODEL || 'whisper-1';
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), `voice-memo.${ext}`);
  form.append('model', model);
  form.append('language', 'en');

  try {
    const response = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(25000) : undefined,
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || typeof json?.text !== 'string') {
      return { ok: false, reason: 'transcribe_failed', status: response.status };
    }
    return {
      ok: true,
      model,
      text: scrubText(json.text, 2500),
    };
  } catch (err) {
    return { ok: false, reason: err?.message || 'transcribe_network_error' };
  }
}

export function createBugTranscribeHandler({
  createSql = () => (process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null),
  authorize = authorizeLiveRequest,
  getSession = sessionFromRequest,
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (req.method !== 'POST') {
      return sendJson(res, 405, { error: 'method_not_allowed' });
    }

    const origin = req.headers?.origin;
    if (origin && !allowedAppOrigins(env).has(origin)) {
      return sendJson(res, 403, { error: 'forbidden_origin' });
    }

    const sql = createSql();
    if (sql) {
      const live = await authorize(req, sql, { roles: STAFF_BUG_ROLES });
      if (!live.ok) return sendJson(res, live.reason === 'forbidden' ? 403 : 401, { error: live.reason });
    } else {
      const session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'sign_in_required' });
      if (!STAFF_BUG_ROLES.includes(session.role)) return sendJson(res, 403, { error: 'forbidden' });
    }

    let body = req.body;
    if (body === undefined || body === null || typeof body === 'string') {
      const raw = typeof body === 'string' ? body : await readRawBody(req, { maxBytes: 3_700_000 });
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return sendJson(res, 400, { error: 'invalid_json' });
      }
    }

    const parsedMime = normalizeAudioMime(body?.mime_type || body?.mimeType);
    if (!parsedMime) {
      return sendJson(res, 400, { error: 'unsupported_audio_type' });
    }

    const rawBase64 = String(body?.audio_base64 || body?.audioBase64 || '').replace(/^data:[^,]*;base64,/i, '').trim();
    if (!rawBase64 || !/^[A-Za-z0-9+/=\s]+$/.test(rawBase64)) {
      return sendJson(res, 400, { error: 'audio_required' });
    }
    const buffer = Buffer.from(rawBase64, 'base64');
    if (!buffer.length || buffer.length > MAX_AUDIO_BYTES) {
      return sendJson(res, 413, { error: 'audio_too_large' });
    }

    const result = await transcribeAudioWithOpenAI({ buffer, mime: parsedMime.mime, ext: parsedMime.ext }, { env, fetchImpl });
    if (!result.ok) {
      return sendJson(res, result.skipped ? 503 : 502, { ok: false, error: result.reason || 'transcribe_failed' });
    }
    return sendJson(res, 200, { ok: true, text: result.text, model: result.model });
  };
}

export default createBugTranscribeHandler();
