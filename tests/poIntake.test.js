import test from 'node:test';
import assert from 'node:assert/strict';
import {buildIntakeDraft, draftIdFor, duplicateOf, intakeFlags, intakeIdFor, looksLikePatientInformation, matchCustomer, matchLine, parseGmailMessage, publicIntake, sanitizeExtraction, senderAuthentication, shortlistProducts} from '../api/_lib/poIntake.js';
import {suggestProducts} from '../api/_lib/poIntakeExtract.js';
import {pollMailbox, processMessage} from '../api/_lib/poIntakeProcess.js';
import {createOrderDraftHandler} from '../api/admin/order-drafts.js';
import {draftInScope} from '../api/_lib/operationalScope.js';
import pollIntakeCron from '../api/internal/po-intake.js';

test('the PO intake cron requires exact opt-in and still requires authorization and a non-staging environment', async () => {
  const env = process.env;
  const keys = ['PO_INTAKE_ENABLED', 'UNITE_ENVIRONMENT', 'CRON_SECRET'];
  const prior = keys.map(key => env[key]);
  const request = async () => {
    const res = {setHeader() {}, end(value) { this.body = JSON.parse(value); }};
    await pollIntakeCron({method: 'GET', headers: {}}, res);
    return [res.statusCode, res.body];
  };
  try {
    env.CRON_SECRET = 'test-only';
    for (const environment of ['production', 'staging', 'preview', undefined]) {
      if (environment === undefined) delete env.UNITE_ENVIRONMENT;
      else env.UNITE_ENVIRONMENT = environment;
      for (const flag of [undefined, '0', 'true']) {
        if (flag === undefined) delete env.PO_INTAKE_ENABLED;
        else env.PO_INTAKE_ENABLED = flag;
        assert.deepEqual(await request(), [200, {ok: true, skipped: 'po_intake_disabled'}]);
      }
    }
    env.PO_INTAKE_ENABLED = '1';
    assert.deepEqual(await request(), [401, {error: 'unauthorized'}]);
    env.UNITE_ENVIRONMENT = 'staging';
    assert.deepEqual(await request(), [200, {ok: true, skipped: 'staging_manual_testing'}]);
  } finally {
    keys.forEach((key, i) => { if (prior[i] === undefined) delete env[key]; else env[key] = prior[i]; });
  }
});

const b64 = value => Buffer.from(value).toString('base64url');
const customer = {id: 'cust-1', name: 'Pat Buyer', company: 'Synthetic Clinic LLC', email: 'buyer@clinic.example', status: 'active', terms: 'due_on_receipt', tax_exempt: false, price_lists: [], addresses: [{id: 'a1', is_default: true, recipient: 'Pat Buyer', company: 'Synthetic Clinic', address1: '1 Dock Way', city: 'Testville', province: 'NY', zip: '10001', country: 'US'}]};
const products = [
  {id: 'p-each', sku: 'UMRA9-E02802', name: 'Rapid test 2-pack', variant_id: 'v1', retail: 10, cost: 5, status: 'active', barcode: '810143620122'},
  {id: 'p-glove', sku: 'GLV-100', name: 'Gloves', variant_id: 'v2', retail: 20, cost: 8, status: 'active'},
];
const message = ({from = 'Pat Buyer <buyer@clinic.example>', extraHeaders = [], auth = 'mx.google.com; dkim=pass; spf=pass; dmarc=pass', parts} = {}) => ({
  id: 'msg123', threadId: 'thr1', internalDate: String(Date.parse('2026-12-08T17:00:00Z')),
  payload: {mimeType: 'multipart/mixed', headers: [{name: 'From', value: from}, {name: 'Subject', value: 'PO 4500 attached'}, {name: 'Authentication-Results', value: auth}, ...extraHeaders], parts: parts || [
    {mimeType: 'text/plain', body: {data: b64('Please see attached PO.')}},
    {mimeType: 'application/octet-stream', filename: 'PO-4500.pdf', body: {attachmentId: 'att1', size: 1200}},
    {mimeType: 'application/zip', filename: 'extra.zip', body: {attachmentId: 'att2', size: 50}},
  ]},
});
const extraction = (patch = {}) => sanitizeExtraction({is_purchase_order: true, contains_patient_information: false, po_number: '4500', customer_name: 'Synthetic Clinic', customer_email: null, ship_to: {recipient: 'Receiving', company: 'Synthetic Clinic', address1: '9 Main St', address2: null, city: 'Testville', province: 'NY', zip: '10001', country: 'US', phone: null}, po_total: 230, confidence: 'high', notes: '', lines: [{sku: 'RA9-E02802', manufacturer_part_number: null, description: 'COVID test 2pk', quantity: 3, unit_of_measure: 'EA', unit_price: 10, line_total: 30}, {sku: 'GLV100', manufacturer_part_number: null, description: 'Gloves', quantity: 10, unit_of_measure: 'BX', unit_price: 18, line_total: 180}, {sku: 'ZZ-UNKNOWN', manufacturer_part_number: null, description: 'Mystery item', quantity: 1, unit_of_measure: 'EA', unit_price: 20, line_total: 20}], ...patch});

test('Gmail message parsing keeps metadata and attachment types without trusting declared MIME', () => {
  const parsed = parseGmailMessage(message());
  assert.equal(parsed.sender_email, 'buyer@clinic.example');
  assert.equal(parsed.body_text, 'Please see attached PO.');
  assert.equal(parsed.attachments[0].mime_type, 'application/pdf');
  assert.equal(parsed.attachments[0].supported, true);
  assert.equal(parsed.attachments[1].supported, false);
  assert.equal(parsed.sender_authentication, 'pass');
});

test('Group-rewritten senders resolve to the original customer address', () => {
  const parsed = parseGmailMessage(message({from: "'Pat Buyer' via orders <orders@unitemedical.net>", extraHeaders: [{name: 'X-Original-Sender', value: 'buyer@clinic.example'}]}));
  assert.equal(parsed.sender_email, 'buyer@clinic.example');
  assert.equal(parsed.sender_source, 'original_sender');
});

test('Sender authentication fails closed only on an explicit DMARC failure', () => {
  assert.equal(senderAuthentication([{name: 'Authentication-Results', value: 'dmarc=fail (p=reject)'}]), 'fail');
  assert.equal(senderAuthentication([]), 'unknown');
});

test('Customer matching prefers exact email, never guesses between several accounts, and ignores free domains', () => {
  const other = {...customer, id: 'cust-2', email: 'ap@clinic.example'};
  assert.equal(matchCustomer({senderEmail: 'BUYER@clinic.example', customers: [customer]}).method, 'email');
  assert.equal(matchCustomer({senderEmail: 'someone@clinic.example', customers: [customer]}).method, 'domain');
  assert.equal(matchCustomer({senderEmail: 'someone@clinic.example', customers: [customer, other]}).customer, null);
  assert.equal(matchCustomer({senderEmail: 'x@gmail.com', customers: [{...customer, email: 'y@gmail.com'}]}).method, 'none');
  assert.equal(matchCustomer({senderEmail: 'jacobe@unitemedical.net', extraction: {customer_name: 'Synthetic Clinic'}, customers: [customer]}).method, 'name');
  assert.equal(matchCustomer({senderEmail: 'buyer@clinic.example', customers: [{...customer, status: 'archived'}]}).customer, null);
});

test('PO items match by learned mapping, Unite SKU, manufacturer number and barcode only', () => {
  assert.equal(matchLine({sku: 'RA9-E02802'}, products).product.id, 'p-each');
  assert.equal(matchLine({sku: 'glv 100'}, products).method, 'sku');
  assert.equal(matchLine({sku: '810143620122'}, products).method, 'barcode');
  assert.equal(matchLine({sku: 'CUST-77'}, products, {'cust-1:CUST77': {product_id: 'p-glove'}}, 'cust-1').product.id, 'p-glove');
  assert.equal(matchLine({sku: 'ZZ-UNKNOWN', description: 'Gloves'}, products).product, null);
});

test('Emailed PO drafts keep PO quantities and prices, flag differences and stay unsubmitted', () => {
  const parsed = parseGmailMessage(message());
  const built = buildIntakeDraft({intakeId: intakeIdFor('msg123'), draftId: draftIdFor(intakeIdFor('msg123')), parsed, extraction: extraction(), customer, products});
  assert.equal(built.draft.draft, true);
  assert.equal(built.draft.workflow_state, 'needs_review');
  assert.equal(built.draft.po_number, '4500');
  assert.equal(built.draft.lines.length, 2);
  assert.deepEqual(built.draft.lines.map(l => l.quantity), [3, 10]);
  assert.equal(built.draft.lines[1].requested_unit_price, 18);
  assert.equal(built.draft.pricing_issues.length, 1, 'a price outside pricing authority waits for Jacobe or Damon');
  assert.equal(built.draft.shipping_confirmed, false);
  assert.equal(built.draft.tax_confirmed, false);
  assert.equal(built.draft.shipping_address.address1, '9 Main St');
  const codes = intakeFlags({parsed, extraction: extraction(), customerMatch: {customer, method: 'email'}, lines: built.lines, shipFromAccount: false}).map(f => f.code);
  assert.ok(codes.includes('unmatched_items'));
  assert.ok(codes.includes('price_differs'));
  assert.ok(codes.includes('unsupported_attachment'));
  assert.equal(codes.includes('customer_not_found'), false);
});

test('Draft ids are stable UUIDs per Gmail message and duplicate POs are detected per customer', () => {
  const id = draftIdFor(intakeIdFor('msg123'));
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(id, draftIdFor(intakeIdFor('msg123')));
  assert.notEqual(id, draftIdFor(intakeIdFor('msg123'), 1));
  assert.equal(duplicateOf([{id: 'o1', customer_id: 'cust-1', po_number: ' 4500 '}], {customerId: 'cust-1', poNumber: '4500'}).id, 'o1');
  assert.equal(duplicateOf([{id: 'o1', customer_id: 'cust-1', po_number: '4500', cancelled_at: 'x'}], {customerId: 'cust-1', poNumber: '4500'}), null);
  assert.equal(duplicateOf([{id: 'o1', customer_id: 'cust-2', po_number: '4500'}], {customerId: 'cust-1', poNumber: '4500'}), null);
});

test('Patient information is detected and list views never expose bodies or storage keys', () => {
  assert.equal(looksLikePatientInformation('Patient name: Jane Doe, DOB: 01/02/1950'), true);
  assert.equal(looksLikePatientInformation('PO 4500 for gloves'), false);
  const view = publicIntake({id: 'x', body_excerpt: 'secret', attachments: [{filename: 'a.pdf', storage_key: 'po-intake/x/0.pdf'}]});
  assert.equal(view.body_excerpt, undefined);
  assert.equal(view.attachments[0].storage_key, undefined);
  assert.equal(view.attachments[0].stored, true);
});

function intakeDb({existingOrders = []} = {}) {
  const rows = new Map(), writes = [];
  const sql = async (strings, ...v) => {
    const q = strings.join('?');
    if (q.includes("VALUES('po_intake'")) { if (rows.has('po_intake:' + v[0])) return []; const row = JSON.parse(v[1]); rows.set('po_intake:' + v[0], row); return [{data: row}]; }
    if (q.startsWith('UPDATE um_rows SET data=data||') && q.includes("tbl='po_intake'")) { const key = 'po_intake:' + v[1]; rows.set(key, {...rows.get(key), ...JSON.parse(v[0])}); return []; }
    if (q.includes("VALUES('audit_log'")) { writes.push('audit_log'); return []; }
    if (q.includes("tbl='commerce_customers'")) return [{data: customer}];
    if (q.includes("tbl='commerce_products'")) return products.map(data => ({data}));
    if (q.includes("tbl='po_sku_mappings'")) return [];
    if (q.startsWith("SELECT data FROM um_rows WHERE tbl='commerce_orders'")) return existingOrders.map(data => ({data}));
    if (q.includes("VALUES('commerce_orders'")) { rows.set('commerce_orders:' + v[0], JSON.parse(v[1])); writes.push('commerce_orders'); return [{id: v[0]}]; }
    throw new Error('Unexpected SQL: ' + q);
  };
  return {sql, rows, writes};
}
const gmail = (msg = message()) => ({message: async () => msg, attachment: async () => ({data: b64('%PDF-1.4 synthetic')})});

test('Processing a message creates exactly one draft, stores evidence, and a retry is a no-op', async () => {
  const db = intakeDb(), stored = [];
  const deps = {env: {}, extract: async ({files}) => { assert.equal(files.length, 1); return extraction(); }, store: async key => stored.push(key)};
  const first = await processMessage(db.sql, gmail(), 'msg123', deps);
  assert.equal(first.status, 'draft_created');
  const again = await processMessage(db.sql, gmail(), 'msg123', deps);
  assert.equal(again.skipped, true);
  assert.equal(db.writes.filter(t => t === 'commerce_orders').length, 1);
  const intake = db.rows.get('po_intake:gmail-msg123');
  assert.equal(intake.draft_id, first.draft_id);
  assert.match(stored[0], /^po-intake\/gmail-msg123\/0-[0-9a-f]{16}\.pdf$/);
  assert.equal(intake.attachments[0].storage_key, stored[0]);
  const draft = db.rows.get('commerce_orders:' + first.draft_id);
  assert.equal(draft.draft, true);
  assert.equal(draft.intake.source, 'email');
  assert.equal(draft.created_by, 'po_intake');
  assert.equal(draft.workflow_state, 'needs_review');
});

test('Duplicate POs, non-orders, patient information and spoofed senders never create drafts', async () => {
  const cases = [
    [intakeDb({existingOrders: [{id: 'o1', number: 'UM-1', customer_id: 'cust-1', po_number: '4500', draft: false}]}), message(), extraction(), 'duplicate'],
    [intakeDb(), message(), extraction({is_purchase_order: false}), 'not_an_order'],
    [intakeDb(), message(), extraction({contains_patient_information: true}), 'held_patient_info'],
    [intakeDb(), message({auth: 'dmarc=fail'}), extraction(), 'blocked_sender'],
  ];
  for (const [db, msg, result, status] of cases) {
    const stored = [];
    const out = await processMessage(db.sql, gmail(msg), 'msg123', {env: {}, extract: async () => result, store: async key => stored.push(key)});
    assert.equal(out.status, status);
    assert.equal(db.writes.includes('commerce_orders'), false, status);
    if (status !== 'duplicate') assert.equal(stored.length, 0, status + ' stores no attachments');
  }
});

test('Extraction failures are recorded for retry without creating anything', async () => {
  const db = intakeDb();
  const out = await processMessage(db.sql, gmail(), 'msg123', {env: {}, extract: async () => { throw new Error('po_extraction_failed_500'); }, store: async () => {}});
  assert.equal(out.status, 'failed');
  assert.equal(db.rows.get('po_intake:gmail-msg123').error, 'po_extraction_failed_500');
  assert.equal(db.writes.includes('commerce_orders'), false);
});

const res = () => ({setHeader() {}, end(value) { this.body = JSON.parse(value); }});
const req = body => ({method: 'POST', query: {}, headers: {host: 'localhost', origin: 'https://localhost'}, body});
test('An emailed PO draft cannot be submitted until staff confirm they checked it against the PO', async () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const product = {id: 'p1', sku: 'QA-1', name: 'Item', variant_id: 'v', status: 'active', retail: 10, cost: null};
  const buyer = {id: 'c1', name: 'Clinic', email: 'b@example.test', status: 'active', tax_exempt: true, price_lists: [], terms: 'due_on_receipt'};
  const input = {id, customer_id: 'c1', lines: [{id: 'l1', product_id: 'p1', quantity: 1}], shipping: 0, shipping_confirmed: true, tax_confirmed: true, tax: 0, payment_method: 'due_on_receipt', shipping_address: {recipient: 'Clinic', address1: '1 Road', city: 'Town', zip: '10001', country: 'US'}};
  const rows = new Map([['commerce_customers:c1', buyer], ['commerce_products:p1', product], ['commerce_orders:' + id, {id, number: 'D-1', draft: true, revision: 1, customer_id: 'c1', created_by: 'po_intake', events: [], intake: {source: 'email', intake_id: 'gmail-m1'}}]]);
  const writes = [];
  const sql = async (strings, ...v) => {
    const q = strings.join('?');
    if (q.startsWith("SELECT data FROM um_rows WHERE tbl='commerce_orders' AND deleted=false AND id<>")) return [...rows.entries()].filter(([k, r]) => k.startsWith('commerce_orders:') && r.id !== v[0] && r.customer_id === v[1] && String(r.po_number || '').trim().toLowerCase() === v[2]).map(([, data]) => ({data}));
    if (q.startsWith('SELECT data FROM um_rows WHERE tbl=')) return rows.has(v[0] + ':' + v[1]) ? [{data: rows.get(v[0] + ':' + v[1])}] : [];
    if (q.startsWith('UPDATE um_rows SET data=')) { rows.set('commerce_orders:' + id, JSON.parse(v[0])); return [{id}]; }
    if (q.startsWith('INSERT INTO um_rows(tbl,id,data) SELECT')) { writes.push(v[0]); rows.set(v[0] + ':' + v[1], JSON.parse(v[2])); return []; }
    throw new Error('Unexpected SQL: ' + q);
  };
  sql.transaction = async cb => Promise.all(cb(sql));
  const sales = {user_id: 'jacobe-id', email: 'rep@example.test', role: 'sales'};
  const handler = createOrderDraftHandler({getSql: () => sql, authorize: async () => ({ok: true, session: sales}), scopeFor: async () => ['c1'], syncAccounting: async () => ({})});
  rows.set('commerce_orders:old', {id: 'old', number: 'UM-9', customer_id: 'c1', po_number: 'PO-77', draft: false});
  let out = res();
  await handler(req({action: 'submit', id, revision: 1, draft: {...input, po_number: 'po-77 '}, intake_verified: true}), out);
  assert.equal(out.statusCode, 400);
  assert.match(out.body.error, /already on order UM-9/);
  rows.set('commerce_orders:other-draft', {id: 'other-draft', number: 'D-2', customer_id: 'c1', po_number: 'PO-88', draft: true});
  const draftRow = rows.get('commerce_orders:' + id);
  rows.set('commerce_orders:' + id, {...draftRow, intake: {...draftRow.intake, duplicate_acknowledged: {customer_id: 'c1', po_number: 'po-55'}}});
  out = res();
  await handler(req({action: 'submit', id, revision: 1, draft: {...input, po_number: 'PO-77'}, intake_verified: true}), out);
  assert.match(out.body.error, /already on order UM-9/, 'an acknowledgement for a different PO does not skip the check');
  rows.set('commerce_orders:' + id, draftRow);
  out = res();
  await handler(req({action: 'submit', id, revision: 1, draft: input}), out);
  assert.equal(out.statusCode, 400);
  assert.match(out.body.error, /checked this against the PO/);
  assert.equal(writes.length, 0);
  out = res();
  await handler(req({action: 'submit', id, revision: 1, draft: {...input, po_number: 'PO-88'}, intake_verified: true}), out);
  assert.equal(out.statusCode, 201, 'an unsubmitted draft with the same PO does not block');
  assert.equal(out.body.operational.status, 'pending_approval');
  assert.equal(out.body.operational.intake.verified_by, 'rep@example.test');
  assert.equal(out.body.data.intake.intake_id, 'gmail-m1');
});

test('Unassigned emailed PO drafts are visible to order-entry staff; other unassigned drafts stay private', () => {
  const session = {user_id: 'u1'};
  assert.equal(draftInScope([], {draft: true, customer_id: '', created_by: 'po_intake', intake: {source: 'email'}}, session), true);
  assert.equal(draftInScope([], {draft: true, customer_id: '', created_by: 'someone-else'}, session), false);
});

test('A PO line with no price uses the Unite price instead of $0', () => {
  const x = extraction({lines: [{sku: 'GLV-100', quantity: 2, unit_price: null, line_total: null}], po_total: null});
  assert.equal(x.lines[0].unit_price, null);
  const built = buildIntakeDraft({draftId: draftIdFor('gmail-p'), parsed: parseGmailMessage(message()), extraction: x, customer, products});
  assert.equal(built.lines[0].price_status, 'missing');
  assert.equal(built.draft.lines[0].unit_price, 20);
  assert.equal(built.draft.pricing_issues.length, 0);
});

test('Patient details in the email body are held before anything is sent for reading', async () => {
  const db = intakeDb();
  const msg = message({parts: [{mimeType: 'text/plain', body: {data: b64('PO 4500. Patient name: Jane Doe')}}]});
  let extracted = 0;
  const out = await processMessage(db.sql, gmail(msg), 'msg123', {env: {}, extract: async () => { extracted++; return extraction(); }, store: async () => {}});
  assert.equal(out.status, 'held_patient_info');
  assert.equal(extracted, 0);
});

test('Polling pages past the first page of the inbox so older POs are still read', async () => {
  const pages = {undefined: {messages: [{id: 'new1'}], nextPageToken: 't2'}, t2: {messages: [{id: 'old1'}]}};
  const seen = [];
  const sql = async (strings, ...v) => { const q = strings.join('?'); if (q.includes('id=ANY(')) { seen.push(...v[0]); return [{id: 'gmail-new1', data: {status: 'draft_created'}}]; } return []; };
  const fetchImpl = async url => {
    const u = new URL(url);
    if (u.host === 'oauth2.googleapis.com') return new Response(JSON.stringify({access_token: 'a'}));
    return new Response(JSON.stringify(pages[u.searchParams.get('pageToken') ?? undefined]));
  };
  const {encryptQboSecret} = await import('../api/_lib/qboTokens.js');
  const key = Buffer.alloc(32, 1).toString('base64');
  const credential = {id: 'po_intake_gmail', status: 'connected', refresh_token_sealed: encryptQboSecret('r', key)};
  const processed = [];
  const result = await pollMailbox(sql, {env: {QBO_TOKEN_ENCRYPTION_KEY: key}, fetchImpl, credential, limit: 0});
  assert.equal(result.ok, true);
  assert.deepEqual(seen, ['gmail-old1', 'gmail-new1']);
  assert.equal(result.remaining, 1);
  assert.deepEqual(processed, []);
});

test('Signature logos never crowd the PO document out of the attachment limit', async () => {
  const logo = i => ({mimeType: 'image/png', filename: `image00${i}.png`, headers: [{name: 'Content-ID', value: `<image00${i}>`}], body: {attachmentId: 'logo' + i, size: 900}});
  const msg = message({parts: [{mimeType: 'text/plain', body: {data: b64('Fwd: PO attached')}}, ...[1, 2, 3, 4, 5, 6].map(logo), {mimeType: 'application/pdf', filename: 'PO-4500.pdf', body: {attachmentId: 'att1', size: 1200}}]});
  const db = intakeDb();
  let read = [];
  await processMessage(db.sql, gmail(msg), 'msg123', {env: {}, extract: async ({files}) => { read = files.map(f => f.filename); return extraction(); }, store: async () => {}});
  assert.equal(read[0], 'PO-4500.pdf');
  assert.equal(read.length, 5);
  const intake = db.rows.get('po_intake:gmail-msg123');
  assert.ok(!intake.attachments.find(a => a.filename === 'PO-4500.pdf').skipped);
  assert.equal(intake.attachments.filter(a => a.skipped === 'too_many_attachments').length, 2);
});

test('A PO scan is read before signature logos, however the logos are attached', async () => {
  const logo = i => ({mimeType: 'image/png', filename: `image00${i}.png`, headers: [{name: 'Content-Disposition', value: 'attachment'}, {name: 'Content-ID', value: `<l${i}>`}], body: {attachmentId: 'logo' + i, size: 900}});
  const msg = message({parts: [{mimeType: 'text/plain', body: {data: b64('PO attached')}}, ...[1, 2, 3, 4, 5, 6].map(logo), {mimeType: 'image/jpeg', filename: 'po-scan.jpg', headers: [{name: 'Content-ID', value: '<scan>'}], body: {attachmentId: 'scan', size: 250000}}]});
  const db = intakeDb();
  let read = [];
  await processMessage(db.sql, gmail(msg), 'msg123', {env: {}, extract: async ({files}) => { read = files.map(f => f.filename); return extraction(); }, store: async () => {}});
  assert.equal(read[0], 'po-scan.jpg');
});

const tyfast = [
  {id: 'p-tf1', sku: 'ACT21002-1 OTC 1', name: 'CorDx TyFast Flu A/B & COVID-19 | 1 Test', variant: 'Box (1 Test)', variant_id: 'v3', retail: 14.95, cost: 4, status: 'active'},
  {id: 'p-tf150', sku: 'ACT21002-1 OTC 1-CASE', name: 'CorDx TyFast Flu A/B & COVID-19 | 1 Test', variant: 'Case (150 Tests)', variant_id: 'v4', retail: 2242.5, cost: 600, status: 'active'},
];
const tyfastLine = {sku: 'ACT21002110-CDX', manufacturer_part_number: null, description: 'CorDx Tyfast Flu A/B & COVID-19 At Home Multiplex Rapid Test; Case of 150', quantity: 9000, unit_of_measure: 'EA', unit_price: 5.45, line_total: 49050};

test('A customer item number Unite does not know gets the closest product as a flagged suggestion, at the PO quantity and price', () => {
  const catalog = [...products, ...tyfast];
  assert.deepEqual(shortlistProducts({index: 0, ...tyfastLine}, catalog).map(p => p.id).sort(), ['p-tf1', 'p-tf150']);
  const ext = extraction({lines: [tyfastLine], po_total: 49050});
  const args = {intakeId: 'gmail-x', draftId: draftIdFor('gmail-x'), parsed: parseGmailMessage(message()), extraction: ext, customer, products: catalog};
  const built = buildIntakeDraft({...args, suggestions: {0: 'p-tf1'}});
  assert.equal(built.lines[0].product_id, 'p-tf1');
  assert.equal(built.lines[0].match_method, 'suggested');
  assert.equal(built.draft.lines[0].quantity, 9000);
  assert.equal(built.draft.lines[0].requested_unit_price, 5.45);
  const codes = intakeFlags({parsed: args.parsed, extraction: ext, customerMatch: {customer, method: 'email'}, lines: built.lines, shipFromAccount: false}).map(f => f.code);
  assert.ok(codes.includes('suggested_items'));
  assert.equal(codes.includes('unmatched_items'), false);
  assert.equal(buildIntakeDraft({...args, suggestions: {0: 'not-in-catalog'}}).lines[0].product_id, null);
});

test('Suggestions only come from each line’s shortlist, and a failed suggestion step still creates the draft', async () => {
  const fake = body => async () => ({ok: true, json: async () => ({output_text: JSON.stringify(body)})});
  const lines = [{line: {index: 0, ...tyfastLine}, candidates: tyfast}];
  assert.deepEqual(await suggestProducts({lines, env: {OPENAI_API_KEY: 'k'}, fetchImpl: fake({matches: [{line_index: 0, product_id: 'p-tf1'}]})}), {0: 'p-tf1'});
  assert.deepEqual(await suggestProducts({lines, env: {OPENAI_API_KEY: 'k'}, fetchImpl: fake({matches: [{line_index: 0, product_id: 'p-glove'}]})}), {});
  const ext = extraction({lines: [{sku: 'CUST-GLV', manufacturer_part_number: null, description: 'Nitrile gloves', quantity: 4, unit_of_measure: 'BX', unit_price: 20, line_total: 80}], po_total: 80});
  let asked = null;
  const db = intakeDb();
  const ok = await processMessage(db.sql, gmail(), 'msg123', {env: {}, extract: async () => ext, suggest: async ({lines: l}) => { asked = l.map(x => [x.line.index, x.candidates.map(p => p.id)]); return {0: 'p-glove'}; }, store: async () => {}});
  assert.deepEqual(asked, [[0, ['p-glove']]]);
  assert.equal(db.rows.get('commerce_orders:' + ok.draft_id).lines[0].product_id, 'p-glove');
  const db2 = intakeDb();
  const failed = await processMessage(db2.sql, gmail(), 'msg124', {env: {}, extract: async () => ext, suggest: async () => { throw new Error('down'); }, store: async () => {}});
  assert.equal(failed.status, 'draft_created');
  assert.equal(db2.rows.get('commerce_orders:' + failed.draft_id).lines.length, 0);
});

test('The PO date becomes a calendar date for net terms, or stays blank', async () => {
  const {poDateIso} = await import('../api/_lib/poIntake.js');
  assert.deepEqual(['2026-12-01', '12/1/2026', '12/01/26', 'Dec 1', '13/40/2026', ''].map(poDateIso), ['2026-12-01', '2026-12-01', '2026-12-01', '', '', '']);
});

test('PO reading retries a rate-limited model and names the reason when it gives up', async () => {
  const { extractPurchaseOrder } = await import('../api/_lib/poIntakeExtract.js');
  const parsed = { sender_email: 'buyer@example.com', subject: 'PO', body_text: 'PO 1' };
  const ok = { ok: true, status: 200, json: async () => ({ output_text: '{"po_number":"1"}' }) };
  const limited = (code) => ({ ok: false, status: 429, clone() { return this; }, json: async () => ({ error: { code } }) });
  let calls = 0;
  const result = await extractPurchaseOrder({ parsed, files: [], env: { OPENAI_API_KEY: 'k' }, retryDelayMs: 0, fetchImpl: async () => (++calls < 3 ? limited('rate_limit_exceeded') : ok) });
  assert.equal(result.po_number, '1');
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(extractPurchaseOrder({ parsed, files: [], env: { OPENAI_API_KEY: 'k' }, retryDelayMs: 0, fetchImpl: async () => { calls++; return limited('insufficient_quota'); } }), /po_extraction_failed_429_insufficient_quota/);
  assert.equal(calls, 1);
});

test('Try again resets a failed email so it is read once more, and refuses anything that did not fail', async () => {
  const {createPoIntakeHandler} = await import('../api/admin/po-intake.js');
  const run = async (row, processed) => {
    const writes = [], polls = [];
    const sql = async (strings, ...values) => { const text = strings.join('?'); if (text.startsWith('SELECT p.data')) return [{data: row, draft_customer: null}]; writes.push({text, values}); return []; };
    const handler = createPoIntakeHandler({getSql: () => sql, authorize: async () => ({ok: true, session: {user_id: 'u1', email: 'staff@unite.test', role: 'admin'}}), scopeFor: async () => null, poll: async (_sql, options) => { polls.push(options); return {ok: true, processed, remaining: 0}; }});
    const res = {setHeader() {}, end(value) { this.body = JSON.parse(value); }};
    await handler({method: 'POST', query: {}, headers: {origin: 'https://unite.test', host: 'unite.test'}, body: Buffer.from(JSON.stringify({action: 'retry', id: row.id}))}, res);
    return {res, writes, polls};
  };
  const failed = {id: 'gmail-m1', gmail_message_id: 'm1', status: 'failed', attempts: 12, error: 'po_extraction_failed_429_credit_balance_exhausted'};
  const ok = await run(failed, [{id: 'gmail-m1', status: 'draft_created'}]);
  assert.equal(ok.res.statusCode, 200); assert.equal(ok.res.body.status, 'draft_created'); assert.equal(ok.polls.length, 1); assert.equal(ok.polls[0].only, 'm1');
  const reset = ok.writes.find(w => w.text.includes("tbl='po_intake'"));
  assert.match(reset.text, /data->>'status'='failed'/); assert.equal(JSON.parse(reset.values[0]).attempts, 0);
  assert.ok(ok.writes.some(w => w.text.includes('audit_log') && w.values[1].includes('po_intake.retry_requested')));
  assert.equal((await run(failed, [])).res.body.status, 'not_found');
  const refused = await run({...failed, status: 'draft_created'}, []);
  assert.equal(refused.res.statusCode, 409); assert.equal(refused.writes.length, 0); assert.equal(refused.polls.length, 0);
});

test('A retry reads the named message without listing the inbox, so the lookback window does not hide it', async () => {
  const rows = new Map([['po_intake:' + (await import('../api/_lib/poIntake.js')).intakeIdFor('old1'), {status: 'draft_created'}]]);
  let listed = 0;
  const sql = async (strings) => { const text = strings.join('?'); return text.startsWith('SELECT id,data FROM um_rows WHERE tbl=\'po_intake\'') ? [...rows].map(([k, data]) => ({id: k.split(':')[1], data})) : []; };
  const realFetch = async url => { if (String(url).includes('/messages?')) listed++; return new Response('{}', {status: 200}); };
  const result = await pollMailbox(sql, {credential: {id: 'c', status: 'connected', access_token: 't', expires_at: Date.now() + 3600000}, fetchImpl: realFetch, only: 'old1'});
  assert.equal(listed, 0); assert.equal(result.ok, true); assert.deepEqual(result.processed, []);
});
