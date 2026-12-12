import crypto from 'node:crypto';
import {get} from '@vercel/blob';
import {neon} from '@neondatabase/serverless';
import {authorizeLiveRequest} from '../_lib/auth.js';
import {readRawBody, sendJson} from '../_lib/http.js';
import {ORDER_ENTRY_ROLES} from '../../src/lib/operationalAccess.js';
import {operationalCustomerScope, customerInScope} from '../_lib/operationalScope.js';
import {connectionSummary, oauthConfigured, readCredential} from '../_lib/poIntakeGmail.js';
import {createIntakeDraft, pollMailbox} from '../_lib/poIntakeProcess.js';
import {mappingIdFor, normalizePart, publicIntake} from '../_lib/poIntake.js';

// Emailed POs review queue. Staff see what arrived in po-intake@, open the prepared draft, download the
// original attachments, match unknown items and dismiss non-orders. Nothing here submits an order.
// Once staff pick a customer on the draft, that customer decides who can see the emailed PO.
const visible = (scope, row, draftCustomer) => { const customer = row.customer_id || draftCustomer; return !customer || customerInScope(scope, customer); };

export function createPoIntakeHandler({getSql = () => process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null, authorize = authorizeLiveRequest, scopeFor = operationalCustomerScope, poll = pollMailbox, readBlob = get, env = process.env} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, {error: 'Method not allowed.'});
    const sql = getSql();
    if (!sql) return sendJson(res, 503, {error: 'Workspace unavailable.'});
    try {
      const live = await authorize(req, sql, {roles: ORDER_ENTRY_ROLES});
      if (!live.ok) return sendJson(res, live.reason === 'authentication_required' ? 401 : 403, {error: 'Sign in with an order-entry role.'});
      const scope = await scopeFor(sql, live.session, req);
      const admin = live.session.role === 'admin';
      const load = async id => { const hit = (await sql`SELECT p.data, o.data->>'customer_id' AS draft_customer FROM um_rows p LEFT JOIN um_rows o ON o.tbl='commerce_orders' AND o.id=p.data->>'draft_id' AND o.deleted=false WHERE p.tbl='po_intake' AND p.id=${String(id || '')} AND p.deleted=false`)[0]; return hit && visible(scope, hit.data, hit.draft_customer) ? hit.data : null; };
      if (req.method === 'GET') {
        if (req.query.id && req.query.attachment != null) {
          const row = await load(req.query.id), a = row?.attachments?.[Number(req.query.attachment)];
          if (!a?.storage_key || !a.storage_key.startsWith(`po-intake/${row.id}/`)) return sendJson(res, 404, {error: 'Attachment not found.'});
          const blob = await readBlob(a.storage_key, {access: 'private', useCache: false, token: env.BLOB_READ_WRITE_TOKEN});
          if (!blob?.stream) return sendJson(res, 404, {error: 'Attachment not found.'});
          const bytes = Buffer.from(await new Response(blob.stream).arrayBuffer());
          if (crypto.createHash('sha256').update(bytes).digest('hex') !== a.sha256) return sendJson(res, 409, {error: 'Attachment failed its integrity check.'});
          res.setHeader('Content-Type', a.mime_type);
          res.setHeader('Content-Disposition', `attachment; filename="${String(a.filename || 'po').replace(/[^\w.\- ]/g, '_')}"`);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          return res.status(200).send(bytes);
        }
        if (req.query.id) {
          const row = await load(req.query.id);
          if (!row) return sendJson(res, 404, {error: 'Emailed PO not found.'});
          return sendJson(res, 200, {data: {...publicIntake(row), body_excerpt: row.body_excerpt || ''}});
        }
        const rows = (await sql`SELECT p.data, o.data->>'customer_id' AS draft_customer FROM um_rows p LEFT JOIN um_rows o ON o.tbl='commerce_orders' AND o.id=p.data->>'draft_id' AND o.deleted=false WHERE p.tbl='po_intake' AND p.deleted=false ORDER BY COALESCE(p.data->>'received_at',p.data->>'created_at') DESC LIMIT 200`).filter(r => visible(scope, r.data, r.draft_customer)).map(r => r.data);
        return sendJson(res, 200, {rows: rows.map(publicIntake), connection: {...connectionSummary(await readCredential(sql)), configured: oauthConfigured(env), can_connect: admin}});
      }
      const origin = req.headers.origin;
      if (!origin || new URL(origin).host !== (req.headers['x-forwarded-host'] || req.headers.host)) return sendJson(res, 403, {error: 'Use the workspace to change emailed POs.'});
      const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
      if (body.action === 'check_now') {
        const result = await poll(sql, {limit: 3, budgetMs: 150000});
        if (!result.ok) return sendJson(res, 409, {error: result.reason === 'not_connected' ? 'Connect the po-intake@ mailbox first.' : 'Gmail is unavailable right now. Try again shortly.'});
        return sendJson(res, 200, {ok: true, processed: result.processed.length, remaining: result.remaining});
      }
      const row = await load(body.id);
      if (!row) return sendJson(res, 404, {error: 'Emailed PO not found.'});
      const at = new Date().toISOString();
      const audit = async (kind, payload = {}) => { const entry = {id: 'po-intake-' + crypto.randomUUID(), kind, ref_id: row.id, actor_id: live.session.user_id, created_at: at, payload}; await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('audit_log',${entry.id},${JSON.stringify(entry)}::jsonb,false,now())`; };
      if (body.action === 'dismiss') {
        if (row.draft_id) {
          const draft = (await sql`SELECT data FROM um_rows WHERE tbl='commerce_orders' AND id=${row.draft_id} AND deleted=false`)[0]?.data;
          if (draft && draft.draft !== true) return sendJson(res, 409, {error: 'This PO is already a submitted order.'});
          await sql`UPDATE um_rows SET deleted=true,updated_at=now() WHERE tbl='commerce_orders' AND id=${row.draft_id} AND data->>'draft'='true'`;
        }
        const reason = String(body.reason || '').trim().slice(0, 300);
        await sql`UPDATE um_rows SET data=data||${JSON.stringify({status: 'dismissed', previous_status: row.status, dismissed_by: live.session.email || live.session.user_id, dismissed_at: at, dismiss_reason: reason})}::jsonb,updated_at=now() WHERE tbl='po_intake' AND id=${row.id}`;
        await audit('po_intake.dismissed', {reason});
        return sendJson(res, 200, {ok: true});
      }
      if (body.action === 'retry') {
        if (row.status !== 'failed') return sendJson(res, 409, {error: 'Only an email Unite couldn’t read can be tried again.'});
        await sql`UPDATE um_rows SET data=data||${JSON.stringify({attempts: 0, retry_requested_by: live.session.email || live.session.user_id, retry_requested_at: at})}::jsonb,updated_at=now() WHERE tbl='po_intake' AND id=${row.id} AND data->>'status'='failed'`;
        await audit('po_intake.retry_requested', {previous_error: String(row.error || '').slice(0, 120)});
        const result = await poll(sql, {limit: 1, budgetMs: 150000, only: row.gmail_message_id});
        if (!result.ok) return sendJson(res, 409, {error: result.reason === 'not_connected' ? 'Connect the po-intake@ mailbox first.' : 'Gmail is unavailable right now. Try again shortly.'});
        const outcome = result.processed.find(p => p.id === row.id);
        return sendJson(res, 200, {ok: true, status: outcome?.status || 'not_found'});
      }
      if (body.action === 'create_draft') {
        if (!['duplicate', 'needs_review'].includes(row.status) || !row.extraction) return sendJson(res, 409, {error: 'A draft can’t be created for this email.'});
        const customer = row.customer_id ? (await sql`SELECT data FROM um_rows WHERE tbl='commerce_customers' AND id=${row.customer_id} AND deleted=false`)[0]?.data : null;
        const created = await createIntakeDraft(sql, row, {customer, attempt: 1 + Number(row.forced_drafts || 0), duplicateAcknowledged: row.status === 'duplicate'});
        await sql`UPDATE um_rows SET data=data||${JSON.stringify({status: customer ? 'draft_created' : 'needs_customer', draft_id: created.draft.id, draft_number: created.draft.number, lines: created.lines, total: created.draft.total, forced_drafts: Number(row.forced_drafts || 0) + 1, updated_at: at})}::jsonb,updated_at=now() WHERE tbl='po_intake' AND id=${row.id}`;
        await audit('po_intake.draft_forced', {draft_id: created.draft.id});
        return sendJson(res, 200, {ok: true, draft_id: created.draft.id});
      }
      if (body.action === 'map_line') {
        const index = Number(body.line_index), line = row.lines?.[index];
        if (!line) return sendJson(res, 400, {error: 'Choose a PO line.'});
        const external = line.sku || line.manufacturer_part_number;
        const product = (await sql`SELECT data FROM um_rows WHERE tbl='commerce_products' AND id=${String(body.product_id || '')} AND deleted=false`)[0]?.data;
        if (!product || product.status !== 'active') return sendJson(res, 400, {error: 'Choose an active product.'});
        const customerId = String(body.customer_id || row.customer_id || '');
        if (customerId && !customerInScope(scope, customerId)) return sendJson(res, 404, {error: 'Customer not found in your scope.'});
        if (normalizePart(external).length >= 3 && (customerId || admin)) {
          const mapping = {id: mappingIdFor(customerId, external), customer_id: customerId || null, external_sku: external, product_id: product.id, sku: product.sku, learned_by: live.session.user_id, learned_at: at, source: 'emailed_po'};
          await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('po_sku_mappings',${mapping.id},${JSON.stringify(mapping)}::jsonb,false,now()) ON CONFLICT(tbl,id) DO UPDATE SET data=EXCLUDED.data,deleted=false,updated_at=now()`;
        }
        // The customer's price for a staff match is shown on the draft line, where price schedules apply.
        const lines = row.lines.map((l, i) => i === index ? {...l, product_id: product.id, product_sku: product.sku, product_name: product.name, match_method: 'staff', catalog_unit_price: null, price_status: null} : l);
        await sql`UPDATE um_rows SET data=data||${JSON.stringify({lines, updated_at: at})}::jsonb,updated_at=now() WHERE tbl='po_intake' AND id=${row.id}`;
        await audit('po_intake.line_mapped', {line_index: index, product_id: product.id});
        return sendJson(res, 200, {ok: true, line: lines[index], product: {id: product.id, sku: product.sku, name: product.name, variant: product.variant, image: product.image || '', retail: product.retail}});
      }
      return sendJson(res, 400, {error: 'Unknown action.'});
    } catch (error) {
      console.error('po_intake_admin_failed', error?.message || error);
      return sendJson(res, 400, {error: 'Unable to update emailed POs.'});
    }
  };
}
export default createPoIntakeHandler();
