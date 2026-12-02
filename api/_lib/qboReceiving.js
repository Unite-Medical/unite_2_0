import { poTransferId, qboPoRequest } from './qboPurchaseOrders.js';

export const QBO_RECEIVING_SOURCE = 'qbo_emailed';
const WAREHOUSE_ID = 'wh_unite';
const review = (reason) => ({ status: 'failed', reason });
const dollars = (amount) => Math.round(amount * 100) / 100;

function isUniteReceivingAddress(address) {
  if (!address) return false;
  const parts = [address.Line1, address.Line2, address.Line3, address.Line4, address.Line5,
    address.City, address.CountrySubDivisionCode, address.PostalCode].filter(Boolean).join(' ');
  return /\b1487\s+trae\s+(?:lane|ln)\b/i.test(parts)
    && /\blithia\s+springs\b/i.test(parts) && /\b30122\b/.test(parts)
    && (!address.Country || /^(US|USA|United States(?: of America)?)$/i.test(String(address.Country).trim()));
}

function inventoryLines(po) {
  const lines = (Array.isArray(po.Line) ? po.Line : []).filter((line) => !(line?.DetailType === 'DescriptionOnly' && !Number(line.Amount)));
  if (!lines.length) return { reason: 'qbo_po_no_inventory_lines' };
  if (lines.some((line) => line?.DetailType !== 'ItemBasedExpenseLineDetail')) {
    return { reason: 'qbo_po_unsupported_line_type' };
  }
  const parsed = lines.map((line) => {
    const item = line.ItemBasedExpenseLineDetail;
    return {
      itemId: String(item?.ItemRef?.value || ''),
      qty: Number(item?.Qty),
      cost: item?.UnitPrice == null ? NaN : Number(item.UnitPrice),
      amount: line.Amount == null ? NaN : Number(line.Amount),
    };
  });
  if (parsed.some(({ itemId, qty, cost, amount }) => !/^\d{1,30}$/.test(itemId) || !Number.isSafeInteger(qty) || qty <= 0
    || !Number.isFinite(cost) || cost < 0 || !Number.isFinite(amount) || dollars(qty * cost) !== dollars(amount))) {
    return { reason: 'qbo_po_invalid_inventory_line' };
  }
  return { lines: parsed };
}

function mapInventoryLines(lines, catalog, itemById, mappings) {
  const bySku = new Map();
  for (const { itemId, qty, cost } of lines) {
    const explicit = [...new Set(mappings.filter((row) => String(row.qbo_item_id) === itemId).map((row) => row.sku))];
    if (explicit.length > 1) return { reason: 'qbo_po_ambiguous_item_mapping', itemId };
    const sku = explicit[0] || itemById.get(itemId)?.Sku?.trim();
    const matches = sku ? catalog.filter((product) => product.sku === sku) : [];
    if (matches.length !== 1) return { reason: 'qbo_po_item_mapping_required', itemId };
    const previous = bySku.get(sku);
    if (previous && (previous.cost !== cost || previous.qbo_item_id !== itemId)) {
      return { reason: 'qbo_po_conflicting_duplicate_sku', itemId };
    }
    bySku.set(sku, { sku, name: matches[0].name || sku, qbo_item_id: itemId, qty: qty + (previous?.qty || 0),
      cost, received_qty: 0, accepted_qty: 0 });
  }
  return { lines: [...bySku.values()].sort((a, b) => a.sku.localeCompare(b.sku)) };
}

export async function importEmailedPurchaseOrder(sql, event, context, { request = qboPoRequest, now = new Date() } = {}) {
  const { realm_id: realmId, qbo_id: qboId, emailed_at: emailedAt } = event.payload;
  if (realmId !== String(context.realmId)) return { status: 'processed', reason: 'qbo_other_company' };
  const id = `qbo_po_${poTransferId(realmId, qboId)}`;
  const [row] = await sql`SELECT data,deleted FROM um_rows WHERE tbl='purchase_orders' AND id=${id} LIMIT 1`;
  const current = row?.data;
  if (row?.deleted || (current && current.status !== 'sent' && current.status !== 'partial')) {
    return { status: 'processed', reason: 'qbo_po_already_recorded', poId: id };
  }
  const { PurchaseOrder: po } = await request(context, `purchaseorder/${qboId}`);
  if (!po || String(po.Id) !== qboId) throw new Error('qbo_po_read_failed');
  const syncToken = String(po.SyncToken ?? '');
  if (!/^\d+$/.test(syncToken)) return review('qbo_po_missing_sync_token');
  if (current && (BigInt(current.qbo_sync_token) > BigInt(syncToken)
    || (!current.qbo_receiving_hold && current.qbo_sync_token === syncToken))) {
    return { status: 'processed', reason: 'qbo_po_already_recorded', poId: id };
  }
  async function holdForReview(reason) {
    if (current && current.qbo_receiving_hold !== reason) {
      const patch = { qbo_receiving_hold: reason, receiving_revision: Number(current.receiving_revision || 0) + 1,
        updated_at: now.toISOString() };
      const updated = await sql`UPDATE um_rows SET data=data || ${JSON.stringify(patch)}::jsonb,updated_at=now()
        WHERE tbl='purchase_orders' AND id=${id} AND deleted=false AND data=${JSON.stringify(current)}::jsonb RETURNING id`;
      if (!updated.length) throw new Error('qbo_po_changed_retry');
    }
    return { ...review(reason), poId: current ? id : null };
  }
  if (po.POStatus !== 'Open') {
    return current ? holdForReview('qbo_po_closed_in_quickbooks') : { status: 'processed', reason: 'qbo_po_already_closed' };
  }
  if (po.EmailStatus !== 'EmailSent') throw new Error('qbo_po_email_status_pending');
  if (po.CurrencyRef?.value && po.CurrencyRef.value !== 'USD') return holdForReview('qbo_po_currency_review_required');
  if (!isUniteReceivingAddress(po.ShipAddr)) {
    return po.ShipAddr && !current ? { status: 'processed', reason: 'qbo_po_different_ship_to' }
      : holdForReview(po.ShipAddr ? 'qbo_po_ship_to_changed' : 'qbo_po_ship_to_missing');
  }
  const docNumber = String(po.DocNumber || '').trim();
  const vendorId = String(po.VendorRef?.value || '');
  const vendorName = String(po.VendorRef?.name || '').trim();
  if (!docNumber || !vendorId || !vendorName
    || !/^\d{4}-\d{2}-\d{2}$/.test(po.TxnDate || '') || po.TotalAmt == null || !Number.isFinite(Number(po.TotalAmt))) {
    return holdForReview('qbo_po_missing_header_fields');
  }
  const parsed = inventoryLines(po);
  if (parsed.reason) return holdForReview(parsed.reason);

  const [warehouse] = await sql`SELECT data FROM um_rows WHERE tbl='warehouses' AND id=${WAREHOUSE_ID} AND deleted=false`;
  if (!warehouse || warehouse.data.active === false || warehouse.data.status === 'archived') return holdForReview('qbo_po_warehouse_unavailable');
  const itemIds = [...new Set(parsed.lines.map((line) => line.itemId))];
  const mappingRows = await sql`SELECT data FROM um_rows WHERE tbl='commerce_products' AND deleted=false
    AND data->>'qbo_realm_id'=${realmId} AND data->>'qbo_item_id'=ANY(${itemIds}::text[])`;
  const mappings = mappingRows.map(({ data }) => data).filter((product) => product.sku && product.status !== 'archived');
  const unresolved = itemIds.filter((itemId) => !mappings.some((mapping) => String(mapping.qbo_item_id) === itemId));
  const itemById = new Map();
  if (unresolved.length) {
    const result = await request(context, 'query', {
      query: `select * from Item where Id IN (${unresolved.map((itemId) => `'${itemId}'`).join(',')}) maxresults 1000`,
    });
    if (!result.QueryResponse) throw new Error('qbo_po_item_query_failed');
    for (const item of result.QueryResponse.Item || []) itemById.set(String(item.Id), item);
  }
  const skus = [...new Set([...mappings.map((mapping) => mapping.sku), ...[...itemById.values()].map((item) => item.Sku?.trim())].filter(Boolean))];
  const catalogRows = await sql`SELECT data FROM um_rows WHERE tbl='products' AND deleted=false AND data->>'sku'=ANY(${skus}::text[])`;
  const mapped = mapInventoryLines(parsed.lines, catalogRows.map(({ data }) => data).filter((product) => product.status !== 'archived' && product.active !== false), itemById, mappings);
  if (mapped.reason) return holdForReview(mapped.itemId ? `${mapped.reason}:${mapped.itemId}` : mapped.reason);

  const fingerprint = poTransferId(docNumber, vendorId, mapped.lines, Number(po.TotalAmt));
  const unchanged = current?.qbo_receiving_fingerprint === fingerprint;
  if (unchanged && !current.qbo_receiving_hold) return { status: 'processed', reason: 'qbo_po_already_recorded', poId: id };
  if (current && !unchanged && (current.status !== 'sent' || current.last_receipt_id || current.ap_posting_lock)) {
    return holdForReview('qbo_po_changed_after_receiving_started');
  }

  const at = now.toISOString();
  const record = unchanged ? {
    ...current, qbo_receiving_hold: null, qbo_sync_token: syncToken, updated_at: at,
    receiving_revision: Number(current.receiving_revision || 0) + 1,
  } : {
    ...current,
    id, wms_po_id: id, source: QBO_RECEIVING_SOURCE, status: 'sent', po_type: 'inventory',
    doc_number: docNumber, vendor_name: vendorName, qbo_vendor_id: vendorId,
    qbo_realm_id: realmId, qbo_po_id: qboId, qbo_sync_token: syncToken, qbo_receiving_fingerprint: fingerprint, qbo_receiving_hold: null,
    txn_date: po.TxnDate, currency: 'USD', total_cost: Number(po.TotalAmt),
    warehouse_id: WAREHOUSE_ID, warehouse_name: warehouse.data.name || 'Unite Medical Warehouse',
    ship_to: { company: 'Unite Medical', address1: '1487 Trae Lane', city: 'Lithia Springs', province: 'GA', zip: '30122', country: 'US' },
    line_items: mapped.lines, sent_at: emailedAt, created_at: current?.created_at || at, updated_at: at,
    revision: Number(current?.revision || 0) + 1,
    receiving_revision: current ? Number(current.receiving_revision || 0) + 1 : 0,
  };
  if (current) {
    const updated = await sql`UPDATE um_rows SET data=${JSON.stringify(record)}::jsonb,updated_at=now()
      WHERE tbl='purchase_orders' AND id=${id} AND deleted=false AND data=${JSON.stringify(current)}::jsonb RETURNING id`;
    if (!updated.length) throw new Error('qbo_po_changed_retry');
  } else {
    // Avoid creating a second receiving record for a prior manually copied PO.
    const inserted = await sql`INSERT INTO um_rows (tbl,id,data,deleted,updated_at)
      SELECT 'purchase_orders',${id},${JSON.stringify(record)}::jsonb,false,now()
      WHERE NOT EXISTS (SELECT 1 FROM um_rows WHERE tbl='purchase_orders' AND deleted=false
        AND (data->>'doc_number'=${docNumber} OR id=${docNumber})
        AND (data->>'qbo_vendor_id'=${vendorId} OR lower(trim(data->>'vendor_name'))=lower(${vendorName})))
      ON CONFLICT (tbl,id) DO NOTHING RETURNING id`;
    if (!inserted.length) {
      const [existing] = await sql`SELECT id FROM um_rows WHERE tbl='purchase_orders' AND id=${id}`;
      if (!existing) return review('qbo_po_existing_unite_record');
      throw new Error('qbo_po_changed_retry');
    }
  }
  return { status: 'processed', reason: null, poId: id };
}
