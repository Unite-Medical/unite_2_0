import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import {
  businessDomain,
  computeRollups,
  detectCompanySplits,
  extractPoNumber,
  planAttioSync,
  syncUniteToAttio,
} from '../api/_lib/attioSync.js';
import attioSyncHandler from '../api/internal/attio-sync.js';

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    end(payload) { this.body = payload ? JSON.parse(payload) : null; return this; },
  };
  return res;
}

test('businessDomain filters generic and internal domains', () => {
  assert.equal(businessDomain('andre.derilus@wellstar.org'), 'wellstar.org');
  assert.equal(businessDomain('https://www.geriatricmedical.com/about'), 'geriatricmedical.com');
  assert.equal(businessDomain('user@gmail.com'), '');
  assert.equal(businessDomain('wellstar@myworkday.com'), '');
  assert.equal(businessDomain('ops@unitemedical.net'), '');
});

test('extractPoNumber reads direct field, note_attributes, and note text', () => {
  assert.equal(extractPoNumber({ po_number: '169067' }), '169067');
  assert.equal(
    extractPoNumber({ source: { note_attributes: [{ name: 'Purchase Order', value: 'PO-101352600' }] } }),
    'PO-101352600',
  );
  assert.equal(
    extractPoNumber({ notes: 'Please ship ASAP — PO: PO-101300297' }),
    'PO-101300297',
  );
  assert.equal(extractPoNumber({ notes: 'No reference here' }), '');
});

test('planAttioSync creates Geriatric Medical order #3123 with PO 169067 and updates rollups', () => {
  const attioState = {
    companies: [{
      record_id: 'aaae23a5-d5c5-4732-a13e-fe211e099032',
      name: 'Geriatric Medical',
      domains: ['geriatricmedical.com'],
      unite_company_key: 'domain:geriatricmedical.com',
      unite_customer_ids: ['9301592113318'],
      customer_status: 'Customer',
      order_count: 1,
      lifetime_spend: 11266.56,
      average_order_value: 11266.56,
      first_order_date: '2026-09-16',
      last_order_date: '2026-09-16',
      last_order_value: 11266.56,
      orders_last_12m: 1,
      spend_last_12m: 11266.56,
      days_since_last_order: 81,
      account_health: 'Active',
      reorder_due: false,
      lifecycle_stage: 'New customer',
      order_ids: ['attio-ord-3040'],
    }],
    people: [{
      record_id: 'attio-person-gm',
      name: 'Geriatric Buyer',
      emails: ['purchasing@geriatricmedical.com'],
      company_id: 'aaae23a5-d5c5-4732-a13e-fe211e099032',
      unite_customer_id: '9301592113318',
    }],
    orders: [{
      record_id: 'attio-ord-3040',
      name: 'Order #3040',
      unite_order_id: '6000003040',
      order_number: '#3040',
      placed_at: '2026-09-16',
      total: 11266.56,
      subtotal: 11266.56,
      shipping: 0,
      tax: 0,
      financial_status: 'paid',
      fulfillment_status: 'fulfilled',
      sales_channel: 'B2B account',
      payment_method: 'Net 30',
      po_number: '',
      item_count: 10,
      line_summary: '10 × Gloves (NGPF7000) @ $1126.66',
      company_id: 'aaae23a5-d5c5-4732-a13e-fe211e099032',
      buyer_id: 'attio-person-gm',
      product_ids: ['attio-prod-1'],
    }],
    products: [{ record_id: 'attio-prod-1', sku: 'NGPF7000', name: 'Gloves' }],
  };

  const plan = planAttioSync({
    customers: [{
      id: '9301592113318',
      company: 'Geriatric Medical',
      email: 'purchasing@geriatricmedical.com',
      tags: ['b2b'],
    }],
    orders: [
      {
        id: '6000003040',
        number: '#3040',
        customer_id: '9301592113318',
        created_at: '2026-09-16T12:00:00Z',
        total: 11266.56,
        subtotal: 11266.56,
        shipping: 0,
        tax: 0,
        financial_status: 'paid',
        fulfillment_status: 'fulfilled',
        payment_method: 'Net 30',
        po_number: '165001',
        lines: [{ sku: 'NGPF7000', name: 'Gloves', quantity: 10, unit_price: 1126.66 }],
      },
      {
        id: '6000003123',
        number: '#3123',
        customer_id: '9301592113318',
        created_at: '2026-11-16T14:50:00Z',
        total: 4200,
        subtotal: 4200,
        shipping: 0,
        tax: 0,
        financial_status: 'unpaid',
        fulfillment_status: 'unfulfilled',
        payment_method: 'Net 30',
        po_number: '169067',
        lines: [{ sku: 'NGPF7000', name: 'Gloves', quantity: 4, unit_price: 1050 }],
      },
    ],
    attioState,
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.counts.orders_to_create, 1);
  assert.equal(plan.orders_to_create[0].order_number, '#3123');
  assert.equal(plan.orders_to_create[0].values.po_number, '169067');
  assert.equal(plan.orders_to_create[0].values.company.target_record_id, 'aaae23a5-d5c5-4732-a13e-fe211e099032');

  // Existing order #3040 only gets po_number backfilled
  assert.equal(plan.counts.orders_to_update, 1);
  assert.deepEqual(plan.orders_to_update[0].patch, { po_number: '165001' });

  // Company rollups reflect both orders
  assert.equal(plan.counts.companies_to_update, 1);
  assert.equal(plan.companies_to_update[0].record_id, 'aaae23a5-d5c5-4732-a13e-fe211e099032');
  assert.equal(plan.companies_to_update[0].patch.order_count, 2);
  assert.equal(plan.companies_to_update[0].patch.last_order_date, '2026-11-16');
  assert.equal(plan.companies_to_update[0].patch.last_order_value, 4200);
  assert.equal(plan.companies_to_update[0].patch.lifetime_spend, 15466.56);
});

test('detectCompanySplits flags Wellstar / Receiving Warehouse split and domain matching prevents future splits', () => {
  const attioCompanies = [
    {
      record_id: 'c5131bc1-8d6a-4c65-aa66-6b779d786eaa',
      name: 'Receiving Warehouse',
      domains: [],
      unite_company_key: 'name:receiving warehouse',
      unite_customer_ids: ['7045113741478'],
      order_count: 3,
      order_ids: ['o1', 'o2', 'o3'],
    },
    {
      record_id: 'dfd27c04-f210-4502-81ff-d071d290721e',
      name: 'Wellstar Health System',
      domains: ['wellstar.org'],
      unite_company_key: '',
      unite_customer_ids: [],
      order_count: 0,
      account_health: 'Never ordered',
      order_ids: [],
    },
  ];
  const attioPeople = [{
    record_id: 'p-andre',
    name: 'Andre Derilus',
    emails: ['andre.derilus@wellstar.org'],
    company_id: 'c5131bc1-8d6a-4c65-aa66-6b779d786eaa',
    unite_customer_id: '7045113741478',
  }];

  const splits = detectCompanySplits(attioCompanies, attioPeople, []);
  assert.equal(splits.length, 1);
  assert.equal(splits[0].source_record_id, 'c5131bc1-8d6a-4c65-aa66-6b779d786eaa');
  assert.equal(splits[0].target_record_id, 'dfd27c04-f210-4502-81ff-d071d290721e');
  assert.equal(splits[0].target_domain, 'wellstar.org');
  assert.equal(splits[0].recommended_action, 'merge_source_into_target');

  // A new @wellstar.org customer matches Wellstar Health System by domain, NOT a new "Receiving Warehouse" duplicate
  const plan = planAttioSync({
    customers: [{
      id: '9999999999',
      company: 'Receiving Dock B',
      email: 'procurement@wellstar.org',
      tags: ['b2b'],
    }],
    orders: [{
      id: '7000001',
      number: '#3150',
      customer_id: '9999999999',
      created_at: '2026-11-03T10:00:00Z',
      total: 960,
      po_number: 'PO-101352600',
      financial_status: 'paid',
      fulfillment_status: 'fulfilled',
      lines: [],
    }],
    attioState: { companies: attioCompanies, people: attioPeople, orders: [], products: [] },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.counts.companies_to_create, 0);
  assert.equal(plan.orders_to_create[0].values.company.target_record_id, 'dfd27c04-f210-4502-81ff-d071d290721e');
  assert.equal(plan.orders_to_create[0].values.po_number, 'PO-101352600');
  assert.equal(plan.company_splits.length, 1);
});

test('planAttioSync is idempotent when orders and rollups already match', () => {
  const attioState = {
    companies: [{
      record_id: 'comp-1',
      name: 'Acme Clinic',
      domains: ['acmeclinic.org'],
      unite_company_key: 'domain:acmeclinic.org',
      unite_customer_ids: ['c1'],
      customer_status: 'Customer',
      order_count: 1,
      lifetime_spend: 500,
      average_order_value: 500,
      first_order_date: '2026-11-01',
      last_order_date: '2026-11-01',
      last_order_value: 500,
      orders_last_12m: 1,
      spend_last_12m: 500,
      days_since_last_order: 35,
      account_health: 'Active',
      reorder_due: false,
      lifecycle_stage: 'New customer',
      order_ids: ['ord-1'],
    }],
    people: [{
      record_id: 'per-1',
      name: 'Jane Doe',
      emails: ['jane@acmeclinic.org'],
      company_id: 'comp-1',
      unite_customer_id: 'c1',
    }],
    orders: [{
      record_id: 'ord-1',
      name: 'Order #3110',
      unite_order_id: 'o1',
      order_number: '#3110',
      placed_at: '2026-11-01',
      total: 500,
      subtotal: 500,
      shipping: 0,
      tax: 0,
      financial_status: 'paid',
      fulfillment_status: 'fulfilled',
      sales_channel: 'Shopify store',
      payment_method: 'Credit Card',
      po_number: 'PO-999',
      item_count: 2,
      line_summary: '2 × Mask (AM150) @ $250.00',
      company_id: 'comp-1',
      buyer_id: 'per-1',
      product_ids: [],
    }],
    products: [],
  };

  const plan = planAttioSync({
    customers: [{ id: 'c1', company: 'Acme Clinic', email: 'jane@acmeclinic.org' }],
    orders: [{
      id: 'o1',
      number: '#3110',
      customer_id: 'c1',
      created_at: '2026-11-01T00:00:00Z',
      total: 500,
      subtotal: 500,
      shipping: 0,
      tax: 0,
      financial_status: 'paid',
      fulfillment_status: 'fulfilled',
      payment_method: 'Credit Card',
      po_number: 'PO-999',
      lines: [{ sku: 'AM150', name: 'Mask', quantity: 2, unit_price: 250 }],
    }],
    attioState,
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.counts.orders_to_create, 0);
  assert.equal(plan.counts.orders_to_update, 0);
  assert.equal(plan.counts.orders_skipped, 1);
  assert.equal(plan.counts.companies_to_update, 0);
});

test('syncUniteToAttio in dryRun mode makes zero mutating HTTP requests', async () => {
  const prevKey = process.env.ATTIO_API_KEY;
  process.env.ATTIO_API_KEY = 'test-key';
  const calls = [];
  const fakeSql = async (strings, table) => {
    if (table === 'commerce_customers') return [{ data: { id: 'c1', company: 'Test Org', email: 'buyer@testorg.com' } }];
    if (table === 'commerce_orders') {
      return [{
        data: {
          id: 'o99',
          number: '#3200',
          customer_id: 'c1',
          created_at: '2026-11-20T00:00:00Z',
          total: 250,
          po_number: 'PO-555',
          financial_status: 'paid',
          fulfillment_status: 'fulfilled',
          lines: [],
        },
      }];
    }
    return [];
  };
  const fakeFetcher = async (url, opts) => {
    calls.push({ url, method: opts.method });
    return { ok: true, status: 200, json: async () => ({ data: [] }) };
  };

  try {
    const result = await syncUniteToAttio(fakeSql, { dryRun: true, fetcher: fakeFetcher });
    assert.equal(result.ok, true);
    assert.equal(result.dry_run, true);
    assert.equal(result.counts.orders_to_create, 1);
    assert.equal(result.counts.companies_to_create, 1);
    assert.ok(calls.every(c => c.url.endsWith('/records/query') && c.method === 'POST'));
  } finally {
    if (prevKey === undefined) delete process.env.ATTIO_API_KEY;
    else process.env.ATTIO_API_KEY = prevKey;
  }
});

test('syncUniteToAttio defaults to dryRun and blocks writes when ATTIO_SYNC_ENABLED is not true', async () => {
  const prevKey = process.env.ATTIO_API_KEY;
  const prevEnabled = process.env.ATTIO_SYNC_ENABLED;
  process.env.ATTIO_API_KEY = 'test-key';
  const calls = [];
  const fakeSql = async (strings, table) => {
    if (table === 'commerce_customers') return [{ data: { id: 'c1', company: 'Test Org', email: 'buyer@testorg.com' } }];
    if (table === 'commerce_orders') {
      return [{
        data: {
          id: 'o99',
          number: '#3200',
          customer_id: 'c1',
          created_at: '2026-11-20T00:00:00Z',
          total: 250,
          po_number: 'PO-555',
          financial_status: 'paid',
          fulfillment_status: 'fulfilled',
          lines: [],
        },
      }];
    }
    return [];
  };
  const fakeFetcher = async (url, opts) => {
    calls.push({ url, method: opts.method });
    if (url.endsWith('/records/query')) return { ok: true, status: 200, json: async () => ({ data: [] }) };
    return { ok: true, status: 200, json: async () => ({ data: { id: { record_id: 'new-1' } } }) };
  };

  try {
    // 1. Omitting dryRun with ATTIO_SYNC_ENABLED unset stays read-only
    delete process.env.ATTIO_SYNC_ENABLED;
    let result = await syncUniteToAttio(fakeSql, { fetcher: fakeFetcher });
    assert.equal(result.dry_run, true);
    assert.equal(result.dry_run_reason, 'ATTIO_SYNC_ENABLED_not_true');
    assert.ok(calls.every(c => c.url.endsWith('/records/query') && c.method === 'POST'));

    // 2. Explicit dryRun: false with ATTIO_SYNC_ENABLED unset / 'false' / '1' stays read-only
    for (const val of [undefined, 'false', '1']) {
      calls.length = 0;
      if (val === undefined) delete process.env.ATTIO_SYNC_ENABLED;
      else process.env.ATTIO_SYNC_ENABLED = val;
      result = await syncUniteToAttio(fakeSql, { dryRun: false, fetcher: fakeFetcher });
      assert.equal(result.dry_run, true);
      assert.equal(result.dry_run_reason, 'ATTIO_SYNC_ENABLED_not_true');
      assert.ok(calls.every(c => c.url.endsWith('/records/query') && c.method === 'POST'));
    }

    // 3. Omitting dryRun even with ATTIO_SYNC_ENABLED='true' still defaults to dryRun: true
    calls.length = 0;
    process.env.ATTIO_SYNC_ENABLED = 'true';
    result = await syncUniteToAttio(fakeSql, { fetcher: fakeFetcher });
    assert.equal(result.dry_run, true);
    assert.ok(calls.every(c => c.url.endsWith('/records/query') && c.method === 'POST'));

    // 4. Explicit dryRun: false WITH ATTIO_SYNC_ENABLED='true' performs writes
    calls.length = 0;
    const writeFetcher = async (url, opts) => {
      calls.push({ url, method: opts.method });
      if (url.endsWith('/records/query')) return { ok: true, status: 200, json: async () => ({ data: [] }) };
      return { ok: true, status: 200, json: async () => ({ data: { id: { record_id: 'created-1' } } }) };
    };
    result = await syncUniteToAttio(fakeSql, { dryRun: false, fetcher: writeFetcher });
    assert.equal(result.dry_run, false);
    assert.equal(result.ok, true);
    assert.ok(calls.some(c => !c.url.endsWith('/records/query') && c.method === 'POST'));
  } finally {
    if (prevKey === undefined) delete process.env.ATTIO_API_KEY;
    else process.env.ATTIO_API_KEY = prevKey;
    if (prevEnabled === undefined) delete process.env.ATTIO_SYNC_ENABLED;
    else process.env.ATTIO_SYNC_ENABLED = prevEnabled;
  }
});

test('detectCompanySplits is order-independent on duplicate-domain targets, avoids multi-domain false positives, and detects order-only buyer links', () => {
  // 1. Order-independent target selection when two companies share a domain
  const dupTargetA = {
    record_id: 'target-b',
    name: 'Wellstar Main',
    domains: ['wellstar.org'],
    unite_company_key: '',
    unite_customer_ids: ['cust-main'],
    order_count: 5,
    order_ids: [],
    account_health: 'Active',
  };
  const dupTargetB = {
    record_id: 'target-a',
    name: 'Wellstar Empty Duplicate',
    domains: ['wellstar.org'],
    unite_company_key: '',
    unite_customer_ids: [],
    order_count: 0,
    order_ids: [],
    account_health: 'Never ordered',
  };
  const source = {
    record_id: 'source-1',
    name: 'Receiving Warehouse',
    domains: [],
    unite_company_key: 'receiving warehouse',
    unite_customer_ids: ['7045113741478'],
    order_count: 3,
    order_ids: [],
  };
  const people = [{ record_id: 'p-1', company_id: 'source-1', emails: ['andre.derilus@wellstar.org'] }];

  const forward = detectCompanySplits([dupTargetB, dupTargetA, source], people, []);
  const reversed = detectCompanySplits([source, dupTargetA, dupTargetB], people, []);
  assert.deepEqual(forward, reversed);
  assert.equal(forward.length, 1);
  assert.equal(forward[0].target_record_id, 'target-b');

  // Verify planAttioSync resolves a new domain-matched order to the exact same canonical company
  const syncPlan = planAttioSync({
    customers: [{ id: 'new-ws', company: 'Wellstar', email: 'newbuyer@wellstar.org' }],
    orders: [{ id: 'ord-ws', number: '#3300', customer_id: 'new-ws', created_at: '2026-12-01T00:00:00Z', total: 500, lines: [] }],
    attioState: { companies: [dupTargetB, dupTargetA, source], people, orders: [], products: [] },
    now: new Date('2026-12-06T00:00:00Z'),
  });
  assert.equal(syncPlan.orders_to_create[0].values.company.target_record_id, forward[0].target_record_id);

  // 2. No false-positive or conflicting merge flags on multi-domain / shared-contact companies
  const multiSource = {
    record_id: 'source-multi',
    name: 'Shared Warehouse',
    domains: [],
    unite_company_key: 'shared warehouse',
    unite_customer_ids: ['cust-multi'],
    order_count: 2,
    order_ids: [],
  };
  const otherTarget = {
    record_id: 'target-other',
    name: 'Other Health',
    domains: ['otherhealth.org'],
    unite_company_key: '',
    unite_customer_ids: [],
    order_count: 1,
    order_ids: [],
  };
  const conflictPeople = [
    { record_id: 'p-a', company_id: 'source-multi', emails: ['a@wellstar.org'] },
    { record_id: 'p-b', company_id: 'source-multi', emails: ['b@otherhealth.org'] },
  ];
  assert.deepEqual(
    detectCompanySplits([dupTargetA, otherTarget, multiSource], conflictPeople, []),
    [],
  );

  // Also reject when one contact matches a target domain and another has an unmatched business domain
  const mixedPeople = [
    { record_id: 'p-a', company_id: 'source-multi', emails: ['a@wellstar.org'] },
    { record_id: 'p-c', company_id: 'source-multi', emails: ['c@unmatched-distributor.com'] },
  ];
  assert.deepEqual(
    detectCompanySplits([dupTargetA, multiSource], mixedPeople, []),
    [],
  );

  // 3. Detects split when buyer link exists ONLY on attioOrders (person.company_id is empty)
  const orderOnlySource = {
    record_id: 'source-order-only',
    name: 'Wellstar Dock 4',
    domains: [],
    unite_company_key: 'wellstar dock 4',
    unite_customer_ids: [],
    order_count: 0,
    order_ids: [],
  };
  const unlinkedBuyer = { record_id: 'p-order-buyer', company_id: '', emails: ['dock@wellstar.org'] };
  const attioOrders = [{ record_id: 'ord-1', company_id: 'source-order-only', buyer_id: 'p-order-buyer' }];
  const orderSplits = detectCompanySplits([dupTargetA, orderOnlySource], [unlinkedBuyer], [], attioOrders);
  assert.equal(orderSplits.length, 1);
  assert.equal(orderSplits[0].source_record_id, 'source-order-only');
  assert.equal(orderSplits[0].target_record_id, 'target-b');
  assert.equal(orderSplits[0].source_order_count, 1);
  assert.deepEqual(orderSplits[0].buyer_emails, ['dock@wellstar.org']);
});

test('computeRollups classifies health and lifecycle stages', () => {
  const active = computeRollups(
    [
      { unite_order_id: '1', placed_at: '2026-06-01', total: 10000 },
      { unite_order_id: '2', placed_at: '2026-11-15', total: 20000 },
    ],
    new Date('2026-12-06T00:00:00Z'),
  );
  assert.equal(active.account_health, 'Active');
  assert.equal(active.lifecycle_stage, 'Key account');
  assert.equal(active.lifetime_spend, 30000);
  assert.equal(active.order_count, 2);

  const lapsed = computeRollups(
    [{ unite_order_id: '1', placed_at: '2025-01-01', total: 300 }],
    new Date('2026-12-06T00:00:00Z'),
  );
  assert.equal(lapsed.account_health, 'Lapsed');
  assert.equal(lapsed.lifecycle_stage, 'Lapsed customer');
});

test('planAttioSync deduplicates linked admin commerce and operational orders', () => {
  const plan = planAttioSync({
    customers: [{ id: 'cust-1', company: 'Clinic A', email: 'buyer@clinica.org' }],
    orders: [{
      id: 'draft-123',
      operational_order_id: 'UM-draft-123',
      number: 'UM-DRAFT-12',
      customer_id: 'cust-1',
      draft: false,
      created_at: '2026-11-20T00:00:00Z',
      total: 1000,
      lines: [{ sku: 'AM150', name: 'Mask', quantity: 10, unit_price: 100 }],
    }],
    portalOrders: [{
      id: 'UM-draft-123',
      commerce_order_id: 'draft-123',
      source_order_number: 'UM-DRAFT-12',
      customer_id: 'cust-1',
      contact_email: 'buyer@clinica.org',
      order_source: 'admin',
      created_at: '2026-11-20T00:00:00Z',
      total: 1000,
    }],
    orderItems: [{ order_id: 'UM-draft-123', sku: 'AM150', name: 'Mask', qty: 10, unit_price: 100 }],
    attioState: {
      companies: [{ record_id: 'comp-a', name: 'Clinic A', domains: ['clinica.org'], unite_customer_ids: ['cust-1'], order_count: 0, order_ids: [] }],
      people: [],
      orders: [],
      products: [],
    },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.counts.unite_orders, 1);
  assert.equal(plan.counts.orders_to_create, 1);
  assert.equal(plan.orders_to_create[0].unite_order_id, 'UM-draft-123');
  assert.equal(plan.companies_to_update[0].patch.lifetime_spend, 1000);
});

test('planAttioSync marks unreconciled historical Shopify orders as payment_review_needed', () => {
  const plan = planAttioSync({
    customers: [{ id: 'c1', company: 'Clinic B', email: 'buyer@clinicb.org' }],
    orders: [{
      id: 'hist-1',
      number: '#3125',
      customer_id: 'c1',
      historical: true,
      financial_status: 'paid',
      fulfillment_status: 'fulfilled',
      created_at: '2026-11-18T00:00:00Z',
      total: 400,
      currency: 'USD',
      lines: [],
    }],
    attioState: { companies: [], people: [], orders: [], products: [] },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.orders_to_create[0].values.financial_status, 'payment_review_needed');
});

test('planAttioSync resolves portal order buyers by email instead of shared organization ID', () => {
  const plan = planAttioSync({
    organizations: [{ id: 'org-1', name: 'Mercy Health', domain: 'mercy.org' }],
    profiles: [
      { id: 'u1', name: 'Alice Smith', email: 'alice@mercy.org' },
      { id: 'u2', name: 'Bob Jones', email: 'bob@mercy.org' },
    ],
    portalOrders: [{
      id: 'UM-200',
      customer_id: 'org-1',
      placed_by: 'u2',
      order_source: 'portal',
      created_at: '2026-11-22T00:00:00Z',
      total: 350,
    }],
    attioState: {
      companies: [{ record_id: 'comp-mercy', name: 'Mercy Health', domains: ['mercy.org'], unite_customer_ids: ['org-1'], order_count: 0, order_ids: [] }],
      people: [{ record_id: 'per-alice', name: 'Alice Smith', emails: ['alice@mercy.org'], company_id: 'comp-mercy', unite_customer_id: 'org-1' }],
      orders: [],
      products: [],
    },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.counts.people_to_create, 1);
  assert.equal(plan.people_to_create[0].key, 'bob@mercy.org');
  assert.equal(plan.people_to_create[0].values.unite_customer_id, undefined);
  assert.equal(plan.orders_to_create[0].buyer_ref, 'new_person:bob@mercy.org');
});

test('planAttioSync removes deleted product links and clears line_summary when all lines are removed', () => {
  const plan = planAttioSync({
    customers: [{ id: 'c1', company: 'Clinic C', email: 'buyer@clinicc.org' }],
    orders: [{
      id: 'o-rem',
      number: '#3130',
      customer_id: 'c1',
      created_at: '2026-11-15T00:00:00Z',
      total: 0,
      financial_status: 'unpaid',
      fulfillment_status: 'restocked',
      lines: [{ sku: 'AM150', name: 'Mask', quantity: 2, unit_price: 50, removed: true }],
    }],
    attioState: {
      companies: [{ record_id: 'comp-c', name: 'Clinic C', domains: ['clinicc.org'], unite_customer_ids: ['c1'], order_count: 1, order_ids: ['ord-rem'] }],
      people: [{ record_id: 'per-c', name: 'Buyer', emails: ['buyer@clinicc.org'], company_id: 'comp-c', unite_customer_id: 'c1' }],
      orders: [{
        record_id: 'ord-rem',
        name: 'Order #3130',
        unite_order_id: 'o-rem',
        order_number: '#3130',
        placed_at: '2026-11-15',
        total: 100,
        shipping: 0,
        tax: 0,
        financial_status: 'unpaid',
        fulfillment_status: 'unfulfilled',
        sales_channel: 'Shopify store',
        item_count: 2,
        line_summary: '2 × Mask (AM150) @ $50.00',
        company_id: 'comp-c',
        buyer_id: 'per-c',
        product_ids: ['prod-1'],
      }],
      products: [{ record_id: 'prod-1', sku: 'AM150', name: 'Mask' }],
    },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.counts.orders_to_update, 1);
  assert.equal(plan.orders_to_update[0].patch.item_count, 0);
  assert.equal(plan.orders_to_update[0].patch.line_summary, '');
  assert.deepEqual(plan.orders_to_update[0].patch.products, []);
});

test('planAttioSync resets former company rollups when its last order is reassigned', () => {
  const plan = planAttioSync({
    customers: [{ id: 'c-new', company: 'New Hospital', email: 'buyer@newhosp.org' }],
    orders: [{
      id: 'o-move',
      number: '#3140',
      customer_id: 'c-new',
      created_at: '2026-11-10T00:00:00Z',
      total: 750,
      financial_status: 'paid',
      fulfillment_status: 'fulfilled',
      lines: [],
    }],
    attioState: {
      companies: [
        {
          record_id: 'comp-old',
          name: 'Old Hospital',
          domains: ['oldhosp.org'],
          unite_customer_ids: ['c-old'],
          customer_status: 'Customer',
          order_count: 1,
          lifetime_spend: 750,
          average_order_value: 750,
          first_order_date: '2026-11-10',
          last_order_date: '2026-11-10',
          last_order_value: 750,
          orders_last_12m: 1,
          spend_last_12m: 750,
          days_since_last_order: 26,
          account_health: 'Active',
          reorder_due: false,
          lifecycle_stage: 'New customer',
          order_ids: ['ord-move'],
        },
        {
          record_id: 'comp-new',
          name: 'New Hospital',
          domains: ['newhosp.org'],
          unite_customer_ids: ['c-new'],
          customer_status: 'Prospect',
          order_count: 0,
          lifetime_spend: 0,
          order_ids: [],
        },
      ],
      people: [],
      orders: [{
        record_id: 'ord-move',
        name: 'Order #3140',
        unite_order_id: 'o-move',
        order_number: '#3140',
        placed_at: '2026-11-10',
        total: 750,
        shipping: 0,
        tax: 0,
        financial_status: 'paid',
        fulfillment_status: 'fulfilled',
        sales_channel: 'Shopify store',
        item_count: 0,
        line_summary: '',
        company_id: 'comp-old',
        buyer_id: '',
        product_ids: [],
      }],
      products: [],
    },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  const oldUpdate = plan.companies_to_update.find(c => c.record_id === 'comp-old');
  const newUpdate = plan.companies_to_update.find(c => c.record_id === 'comp-new');
  assert.ok(oldUpdate);
  assert.equal(oldUpdate.patch.order_count, 0);
  assert.equal(oldUpdate.patch.lifetime_spend, 0);
  assert.equal(oldUpdate.patch.account_health, 'Never ordered');
  assert.equal(oldUpdate.patch.last_order_date, null);
  assert.ok(newUpdate);
  assert.equal(newUpdate.patch.order_count, 1);
  assert.equal(newUpdate.patch.lifetime_spend, 750);
});

test('planAttioSync matches organization-linked admin orders via commerce_customer_id', () => {
  const plan = planAttioSync({
    customers: [{ id: 'shop-cust-9', organization_id: 'org-9', company: 'Clinic D', email: 'buyer@gmail.com' }],
    orders: [{
      id: 'draft-9',
      operational_order_id: 'UM-draft-9',
      customer_id: 'shop-cust-9',
      draft: false,
      created_at: '2026-11-25T00:00:00Z',
      total: 600,
      lines: [],
    }],
    portalOrders: [{
      id: 'UM-draft-9',
      commerce_order_id: 'draft-9',
      source_order_number: 'UM-DRAFT-9',
      customer_id: 'org-9',
      commerce_customer_id: 'shop-cust-9',
      contact_email: 'buyer@gmail.com',
      order_source: 'admin',
      created_at: '2026-11-25T00:00:00Z',
      total: 600,
    }],
    attioState: {
      companies: [{
        record_id: 'comp-9',
        name: 'Clinic D Legacy',
        domains: [],
        unite_customer_ids: ['shop-cust-9'],
        order_count: 1,
        lifetime_spend: 200,
        order_ids: [],
      }],
      people: [],
      orders: [],
      products: [],
    },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.counts.companies_to_create, 0);
  assert.equal(plan.counts.orders_to_create, 1);
  assert.equal(plan.orders_to_create[0].values.company.target_record_id, 'comp-9');
});

test('planAttioSync does not copy a commerce_customer_id owned by another Attio company', () => {
  const plan = planAttioSync({
    customers: [{ id: 'shop-1', organization_id: 'org-1', company: 'Clinic E', email: 'buyer@clinice.org' }],
    portalOrders: [{
      id: 'UM-draft-e',
      commerce_order_id: 'draft-e',
      customer_id: 'org-1',
      commerce_customer_id: 'shop-1',
      order_source: 'admin',
      created_at: '2026-11-25T00:00:00Z',
      total: 300,
    }],
    attioState: {
      companies: [
        { record_id: 'comp-org', name: 'Clinic E Org', domains: ['clinice.org'], unite_customer_ids: ['org-1'], order_count: 0, order_ids: [] },
        { record_id: 'comp-shop', name: 'Clinic E Legacy', domains: [], unite_customer_ids: ['shop-1'], order_count: 2, order_ids: [] },
      ],
      people: [],
      orders: [],
      products: [],
    },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  const orgUpdate = plan.companies_to_update.find(c => c.record_id === 'comp-org');
  assert.ok(orgUpdate);
  assert.equal(orgUpdate.patch.unite_customer_ids, undefined);
});

test('planAttioSync prefers linked organization website over buyer procurement email domain', () => {
  const plan = planAttioSync({
    customers: [{ id: 'shop-2', organization_id: 'org-2', company: 'Mercy Hospital', email: 'orders@thirdpartyprocure.com' }],
    organizations: [{ id: 'org-2', name: 'Mercy Hospital', website: 'https://mercyhospital.org' }],
    portalOrders: [{
      id: 'UM-draft-f',
      commerce_order_id: 'draft-f',
      customer_id: 'org-2',
      commerce_customer_id: 'shop-2',
      contact_email: 'orders@thirdpartyprocure.com',
      order_source: 'admin',
      created_at: '2026-11-26T00:00:00Z',
      total: 450,
    }],
    attioState: {
      companies: [
        { record_id: 'comp-mercy', name: 'Mercy Hospital', domains: ['mercyhospital.org'], unite_customer_ids: [], order_count: 0, order_ids: [] },
        { record_id: 'comp-proc', name: 'Third Party Procure', domains: ['thirdpartyprocure.com'], unite_customer_ids: [], order_count: 0, order_ids: [] },
      ],
      people: [],
      orders: [],
      products: [],
    },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.orders_to_create[0].values.company.target_record_id, 'comp-mercy');
});

test('planAttioSync falls back to buyer domain when organization website is generic or unusable', () => {
  const plan = planAttioSync({
    customers: [{ id: 'shop-3', organization_id: 'org-3', company: 'Northside Clinic', email: 'buyer@northsideclinic.org' }],
    organizations: [{ id: 'org-3', name: 'Northside Clinic', website: 'https://linkedin.com/company/northside' }],
    portalOrders: [{
      id: 'UM-draft-g',
      commerce_order_id: 'draft-g',
      customer_id: 'org-3',
      commerce_customer_id: 'shop-3',
      contact_email: 'buyer@northsideclinic.org',
      order_source: 'admin',
      created_at: '2026-11-26T00:00:00Z',
      total: 250,
    }],
    attioState: {
      companies: [
        { record_id: 'comp-north', name: 'Northside Health', domains: ['northsideclinic.org'], unite_customer_ids: [], order_count: 0, order_ids: [] },
      ],
      people: [],
      orders: [],
      products: [],
    },
    now: new Date('2026-12-06T00:00:00Z'),
  });

  assert.equal(plan.counts.companies_to_create, 0);
  assert.equal(plan.orders_to_create[0].values.company.target_record_id, 'comp-north');
});

test('attio-sync cron handler enforces method, staging guard, auth, and config', async () => {
  const origEnv = { ...process.env };
  try {
    delete process.env.UNITE_ENVIRONMENT;
    process.env.CRON_SECRET = 'secret-123';
    delete process.env.DATABASE_URL;
    delete process.env.ATTIO_API_KEY;

    let res = makeRes();
    await attioSyncHandler({ method: 'POST', headers: {} }, res);
    assert.equal(res.statusCode, 405);

    res = makeRes();
    await attioSyncHandler({ method: 'GET', headers: { authorization: 'Bearer wrong' } }, res);
    assert.equal(res.statusCode, 401);

    res = makeRes();
    await attioSyncHandler({ method: 'GET', headers: { authorization: 'Bearer secret-123' } }, res);
    assert.equal(res.statusCode, 503);

    process.env.UNITE_ENVIRONMENT = 'staging';
    res = makeRes();
    await attioSyncHandler({ method: 'GET', headers: {} }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.skipped, 'staging_manual_testing');
  } finally {
    process.env = origEnv;
  }
});
