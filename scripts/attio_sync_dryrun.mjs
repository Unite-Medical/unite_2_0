#!/usr/bin/env node
import process from 'node:process';
import { neon } from '@neondatabase/serverless';
import {
  detectCompanySplits,
  loadAttioState,
  normalizeAttioCompany,
  normalizeAttioOrder,
  normalizeAttioPerson,
  syncUniteToAttio,
} from '../api/_lib/attioSync.js';

async function main() {
  if (!process.env.ATTIO_API_KEY) {
    console.error('ATTIO_API_KEY is required for read-only dry run.');
    process.exit(1);
  }

  if (process.env.DATABASE_URL) {
    const result = await syncUniteToAttio(neon(process.env.DATABASE_URL), { dryRun: true });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  // Read-only Attio audit mode when DATABASE_URL is not available locally.
  const attioState = await loadAttioState();
  const companies = attioState.companies.map(normalizeAttioCompany);
  const people = attioState.people.map(normalizeAttioPerson);
  const orders = attioState.orders.map(normalizeAttioOrder);
  const splits = detectCompanySplits(companies, people, [], orders);
  const ordersWithPo = orders.filter(o => Boolean(o.po_number)).length;
  const shopifyOrders = orders
    .filter(o => /^#\d+$/.test(o.order_number))
    .sort((a, b) => Number(b.order_number.slice(1)) - Number(a.order_number.slice(1)));
  const latestShopify = shopifyOrders[0] || null;

  console.log(JSON.stringify({
    ok: true,
    mode: 'attio_read_only_audit',
    note: 'DATABASE_URL not set; showing live Attio read-only audit and split resolution plan without writing to Attio.',
    attio_counts: {
      companies: companies.length,
      people: people.length,
      orders: orders.length,
      products: attioState.products.length,
      orders_with_po_number: ordersWithPo,
      orders_missing_po_number: orders.length - ordersWithPo,
    },
    latest_shopify_order_in_attio: latestShopify
      ? {
          record_id: latestShopify.record_id,
          order_number: latestShopify.order_number,
          placed_at: latestShopify.placed_at,
          unite_order_id: latestShopify.unite_order_id,
        }
      : null,
    company_splits: splits,
  }, null, 2));
}

main().catch(err => {
  console.error(err?.message || err);
  process.exit(1);
});
