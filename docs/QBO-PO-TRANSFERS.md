# Purchase order transfers

## Receiving purchase orders emailed from QuickBooks

Ashley creates and emails the vendor PO in QuickBooks. The Intuit PurchaseOrder Emailed notification queues a read of the PO from the connected company. The five-minute worker adds the verified open PO to Darren's receiving queue under its QuickBooks PO number. The import records what was ordered. Darren's usual receipt records what physically arrived. The import never sends a vendor email or posts to QuickBooks or inventory.

The import routes shipments addressed to the Unite Medical warehouse at 1487 Trae Lane, Lithia Springs, GA 30122. It matches each line to an existing warehouse SKU using the company-specific QuickBooks item mapping or the item's exact QuickBooks SKU. Drop-ship orders do not enter the warehouse queue; link them to the customer order on **Drop-ship orders** (see `DROP-SHIP.md`). Missing mappings, unsupported lines or currency, and conflicts with a previously copied PO appear in **Admin → Webhooks**. After correcting the issue, use **Replay** there to queue the same event without resending the PO to the vendor. The import deduplicates by QuickBooks company and PO ID. A revised PO emailed again can update an unreceived PO. Revisions that conflict with an existing receipt place the PO on hold for review.

### Staging review

Use an Intuit Development sandbox connected to the isolated staging database with a sandbox supplier that emails only a controlled test inbox. Configure the sandbox webhook at `https://staging.unitemedical.net/api/hooks/qbo` for **PurchaseOrder → Emailed**, put its verifier in the staging project's `QBO_PO_WEBHOOK_VERIFIER`, and verify Vercel can authorize the worker with `CRON_SECRET`. Keep the production verifier and subscription disabled pending Alex's approval. The deployed callback accepts Intuit's CloudEvents payload.

1. Save a new sandbox vendor PO to the warehouse address with a mapped stock SKU. Check that its number is absent from the receiving queue.
2. Send the PO once from QuickBooks to the test inbox. After the worker runs, verify the original PO number, supplier, SKU and quantity in Darren's receiving queue. Confirm a single vendor message, one Unite PO, and no stock movement before receiving.
3. Repeat delivery of the webhook or replay an import after resolving an exception. Verify there is still one Unite PO and no second vendor message.
4. Record a partial receipt in staging. Verify the remaining quantity and the receipt history, and confirm a resent revision with changed quantities is held for review.

## Manual review and transfers

The Purchase orders page provides an admin-only server endpoint for browsing QBO purchase orders, loading one for review, saving a reviewed Unite draft, and creating or updating a QBO PO after a separate preview and confirmation.

The existing OAuth flow requests `com.intuit.quickbooks.accounting`; no additional PO scope is needed. Production credentials and company authorization must be configured before live API calls work.

File imports accept CSV and XLSX line tables with `sku,description,quantity,unit_cost,qbo_item_id` columns. One file represents one PO. Header fields are reviewed separately. Searchable PDFs are extracted locally as reference text; the operator enters and reviews the lines. Scanned PDFs require OCR outside this flow. Original files are not stored; reviewed fields and extracted text are retained in the draft. Imports do not receive stock, post bills, or send supplier emails.

Current transfer scope is USD item-based POs. Existing QBO orders must be open, unlinked, and without tax adjustments. Updates preserve line metadata, require the current SyncToken, and keep the same item mapping and line count. More complex changes remain in QuickBooks. Vendor and item IDs must be mapped to active records in the connected company; items need an expense account. Never default those references to ID 1.

Preview snapshots are stored in `qbo_po_transfers`. An immutable posting claim and a separate company/target lock prevent repeated or concurrent submissions. Create locks use the document number; update locks use QBO ID and SyncToken. QBO receives a deterministic requestid as an additional deduplication measure. A request with an ambiguous outcome remains blocked for operator reconciliation; do not delete its lock or recreate it without checking QuickBooks. Completed operations replay their saved result. Previews expire after 30 minutes.

Validation: unit tests cover amount/date/reference checks, unsupported/linked QBO transactions, preservation of line metadata, request routes and IDs, provider errors, and CSV quoting/numeric validation. Live sandbox authorization, provider contract checks, and accounting reconciliation remain required before enabling production use. No live POs were written during implementation.
