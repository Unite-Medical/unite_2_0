export const CLIENT_SYNC_TABLES = [
  'profiles', 'organizations', 'organization_users', 'addresses',
  'warehouses', 'categories', 'products', 'product_variants',
  'pricing', 'inventory',
  'carts', 'cart_items',
  'orders', 'order_items', 'shipments', 'shipment_items',
  'invoices', 'payments',
  'quotes', 'quote_items',
  'leads', 'contacts', 'activities', 'tasks',
  'blog_posts', 'cms_pages', 'banners', 'doc_requests', 'vendors',
  'qbo_invoices', 'flexport_shipments', 'shipstation_labels',
  'stripe_payments', 'stripe_invoices', 'hubspot_contacts', 'hubspot_companies', 'hubspot_deals', 'gmail_outbox', 'customerio_events', 'audit_log',
  // PRD-09 / PRD-12: goods-receipt records against purchase orders
  'po_receipts',
  // PRD-11: AI usage tracking
  'ai_usage',
  // PRD-10: hospital surplus intake
  'surplus_submissions', 'surplus_lines',
  // PRD-07: vendor compliance evidence
  'vendor_evidence', 'product_compliance', 'compliance_events',
  // PRD-12: replenishment (run-rate model output + draft POs)
  'purchase_orders', 'vendor_bills', 'vendor_bill_variances', 'vendor_bill_approvals',
  // PRD-05: CEO morning brief history
  'daily_digests',
  // Brief §7: trade-data discovery (vendor/customer lead mining)
  'trade_records',
  // Cato-gap: no-EDI shortage-list intake (paste a backorder list, get matches)
  'shortage_requests',
  // PRD-06 / brief §2 #5: 1099 rep network (roster + computed commissions)
  'reps',
  // Brief §5: Google Calendar / Calendly meeting mirror
  'calendar_events',
  // Brief §8: surplus marketplace (buyer offers on published lots)
  'surplus_offers',
  // Brief §2 #5: Stripe Connect commission payouts to 1099 reps
  'rep_payouts',
  // PRD-17: generated PDF artifacts (quotes, invoices, POs, packing slips, certs)
  'documents',
  // PRD-20: webhook event bus (idempotency + retry + dead-letter)
  'webhook_events',
  // PRD-24: zero-touch fulfillment pipeline + backorders + returns
  'fulfillment_pipeline', 'backorders', 'rmas',
  // PRD-22: cached FX rates for multi-currency vendor sheets
  'exchange_rates',
  // PRD-14: per-tier SKU pricing + per-segment catalog visibility
  'tier_pricing', 'catalog_visibility',
  // PRD-04: Shopify headless commerce mirrors (orders + products)
  'shopify_orders', 'shopify_products',
  // Read-only historical evidence imported from the Shopify migration snapshot.
  'shopify_history_rows',
  // PRD-25: UniteWMS — append-only ledger + projection support tables
  'stock_movements', 'bins', 'lots', 'lot_tracking', 'reservations',
  'count_sessions', 'count_lines', 'transfers', 'transfer_lines', 'bundles',
  // PRD-26: customer order management (per-customer pricing, payment allowlist,
  // notifications, reorder lists, rep order-entry authority)
  'customer_contract_prices', 'volume_breaks', 'account_payment_methods', 'account_prices',
  'account_notification_recipients', 'reorder_lists', 'reorder_list_items',
  'rep_order_grants',
  // PRD-27: distributor consignment / 3PL (owner-tagged stock, scan provenance,
  // sell-through settlement, blind-ship identities, carrier accounts, markup,
  // customer-PO ingestion)
  'inventory_lots', 'distributor_products', 'scan_events', 'consignment_movements',
  'consignment_settlement_links', 'distributor_notifications', 'distributor_pickups', 'distributor_pickup_events',
  'distributor_ship_identities', 'distributor_documents', 'distributor_carrier_accounts',
  'shipping_markup_config', 'distributor_po_uploads', 'distributor_sku_map',
  // PRD-29 §4.1: customer-item ↔ Unite-SKU cross-reference DB (data moat),
  // fed by shortage-list uploads + customer-approved substitutes
  'cross_references',
  // Briefing §6: "no quote returned" feedback loop — every requested item
  // we couldn't quote is a demand signal, captured + worked, never dropped
  'quote_misses',
  // Founder walkthrough checkpoint: unified sourcing, normalized vendor offers,
  // and durable purchase-order communication/acknowledgment events.
  'sourcing_requests', 'vendor_offers', 'po_communications', 'recall_notice_drafts',
  'customerio_outbox', 'customerio_events',
  'quote_signer_challenges',
  // GUDID spec (Damon, Jul 10): DI assignment + capacity tracking per GS1
  // prefix, device GUDID records, and Model C labeler acknowledgments
  'gs1_prefixes', 'udi_records', 'labeler_acknowledgments',
];
