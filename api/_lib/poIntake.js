import crypto from 'node:crypto';
import {normalizeAdminDraft} from './adminOrderDraft.js';

// Customer POs emailed to orders@ (a Google Group) reach the po-intake@ mailbox. Unite reads that
// mailbox, extracts the PO and prepares an unsubmitted draft. Nothing here submits, approves,
// invoices, emails or ships; staff verify the draft against the original PO first.
export const PO_INTAKE_ACTOR = {user_id: 'po_intake', email: 'po-intake@unitemedical.net', role: 'system'};
export const PO_INTAKE_STATUSES = ['processing', 'draft_created', 'needs_customer', 'needs_review', 'duplicate', 'not_an_order', 'held_patient_info', 'blocked_sender', 'failed', 'dismissed'];
const FREE_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'comcast.net', 'att.net', 'verizon.net', 'protonmail.com', 'proton.me']);
export const INTERNAL_DOMAIN = 'unitemedical.net';
const SUPPORTED = {
  'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'text/csv': 'csv', 'text/plain': 'txt', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};
const EXT_MIME = {pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', csv: 'text/csv', txt: 'text/plain', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const text = (value, max = 2000) => String(value ?? '').trim().slice(0, max);
export const normalizeEmail = value => {
  const raw = String(value || '');
  const angle = /<([^<>@\s]+@[^<>\s]+)>/.exec(raw)?.[1];
  const bare = angle || /([^\s<>"',;:]+@[^\s<>"',;:]+)/.exec(raw)?.[1] || '';
  return bare.trim().toLowerCase();
};
export const emailDomain = email => normalizeEmail(email).split('@')[1] || '';
export const normalizePart = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const normalizeName = value => String(value || '').toLowerCase().replace(/\b(inc|llc|ltd|corp|corporation|co|company|pllc|pc|pa|the)\b/g, '').replace(/[^a-z0-9]/g, '');
const decode = data => Buffer.from(String(data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export const intakeIdFor = gmailMessageId => 'gmail-' + String(gmailMessageId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120);
// Draft ids must look like UUIDs for the draft editor; derive one from the Gmail id so a retry reuses it.
export function draftIdFor(intakeId, attempt = 0) {
  const h = crypto.createHash('sha256').update(intakeId + (attempt ? ':' + attempt : '')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function header(headers, name) {
  const lower = name.toLowerCase();
  return (headers || []).find(h => String(h.name || '').toLowerCase() === lower)?.value || '';
}
function allHeaders(headers, name) {
  const lower = name.toLowerCase();
  return (headers || []).filter(h => String(h.name || '').toLowerCase() === lower).map(h => String(h.value || ''));
}

// Gmail rewrites From to "X via orders" for some senders; the real sender is in X-Original-Sender / Reply-To.
export function resolveSender(headers, groupAddress = 'orders@unitemedical.net') {
  const from = normalizeEmail(header(headers, 'From'));
  const group = normalizeEmail(groupAddress);
  if (from && from !== group) return {email: from, source: 'from'};
  const original = normalizeEmail(header(headers, 'X-Original-Sender')) || normalizeEmail(header(headers, 'Reply-To'));
  return original && original !== group ? {email: original, source: 'original_sender'} : {email: from, source: 'from'};
}

export function senderAuthentication(headers) {
  const results = [...allHeaders(headers, 'Authentication-Results'), ...allHeaders(headers, 'ARC-Authentication-Results')].join(' ').toLowerCase();
  if (/\bdmarc=fail\b/.test(results)) return 'fail';
  if (/\bdmarc=pass\b/.test(results) || (/\bspf=pass\b/.test(results) && /\bdkim=pass\b/.test(results))) return 'pass';
  return 'unknown';
}

function attachmentMime(part) {
  const declared = String(part.mimeType || '').toLowerCase();
  if (SUPPORTED[declared]) return declared;
  const ext = String(part.filename || '').toLowerCase().split('.').pop();
  return EXT_MIME[ext] || declared;
}

// Documents first, then images largest first: PO scans are big, signature logos are small.
export const attachmentOrder = (x, y) => {
  const img = a => String(a.mime_type).startsWith('image/') ? 1 : 0;
  return img(x) - img(y) || (img(x) ? y.size - x.size : 0);
};

export function parseGmailMessage(message, {groupAddress} = {}) {
  const headers = message?.payload?.headers || [];
  const texts = {plain: [], html: []}, attachments = [];
  const walk = part => {
    if (!part) return;
    const mime = String(part.mimeType || '').toLowerCase();
    if (part.filename) {
      const type = attachmentMime(part);
      attachments.push({filename: text(part.filename, 200), mime_type: type, declared_mime_type: mime, size: Number(part.body?.size || 0), attachment_id: part.body?.attachmentId || null, inline_data: part.body?.data || null, supported: Boolean(SUPPORTED[type])});
    } else if (mime === 'text/plain' && part.body?.data) texts.plain.push(decode(part.body.data).toString('utf8'));
    else if (mime === 'text/html' && part.body?.data) texts.html.push(decode(part.body.data).toString('utf8'));
    for (const child of part.parts || []) walk(child);
  };
  walk(message?.payload);
  const htmlText = texts.html.join('\n').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const sender = resolveSender(headers, groupAddress);
  return {
    gmail_message_id: String(message?.id || ''),
    gmail_thread_id: String(message?.threadId || ''),
    message_id_header: text(header(headers, 'Message-ID'), 300),
    from: text(header(headers, 'From'), 300),
    sender_email: sender.email,
    sender_source: sender.source,
    to: text(header(headers, 'To'), 500),
    subject: text(header(headers, 'Subject'), 300),
    received_at: message?.internalDate ? new Date(Number(message.internalDate)).toISOString() : null,
    sender_authentication: senderAuthentication(headers),
    body_text: (texts.plain.join('\n').trim() || htmlText.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()).slice(0, 20000),
    attachments,
  };
}

const activeCustomers = customers => customers.filter(c => c && c.status !== 'archived');
const customerEmails = c => [c.email, ...(c.emails || []), ...(c.addresses || []).map(a => a.email)].map(normalizeEmail).filter(Boolean);

// Exact contact email wins; a company domain is a weaker match; a forwarded internal email falls back to the
// customer named on the PO. Ambiguity never picks a customer.
export function matchCustomer({senderEmail, extraction = {}, customers = []}) {
  const active = activeCustomers(customers);
  const internal = emailDomain(senderEmail) === INTERNAL_DOMAIN;
  const emails = [...new Set([internal ? null : normalizeEmail(senderEmail), normalizeEmail(extraction.customer_email)].filter(Boolean))];
  for (const email of emails) {
    const hits = active.filter(c => customerEmails(c).includes(email));
    if (hits.length === 1) return {customer: hits[0], method: 'email', candidates: []};
    if (hits.length > 1) return {customer: null, method: 'ambiguous', candidates: hits.slice(0, 5).map(c => c.id)};
  }
  for (const email of emails) {
    const domain = emailDomain(email);
    if (!domain || FREE_DOMAINS.has(domain) || domain === INTERNAL_DOMAIN) continue;
    const hits = active.filter(c => customerEmails(c).some(e => emailDomain(e) === domain));
    if (hits.length === 1) return {customer: hits[0], method: 'domain', candidates: []};
    if (hits.length > 1) return {customer: null, method: 'ambiguous', candidates: hits.slice(0, 5).map(c => c.id)};
  }
  const name = normalizeName(extraction.customer_name);
  if (name.length >= 4) {
    const hits = active.filter(c => [c.company, c.name].some(v => normalizeName(v) === name));
    if (hits.length === 1) return {customer: hits[0], method: 'name', candidates: []};
    if (hits.length > 1) return {customer: null, method: 'ambiguous', candidates: hits.slice(0, 5).map(c => c.id)};
  }
  return {customer: null, method: 'none', candidates: []};
}

export const mappingIdFor = (customerId, externalSku) => `${customerId || 'any'}:${normalizePart(externalSku)}`.slice(0, 200);

// Learned mapping → Unite SKU → "UM" + manufacturer number → barcode. Only one candidate counts as a match.
export function matchLine(line, products, mappings = {}, customerId = '') {
  const active = products.filter(p => p && p.status === 'active');
  const keys = [line.sku, line.manufacturer_part_number].map(normalizePart).filter(k => k.length >= 3);
  for (const key of keys) {
    const mapped = mappings[mappingIdFor(customerId, key)] || mappings[mappingIdFor('', key)];
    const product = mapped && active.find(p => p.id === mapped.product_id);
    if (product) return {product, method: 'learned'};
  }
  const tests = [
    ['sku', (p, k) => normalizePart(p.sku) === k],
    ['manufacturer_part', (p, k) => normalizePart(p.sku) === 'UM' + k || [p.mpn, p.manufacturer_sku, p.vendor_sku].some(v => v && normalizePart(v) === k)],
    ['barcode', (p, k) => p.barcode && normalizePart(p.barcode) === k],
  ];
  for (const [method, test] of tests) {
    for (const key of keys) {
      const hits = active.filter(p => test(p, key));
      if (hits.length === 1) return {product: hits[0], method};
      if (hits.length > 1) return {product: null, method: 'ambiguous', candidates: hits.slice(0, 5).map(p => p.id)};
    }
  }
  return {product: null, method: 'none'};
}

const STOP_WORDS = new Set(['the', 'and', 'of', 'for', 'with', 'per', 'case', 'cases', 'box', 'boxes', 'pack', 'each', 'ea', 'cs', 'bx', 'test', 'tests', 'kit', 'kits', 'at', 'home']);
const words = value => String(value || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2 && !STOP_WORDS.has(w));
const commonPrefix = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };

// Catalog products that look like the same item, for an item number Unite doesn't know yet.
export function shortlistProducts(line, products, limit = 12) {
  const want = new Set(words([line.description, line.sku, line.manufacturer_part_number].join(' ')));
  const keys = [line.sku, line.manufacturer_part_number].map(normalizePart).filter(k => k.length >= 4);
  return products.filter(p => p && p.status === 'active').map(p => {
    const have = new Set(words([p.name, p.variant, p.sku].join(' ')));
    const prefix = Math.max(0, ...keys.map(k => commonPrefix(k, normalizePart(p.sku).replace(/^UM/, ''))));
    return {p, score: [...want].filter(w => have.has(w)).length + (prefix >= 5 ? prefix / 2 : 0)};
  }).filter(x => x.score >= 2).sort((a, b) => b.score - a.score).slice(0, limit).map(x => x.p);
}

const PATIENT_PATTERNS = [/\b(date of birth|d\.?o\.?b\.?)\s*[:#]/i, /\bpatient\s*(name|id|#|:)/i, /\b(mrn|medical record( number)?)\s*[:#]/i, /\b(member|policy)\s*(id|#)\s*[:#]/i, /\bicd-?10\b/i];
export const looksLikePatientInformation = value => PATIENT_PATTERNS.some(p => p.test(String(value || '')));

const money = value => { if (value == null || value === '') return null; const n = Number(value); return Number.isFinite(n) && n >= 0 && n < 100000000 ? Math.round(n * 100) / 100 : null; };
const quantity = value => { const n = Number(value); return Number.isInteger(n) && n >= 1 && n <= 100000 ? n : null; };
const address = a => a ? Object.fromEntries(['recipient', 'company', 'address1', 'address2', 'city', 'province', 'zip', 'country', 'phone'].map(k => [k, text(a[k], 250)])) : null;
const addressComplete = a => Boolean(a?.address1 && a.city && a.zip && (a.recipient || a.company));

export function sanitizeExtraction(raw = {}) {
  const lines = (Array.isArray(raw.lines) ? raw.lines : []).slice(0, 150).map((l, index) => ({
    index,
    sku: text(l.sku, 100), manufacturer_part_number: text(l.manufacturer_part_number, 100), description: text(l.description, 300),
    quantity: quantity(l.quantity), raw_quantity: text(l.quantity, 30), unit_of_measure: text(l.unit_of_measure, 40),
    unit_price: money(l.unit_price), line_total: money(l.line_total),
  }));
  const ship = address(raw.ship_to);
  return {
    is_purchase_order: raw.is_purchase_order === true,
    contains_patient_information: raw.contains_patient_information === true,
    po_number: text(raw.po_number, 150), po_date: text(raw.po_date, 30),
    customer_name: text(raw.customer_name, 200), customer_email: normalizeEmail(raw.customer_email),
    ship_to: ship && Object.values(ship).some(Boolean) ? {...ship, country: ship.country || 'US'} : null,
    requested_ship_date: text(raw.requested_ship_date, 30), shipping_instructions: text(raw.shipping_instructions, 500),
    po_total: money(raw.po_total), confidence: ['high', 'medium', 'low'].includes(raw.confidence) ? raw.confidence : 'low',
    notes: text(raw.notes, 1000), lines,
  };
}

const FLAG_TEXT = {
  sender_unverified: 'Gmail could not verify the sender. Confirm the PO really came from this customer.',
  customer_not_found: 'No customer account matches this sender. Choose the customer.',
  customer_ambiguous: 'More than one customer matches this sender. Choose the right one.',
  customer_matched_by_domain: 'Customer matched by email domain, not the exact contact. Confirm the account.',
  customer_matched_by_name: 'Customer matched by the company name on the PO. Confirm the account.',
  no_po_number: 'No PO number found on the document.',
  no_lines: 'No order lines could be read from the PO.',
  unmatched_items: 'Some PO items do not match a Unite product. Match them below.',
  suggested_items: 'Some PO item numbers aren’t in Unite, so the closest Unite product was picked. Confirm or change each suggested item.',
  quantity_unclear: 'Some quantities could not be read. Check them against the PO.',
  price_differs: 'The PO price differs from the customer’s Unite price on some items.',
  price_missing: 'Some items have no price on the PO; the customer’s Unite price is used.',
  ship_to_incomplete: 'The ship-to address is incomplete. Confirm shipping.',
  ship_to_from_account: 'No ship-to on the PO; the customer’s saved address is used. Confirm it.',
  low_confidence: 'The PO was hard to read. Check every line against the original.',
  total_mismatch: 'The PO total does not match the sum of its lines.',
  unsupported_attachment: 'An attachment type could not be read. Open it from the email.',
};
export const flag = code => ({code, text: FLAG_TEXT[code] || code});

export function intakeFlags({parsed, extraction, customerMatch, lines, shipFromAccount}) {
  const codes = [];
  if (parsed.sender_authentication !== 'pass') codes.push('sender_unverified');
  if (!customerMatch.customer) codes.push(customerMatch.method === 'ambiguous' ? 'customer_ambiguous' : 'customer_not_found');
  else if (customerMatch.method === 'domain') codes.push('customer_matched_by_domain');
  else if (customerMatch.method === 'name') codes.push('customer_matched_by_name');
  if (!extraction.po_number) codes.push('no_po_number');
  if (!lines.length) codes.push('no_lines');
  if (lines.some(l => !l.product_id)) codes.push('unmatched_items');
  if (lines.some(l => l.match_method === 'suggested')) codes.push('suggested_items');
  if (lines.some(l => !l.quantity)) codes.push('quantity_unclear');
  if (lines.some(l => l.price_status === 'differs')) codes.push('price_differs');
  if (lines.some(l => l.product_id && l.unit_price == null)) codes.push('price_missing');
  if (shipFromAccount) codes.push('ship_to_from_account');
  else if (!addressComplete(extraction.ship_to)) codes.push('ship_to_incomplete');
  if (extraction.confidence === 'low') codes.push('low_confidence');
  const sum = lines.reduce((n, l) => n + (l.line_total ?? (l.unit_price != null && l.quantity ? l.unit_price * l.quantity : 0)), 0);
  if (extraction.po_total != null && lines.length && Math.abs(sum - extraction.po_total) > Math.max(1, extraction.po_total * 0.02)) codes.push('total_mismatch');
  if (parsed.attachments.some(a => !a.supported)) codes.push('unsupported_attachment');
  return codes.map(flag);
}

const PAYMENT_METHODS = ['due_on_receipt', 'ach', 'card', 'net15', 'net30', 'net60'];

// Builds the unsubmitted draft through the same normalization staff drafts use. PO prices are kept
// as requested prices; anything outside pricing authority stays a pricing issue for staff to resolve.
// PO dates arrive as printed: 2026-12-01, 12/1/2026 or 12/01/26. Anything else stays blank for staff to enter.
export function poDateIso(value) {
  const v = String(value || '').trim();
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/), y, mo, d;
  if (m) [, y, mo, d] = m;
  else if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/))) { [, mo, d, y] = m; if (y.length === 2) y = '20' + y; }
  else return '';
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const date = new Date(iso + 'T12:00:00Z');
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? '' : iso;
}

export function buildIntakeDraft({draftId, parsed, extraction, customer, products, schedules = [], mappings = {}, suggestions = {}, now = new Date()}) {
  const matched = extraction.lines.map(line => {
    const match = matchLine(line, products, mappings, customer?.id || '');
    const suggested = !match.product && suggestions[line.index] ? products.find(p => p.id === suggestions[line.index] && p.status === 'active') : null;
    const product = match.product || suggested;
    return {...line, product_id: product?.id || null, product_sku: product?.sku || null, product_name: product?.name || null, match_method: suggested ? 'suggested' : match.method, candidates: match.candidates || []};
  });
  const usable = matched.filter(l => l.product_id && l.quantity);
  const savedAddress = customer?.addresses?.find(a => a.is_default && !a.archived) || customer?.addresses?.find(a => !a.archived) || null;
  const shipFromAccount = !extraction.ship_to && Boolean(savedAddress);
  const shipTo = extraction.ship_to || savedAddress || {country: 'US'};
  const baseInput = {
    id: draftId, customer_id: customer?.id || '',
    lines: usable.map(l => ({id: 'po-line-' + (l.index + 1), product_id: l.product_id, quantity: l.quantity, unit_price: 0, manual_price: false})),
    shipping: 0, shipping_kind: 'manual', shipping_confirmed: false, tax: 0, tax_confirmed: false,
    shipping_address: shipTo, billing_address: savedAddress || shipTo,
    payment_method: PAYMENT_METHODS.includes(customer?.terms) ? customer.terms : 'due_on_receipt',
    po_number: extraction.po_number,
    po_date: poDateIso(extraction.po_date),
    notes: ['Emailed PO from ' + (parsed.sender_email || 'unknown sender') + (parsed.subject ? ' · ' + parsed.subject : ''), extraction.shipping_instructions && 'Shipping instructions: ' + extraction.shipping_instructions, extraction.requested_ship_date && 'Requested ship date: ' + extraction.requested_ship_date].filter(Boolean).join('\n'),
    tags: ['emailed-po'],
  };
  const catalog = normalizeAdminDraft({input: baseInput, customer, products, schedules, actor: PO_INTAKE_ACTOR, now, allowPricingReview: true});
  const lines = matched.map(l => {
    const priced = catalog.lines.find(c => c.id === 'po-line-' + (l.index + 1));
    const catalogPrice = priced?.unit_price ?? null;
    const price_status = !priced ? null : l.unit_price == null ? 'missing' : Math.abs(l.unit_price - catalogPrice) > 0.005 ? 'differs' : 'matches';
    return {...l, catalog_unit_price: catalogPrice, price_status};
  });
  const input = {...baseInput, lines: baseInput.lines.map(row => {
    const line = lines.find(l => 'po-line-' + (l.index + 1) === row.id);
    return line?.price_status === 'differs' ? {...row, manual_price: true, unit_price: line.unit_price} : row;
  })};
  const draft = normalizeAdminDraft({input, customer, products, schedules, actor: PO_INTAKE_ACTOR, now, allowPricingReview: true});
  return {draft, lines, shipFromAccount};
}

export function intakeDraftRecord(draft, intake, {duplicateAcknowledged = false} = {}) {
  return {...draft, intake: {source: 'email', intake_id: intake.id, gmail_message_id: intake.gmail_message_id, sender_email: intake.sender_email, subject: intake.subject, received_at: intake.received_at, ...(duplicateAcknowledged ? {duplicate_acknowledged: {customer_id: draft.customer_id || null, po_number: String(draft.po_number || '').trim().toLowerCase()}} : {})}, events: [...draft.events.slice(0, -1), {...draft.events.at(-1), text: 'Draft created from an emailed PO. Check it against the original PO before submitting.'}]};
}

export function duplicateOf(rows, {customerId, poNumber, excludeId}) {
  const po = String(poNumber || '').trim().toLowerCase();
  if (!customerId || !po) return null;
  return rows.find(r => r && r.id !== excludeId && r.customer_id === customerId && String(r.po_number || '').trim().toLowerCase() === po && !r.cancelled_at && r.workflow_state !== 'cancelled') || null;
}

export const attachmentKey = (intakeId, index, sha, ext) => `po-intake/${intakeId}/${index}-${sha.slice(0, 16)}.${ext}`;
export const extensionFor = mime => SUPPORTED[mime] || 'bin';

// What staff see in lists: no email body, no attachment contents.
export function publicIntake(row) {
  if (!row) return null;
  const {body_excerpt, attachments = [], ...rest} = row;
  return {...rest, has_body: Boolean(body_excerpt), attachments: attachments.map(({storage_key, ...a}) => ({...a, stored: Boolean(storage_key)}))};
}
