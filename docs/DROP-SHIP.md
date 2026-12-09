# Vendor drop-ship orders

A drop-ship order ships from a supplier straight to the customer. It never reserves warehouse stock and never enters Darren's receiving queue.

## Flow

1. **Jacobe creates the order** and checks **Drop-ship from a supplier**. After submitting, he lands on **Drop-ship orders → the order** (`/staff/drop-ship/:orderId`).
2. **Set up the PO**: upload the customer's PO (PDF/PNG/JPG, private storage, never shown to the supplier), pick the supplier (suggested from past POs and product defaults, with last cost), enter the cost of goods for every line, confirm the ship-to (defaults to the order address, editable for other locations) and edit the packing slip. **Save and send for approval**.
3. **Damon or Ashley approves** (`ORDER_APPROVER_EMAILS` plus Damon). Approval is a single conditional update from `draft` to `approved`, so the first approval wins and the PO leaves everyone's queue. If the customer order is still pending, the same button approves the order first.
4. **On approval** the PO is created in QuickBooks (ships to the customer, blind-ship memo, `PrivateNote` links the Unite order), QuickBooks emails it to the supplier, then Unite emails the supplier the blind-ship instructions and a secure tracking link. "Email from Unite only" skips QuickBooks. Failures stay on the PO with **Retry sending**; retries reuse the QuickBooks `requestid`.
5. **Supplier enters tracking** on the link (carrier, tracking or PRO number, package/master/freight). They can come back to add master tracking or more boxes. They also download the packing slip there.
6. **First tracking number** marks the order shipped, records a shipment, queues the customer "order shipped" email (Customer.io outbox) and the Intercom `order-shipped` event. Each added number sends its own notice. Customer emails name Unite Medical only: carrier, tracking number and link. Never the supplier, supplier SKU or cost.
7. **Follow-up**: hourly cron `/api/internal/drop-ship-follow-up` emails the supplier a reminder after 2 business days without tracking, then opens a task and a **Tracking follow-up** item on Today after 3.

## POs already sent from QuickBooks

Set up the order and PO as above, then use **Already sent this PO from QuickBooks?** with the QuickBooks PO number. Nothing new is created in QuickBooks. The supplier gets the tracking link by email. QuickBooks-emailed POs that ship anywhere other than Trae Lane are still skipped by the receiving import.

## Data

- Order: `orders.fulfillment_mode = 'vendor_drop_ship'`, `drop_ship_po_id` once shipped.
- PO: `purchase_orders` with `po_type = 'drop_ship'`, `id = po_ds_<hash(order id)>` (one per order), `ship_to`, `line_items[].cost/sell_price/supplier_sku`, `packing_slip`, `customer_po_file`, `qbo`, `shipments[]`, `approved_by*`.
- Statuses: `draft → approved → sent → shipped`, or `cancelled`.

## Guards

- `releasePaidOrder` returns `vendor_drop_ship` without reserving stock; Stripe and credit-terms checkout skip label creation.
- Receiving (`/api/wms/receive`, workstation, Receiving page) and the generic PO approve/send endpoints reject `drop_ship` POs.
- The supplier view (`sanitizeDropShipPoForVendor`) omits the customer order, customer PO, file and sell prices. The packing slip never shows prices or the supplier.

## Setup notes

- Supplier records need an email. QuickBooks delivery needs the supplier to match a QuickBooks vendor (`qbo_vendor_id` or exact display name) and each SKU to match a QuickBooks item (`qbo_item_id`, item SKU or item name). Approval is blocked with the exact fix when a mapping is missing.
- Supplier emails use Customer.io trigger `supplier_purchase_order`; customer emails use `order_shipped`.
