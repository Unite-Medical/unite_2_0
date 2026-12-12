import crypto from 'node:crypto';
import {put} from '@vercel/blob';
import {
  MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, attachmentOrder, INTERNAL_DOMAIN, attachmentKey, buildIntakeDraft, draftIdFor, duplicateOf, emailDomain, extensionFor,
  flag, intakeDraftRecord, intakeFlags, intakeIdFor, looksLikePatientInformation, matchCustomer, matchLine, parseGmailMessage, sanitizeExtraction, shortlistProducts,
} from './poIntake.js';
import {accessTokenFor, gmailClient, groupAddress, mailboxAddress, readCredential} from './poIntakeGmail.js';
import {extractPurchaseOrder, suggestProducts} from './poIntakeExtract.js';

const STALE_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 3;
// A rate-limited or unavailable reader says nothing about the email, so those keep retrying longer.
const MAX_TRANSIENT_ATTEMPTS = 12;
const TRANSIENT = 'po_extraction_failed_(429|5[0-9][0-9])';
const MAX_PAGES = 10;

async function storeBlob(key, bytes, contentType, env) {
  await put(key, bytes, {access: 'private', contentType, addRandomSuffix: false, allowOverwrite: true, token: env.BLOB_READ_WRITE_TOKEN});
}

async function claim(sql, id, gmailMessageId, now) {
  const at = now.toISOString(), stale = new Date(now.getTime() - STALE_MS).toISOString();
  const row = {id, gmail_message_id: gmailMessageId, status: 'processing', attempts: 1, claimed_at: at, created_at: at, updated_at: at};
  const rows = await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('po_intake',${id},${JSON.stringify(row)}::jsonb,false,now())
    ON CONFLICT(tbl,id) DO UPDATE SET data=um_rows.data||jsonb_build_object('status','processing','attempts',COALESCE((um_rows.data->>'attempts')::int,0)+1,'claimed_at',${at}::text,'error',null),updated_at=now()
    WHERE (um_rows.data->>'status'='failed' AND COALESCE((um_rows.data->>'attempts')::int,0)<(CASE WHEN um_rows.data->>'error' ~ ${'^' + TRANSIENT} THEN ${MAX_TRANSIENT_ATTEMPTS}::int ELSE ${MAX_ATTEMPTS}::int END)) OR (um_rows.data->>'status'='processing' AND um_rows.data->>'claimed_at'<${stale})
    RETURNING data`;
  return rows[0]?.data || null;
}

async function finish(sql, id, patch, auditKind, now) {
  const at = now.toISOString();
  await sql`UPDATE um_rows SET data=data||${JSON.stringify({...patch, updated_at: at})}::jsonb,updated_at=now() WHERE tbl='po_intake' AND id=${id}`;
  const audit = {id: 'po-intake-' + id + '-' + crypto.randomUUID().slice(0, 8), kind: auditKind, ref_id: id, actor_id: 'po_intake', created_at: at, payload: {status: patch.status, draft_id: patch.draft_id || null, flags: (patch.flags || []).map(f => f.code)}};
  await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('audit_log',${audit.id},${JSON.stringify(audit)}::jsonb,false,now()) ON CONFLICT(tbl,id) DO NOTHING`;
}

const evidence = parsed => ({gmail_thread_id: parsed.gmail_thread_id, message_id_header: parsed.message_id_header, from: parsed.from, sender_email: parsed.sender_email, sender_source: parsed.sender_source, subject: parsed.subject, received_at: parsed.received_at, sender_authentication: parsed.sender_authentication});
const attachmentMeta = a => ({filename: a.filename, mime_type: a.mime_type, size: a.size, supported: a.supported, skipped: a.skipped || null, sha256: a.sha256 || null, storage_key: a.storage_key || null});

export async function loadCatalog(sql, customerId) {
  const [products, mappingRows] = await Promise.all([
    sql`SELECT data FROM um_rows WHERE tbl='commerce_products' AND deleted=false AND data->>'status'='active'`,
    sql`SELECT data FROM um_rows WHERE tbl='po_sku_mappings' AND deleted=false`,
  ]);
  const mappings = Object.fromEntries(mappingRows.map(r => [r.data.id, r.data]));
  return {products: products.map(r => r.data), mappings, customerId};
}

async function schedulesFor(sql, customer) {
  const ids = customer?.price_lists || [];
  if (!ids.length) return [];
  return (await sql`SELECT data FROM um_rows WHERE tbl='commerce_price_lists' AND deleted=false AND id=ANY(${ids}::text[])`).map(r => r.data);
}

// Creates (or re-creates for "Create draft anyway") the draft for an intake that has an extraction.
export async function createIntakeDraft(sql, intake, {customer, now = new Date(), attempt = 0, duplicateAcknowledged = false}) {
  const {products, mappings} = await loadCatalog(sql);
  const schedules = await schedulesFor(sql, customer);
  const draftId = draftIdFor(intake.id, attempt);
  const built = buildIntakeDraft({intakeId: intake.id, draftId, parsed: intake, extraction: intake.extraction, customer, products, schedules, mappings, suggestions: intake.suggestions || {}, now});
  const record = intakeDraftRecord(built.draft, intake, {duplicateAcknowledged});
  await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('commerce_orders',${draftId},${JSON.stringify(record)}::jsonb,false,now()) ON CONFLICT(tbl,id) DO NOTHING`;
  return {draft: record, lines: built.lines, shipFromAccount: built.shipFromAccount};
}

const HELD_REASON = 'Possible patient information. Not processed until clinical/HIPAA approvals are complete.';

export async function processMessage(sql, gmail, messageId, {env = process.env, now = new Date(), extract = extractPurchaseOrder, suggest = suggestProducts, store = storeBlob} = {}) {
  const id = intakeIdFor(messageId);
  const claimed = await claim(sql, id, messageId, now);
  if (!claimed) return {id, skipped: true};
  try {
    const parsed = parseGmailMessage(await gmail.message(messageId), {groupAddress: groupAddress(env)});
    const base = {...evidence(parsed), attachments: parsed.attachments.map(attachmentMeta)};
    if ([mailboxAddress(env)].includes(parsed.sender_email)) {
      await finish(sql, id, {...base, status: 'not_an_order', reason: 'sent_from_intake_mailbox'}, 'po_intake.ignored', now);
      return {id, status: 'not_an_order'};
    }
    if (parsed.sender_authentication === 'fail') {
      await finish(sql, id, {...base, status: 'blocked_sender', flags: [flag('sender_unverified')]}, 'po_intake.blocked_sender', now);
      return {id, status: 'blocked_sender'};
    }
    if (looksLikePatientInformation((parsed.subject || '') + '\n' + parsed.body_text)) {
      await finish(sql, id, {...base, status: 'held_patient_info', reason: HELD_REASON}, 'po_intake.held_patient_info', now);
      return {id, status: 'held_patient_info'};
    }
    const files = [];
    for (const a of [...parsed.attachments].sort(attachmentOrder)) {
      if (!a.supported) continue;
      if (files.length >= MAX_ATTACHMENTS) { a.skipped = 'too_many_attachments'; continue; }
      if (a.size > MAX_ATTACHMENT_BYTES) { a.skipped = 'too_large'; continue; }
      const data = a.inline_data || (a.attachment_id ? (await gmail.attachment(messageId, a.attachment_id)).data : null);
      if (!data) { a.skipped = 'unavailable'; continue; }
      const bytes = Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      if (bytes.length > MAX_ATTACHMENT_BYTES) { a.skipped = 'too_large'; continue; }
      a.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      files.push({...a, bytes});
    }
    base.attachments = parsed.attachments.map(attachmentMeta);
    const extraction = sanitizeExtraction(await extract({parsed, files, env}));
    if (extraction.contains_patient_information) {
      await finish(sql, id, {...base, status: 'held_patient_info', reason: HELD_REASON}, 'po_intake.held_patient_info', now);
      return {id, status: 'held_patient_info'};
    }
    if (!extraction.is_purchase_order) {
      await finish(sql, id, {...base, status: 'not_an_order'}, 'po_intake.ignored', now);
      return {id, status: 'not_an_order'};
    }
    files.forEach((file, index) => { file.storage_key = attachmentKey(id, index, file.sha256, extensionFor(file.mime_type)); });
    for (const file of files) await store(file.storage_key, file.bytes, file.mime_type, env);
    const stored = parsed.attachments.map(a => attachmentMeta({...a, storage_key: files.find(f => f.sha256 === a.sha256 && f.filename === a.filename)?.storage_key}));
    const customers = (await sql`SELECT data FROM um_rows WHERE tbl='commerce_customers' AND deleted=false`).map(r => r.data);
    const customerMatch = matchCustomer({senderEmail: parsed.sender_email, extraction, customers});
    const customer = customerMatch.customer;
    const {products, mappings} = await loadCatalog(sql);
    const unmatched = extraction.lines.filter(l => !matchLine(l, products, mappings, customer?.id || '').product).slice(0, 20).map(line => ({line, candidates: shortlistProducts(line, products)})).filter(x => x.candidates.length);
    const suggestions = unmatched.length ? await suggest({lines: unmatched, env}).catch(error => { console.error('po_intake_suggest_failed', id, String(error?.message || error).slice(0, 120)); return {}; }) : {};
    const intake = {...claimed, suggestions, ...base, attachments: stored, id, gmail_message_id: messageId, extraction, body_excerpt: parsed.body_text.slice(0, 4000), customer_id: customer?.id || null, customer_name: customer?.company || customer?.name || null, customer_match_method: customerMatch.method, customer_candidates: customerMatch.candidates, po_number: extraction.po_number, forwarded_by_staff: emailDomain(parsed.sender_email) === INTERNAL_DOMAIN};
    const duplicates = customer && extraction.po_number ? (await sql`SELECT data FROM um_rows WHERE tbl='commerce_orders' AND deleted=false AND data->>'customer_id'=${customer.id} AND lower(trim(data->>'po_number'))=${extraction.po_number.trim().toLowerCase()}`).map(r => r.data) : [];
    const duplicate = duplicateOf(duplicates, {customerId: customer?.id, poNumber: extraction.po_number});
    if (duplicate) {
      const preview = buildIntakeDraft({intakeId: id, draftId: draftIdFor(id), parsed: intake, extraction, customer, products, schedules: await schedulesFor(sql, customer), mappings, suggestions, now});
      const flags = [{code: 'duplicate_po', text: `PO ${extraction.po_number} is already on ${duplicate.draft ? 'draft' : 'order'} ${duplicate.number}. If this is a revised PO, update that order instead.`}, ...intakeFlags({parsed, extraction, customerMatch, lines: preview.lines, shipFromAccount: preview.shipFromAccount})];
      await finish(sql, id, {...intake, status: 'duplicate', duplicate_of: {id: duplicate.id, number: duplicate.number, draft: duplicate.draft === true}, lines: preview.lines, flags}, 'po_intake.duplicate', now);
      return {id, status: 'duplicate'};
    }
    let created;
    try { created = await createIntakeDraft(sql, intake, {customer, now}); }
    catch (error) {
      await finish(sql, id, {...intake, status: 'needs_review', flags: [{code: 'draft_failed', text: 'Unite couldn’t prepare a draft: ' + String(error.message || error).slice(0, 200) + ' Enter this PO by hand.'}]}, 'po_intake.needs_review', now);
      return {id, status: 'needs_review'};
    }
    const flags = intakeFlags({parsed, extraction, customerMatch, lines: created.lines, shipFromAccount: created.shipFromAccount});
    const status = customer ? 'draft_created' : 'needs_customer';
    await finish(sql, id, {...intake, status, draft_id: created.draft.id, draft_number: created.draft.number, lines: created.lines, flags, total: created.draft.total}, 'po_intake.draft_created', now);
    return {id, status, draft_id: created.draft.id};
  } catch (error) {
    const code = String(error?.message || 'po_intake_failed').slice(0, 120);
    console.error('po_intake_message_failed', id, code);
    await sql`UPDATE um_rows SET data=data||${JSON.stringify({status: 'failed', error: code, updated_at: now.toISOString()})}::jsonb,updated_at=now() WHERE tbl='po_intake' AND id=${id}`;
    return {id, status: 'failed', error: code};
  }
}

export async function pollMailbox(sql, {env = process.env, fetchImpl = fetch, now = () => new Date(), limit = 4, budgetMs = 180000, extract, store, credential: provided, only} = {}) {
  const started = Date.now();
  const credential = provided || await readCredential(sql);
  if (credential?.status !== 'connected') return {ok: false, reason: 'not_connected', processed: []};
  let gmail;
  try { gmail = gmailClient(await accessTokenFor(credential, {env, fetchImpl}), fetchImpl); }
  catch (error) {
    await sql`UPDATE um_rows SET data=data||${JSON.stringify({last_poll_at: now().toISOString(), last_poll_status: error.message})}::jsonb WHERE tbl='integration_credentials' AND id=${credential.id}`;
    return {ok: false, reason: error.message, processed: []};
  }
  const ids = [];
  // A staff retry names its message, so an email older than the lookback is still read.
  if (only) ids.push(only);
  else {
    const days = Math.min(30, Math.max(1, Number(env.PO_INTAKE_LOOKBACK_DAYS) || 7));
    let pageToken;
    for (let page = 0; page < MAX_PAGES; page++) {
      const list = await gmail.list({q: `in:inbox newer_than:${days}d`, maxResults: 100, pageToken});
      ids.push(...(list.messages || []).map(m => m.id));
      if (!(pageToken = list.nextPageToken)) break;
    }
  }
  ids.reverse();
  const known = ids.length ? Object.fromEntries((await sql`SELECT id,data FROM um_rows WHERE tbl='po_intake' AND id=ANY(${ids.map(intakeIdFor)}::text[])`).map(r => [r.id, r.data])) : {};
  const stale = now().getTime() - STALE_MS;
  const due = ids.filter(mid => {
    const row = known[intakeIdFor(mid)];
    return !row || (row.status === 'failed' && Number(row.attempts || 0) < (new RegExp('^' + TRANSIENT).test(row.error || '') ? MAX_TRANSIENT_ATTEMPTS : MAX_ATTEMPTS)) || (row.status === 'processing' && Date.parse(row.claimed_at || 0) < stale);
  });
  const processed = [];
  for (const mid of due) {
    if (processed.length >= limit || Date.now() - started > budgetMs) break;
    processed.push(await processMessage(sql, gmail, mid, {env, now: now(), extract, store}));
  }
  await sql`UPDATE um_rows SET data=data||${JSON.stringify({last_poll_at: now().toISOString(), last_poll_status: 'ok'})}::jsonb WHERE tbl='integration_credentials' AND id=${credential.id}`;
  return {ok: true, processed, remaining: Math.max(0, due.length - processed.length)};
}
