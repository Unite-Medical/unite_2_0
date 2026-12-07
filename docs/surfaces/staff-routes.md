# Staff and admin routes

Source of route registration: [`src/App.jsx`](../../src/App.jsx). **Admin** means [`RequireAdmin`](../../src/components/layout/RequireAdmin.jsx) checks the active `admin` role; the explicit role sets use [`RequireSession`](../../src/components/layout/RequireSession.jsx). A route guard is not permission to read or change a particular record. Check the [API index](api-routes.md) for server policy. The data column shows key direct page references and is not a complete query plan.

[Staff navigation](../../src/lib/staffWorkspace.js) sends operational roles to `/work` and builds shortcuts for sales/service, warehouse, finance, sourcing and admin. Shortcuts can depend on capabilities and do not cover every registered route. [Order-entry capabilities](../../src/lib/operationalAccess.js) and [customer scoping](../../api/_lib/operationalScope.js) apply separately to sales-order and purchasing work.

The `/quote/new` guard includes customer service, but its redirect target `/admin/quotes` does not. The wider gate on the redirect does not confer access to the target.

## Sales, reps and staff quoting

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/quote/engine` | Staff quote engine and pricing workbench | `sales`, `sales_manager`, `customer_service`, `admin` | [`src/pages/Quote.jsx`](../../src/pages/Quote.jsx) · `Quote` | `quotes` |
| `/quote/new` | Redirect → `/admin/quotes?new=1` | `sales`, `sales_manager`, `customer_service`, `admin` | [`src/App.jsx`](../../src/App.jsx) | — |
| `/quotes/:id/print` | Quote Print | `sales`, `sales_manager`, `customer_service`, `admin` | [`src/pages/QuotePrint.jsx`](../../src/pages/QuotePrint.jsx) · `QuotePrint` | `/api/quotes/view`, `quote_items` |
| `/rep` | Rep customer and quote workbench | `sales`, `sales_manager`, `customer_service`, `admin` | [`src/pages/RepPortal.jsx`](../../src/pages/RepPortal.jsx) · `RepPortal` | `/api/account/customers` |
| `/rep/customers` | Scoped customer directory | `sales`, `sales_manager` | [`src/pages/CustomerDirectory.jsx`](../../src/pages/CustomerDirectory.jsx) · `CustomerDirectory` | `/api/account/customer-directory` |
| `/sales/orders` | Sales Orders | `admin`, `sales`, `sales_manager` | [`src/pages/SalesOperations.jsx`](../../src/pages/SalesOperations.jsx) · `SalesOrders` | — |
| `/sales/orders/new` | Order Create | `admin`, `sales`, `sales_manager` | [`src/pages/admin/CommerceOrderCreate.jsx`](../../src/pages/admin/CommerceOrderCreate.jsx) · `CommerceOrderCreate` | `/api/admin/order-drafts` |
| `/sales/orders/:id` | Sales Orders | `admin`, `sales`, `sales_manager` | [`src/pages/SalesOperations.jsx`](../../src/pages/SalesOperations.jsx) · `SalesOrders` | — |
| `/sales/purchase-orders` | Sales Purchases | `admin`, `sales`, `sales_manager` | [`src/pages/SalesOperations.jsx`](../../src/pages/SalesOperations.jsx) · `SalesPurchases` | — |
| `/sales/purchase-orders/new` | Purchase Order Create | `admin`, `sales`, `sales_manager` | [`src/pages/admin/PurchaseOrderCreate.jsx`](../../src/pages/admin/PurchaseOrderCreate.jsx) · `PurchaseOrderCreate` | — |
| `/sales/purchase-orders/:id` | Purchase Order Create | `admin`, `sales`, `sales_manager` | [`src/pages/admin/PurchaseOrderCreate.jsx`](../../src/pages/admin/PurchaseOrderCreate.jsx) · `PurchaseOrderCreate` | — |

## Daily staff work

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/staff/welllink` | WellLink request queue and follow-up | `admin`, `sales`, `sales_manager`, `finance`, `warehouse_operator`, `warehouse_manager` | [`src/pages/admin/AdminWellLink.jsx`](../../src/pages/admin/AdminWellLink.jsx) · `AdminWellLink` | `/api/admin/welllink` |
| `/work/security` | Account authenticator and passkey controls | Session | [`src/pages/StaffSecurity.jsx`](../../src/pages/StaffSecurity.jsx) · `StaffSecurity` | — |
| `/work` | Role-specific queues, decisions and follow-ups | `admin`, `sales`, `sales_manager`, `customer_service`, `warehouse_operator`, `warehouse_manager`, `finance`, `sourcing`, `sourcing_manager` | [`src/pages/StaffWork.jsx`](../../src/pages/StaffWork.jsx) · `StaffWork` | `/api/orders/handoff`, `/api/account/work` |
| `/staff/order-approvals` | Staff approval queue; decisions further restricted by API | `admin`, `sales`, `sales_manager`, `customer_service`, `warehouse_operator`, `warehouse_manager`, `finance`, `sourcing`, `sourcing_manager` | [`src/pages/admin/OrderApprovals.jsx`](../../src/pages/admin/OrderApprovals.jsx) · `OrderApprovals` | `/api/admin/order-approvals` |
| `/staff/inquiries` | Public inquiry triage and response | `admin`, `sales`, `sales_manager` | [`src/pages/admin/AdminInquiries.jsx`](../../src/pages/admin/AdminInquiries.jsx) · `AdminInquiries` | `/api/admin/robotics-sync`, `/api/admin/inquiries` |
| `/staff/shipments` | Split shipment work and handoffs | `admin`, `finance`, `sales`, `sales_manager`, `warehouse_manager`, `warehouse_operator` | [`src/pages/admin/StaffShipments.jsx`](../../src/pages/admin/StaffShipments.jsx) · `StaffShipments` | `/api/orders/shipments` |

## Warehouse

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/warehouse/labels` | Ready-to-ship and label workflow | `admin`, `warehouse_manager`, `warehouse_operator` | [`src/pages/admin/WarehouseLabels.jsx`](../../src/pages/admin/WarehouseLabels.jsx) · `WarehouseLabels` | `/api/orders/label` |
| `/warehouse` | Warehouse mobile scan, evidence and dock actions | `admin`, `warehouse_manager`, `warehouse_operator` | [`src/pages/WarehouseMobile.jsx`](../../src/pages/WarehouseMobile.jsx) · `WarehouseMobile` | `/api/wms/mobile` |

## Admin and operational workspaces

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/admin/packing` | Packing workflow and documents | Admin | [`src/pages/admin/AdminPacking.jsx`](../../src/pages/admin/AdminPacking.jsx) · `AdminPacking` | `/api/admin/packing` |
| `/admin/documents` | Documents | Admin | [`src/pages/admin/AdminDocuments.jsx`](../../src/pages/admin/AdminDocuments.jsx) · `AdminDocuments` | `/api/admin/documents`, `/api/admin/tax-certificates`, `/api/admin/retention` |
| `/admin/desk` | Operations desk, daily issues and ownership | Admin | [`src/pages/admin/AdminDesk.jsx`](../../src/pages/admin/AdminDesk.jsx) · `AdminDesk` | `/api/admin/operations` |
| `/admin/launch` | Launch readiness and rollout checks | Admin | [`src/pages/admin/AdminLaunch.jsx`](../../src/pages/admin/AdminLaunch.jsx) · `AdminLaunch` | `/api/admin/customer-activations`, `/api/admin/legacy-shopify-orders`, `profiles` |
| `/admin/testing` | Staging checklist and feedback | Admin | [`src/pages/admin/AdminTesting.jsx`](../../src/pages/admin/AdminTesting.jsx) · `AdminTesting` | `/api/admin/testing` |
| `/admin` | Admin overview | Admin | [`src/pages/admin/AdminOverview.jsx`](../../src/pages/admin/AdminOverview.jsx) · `AdminOverview` | — |
| `/admin/advanced-bi` | BI reports, connectors and refresh status | Admin | [`src/pages/admin/AdvancedBI.jsx`](../../src/pages/admin/AdvancedBI.jsx) · `AdvancedBI` | `/api/admin/business-intelligence`, `/api/auth/qbo/connect` |
| `/admin/analytics` | Analytics and conversion funnel | Admin | [`src/pages/admin/AdminAnalytics.jsx`](../../src/pages/admin/AdminAnalytics.jsx) · `AdminAnalytics` | `orders`, `products`, `order_items` |
| `/admin/inventory` | Inventory position and evidence | Admin | [`src/pages/admin/AdminInventory.jsx`](../../src/pages/admin/AdminInventory.jsx) · `AdminInventory` | `products`, `inventory`, `warehouses`, `lots` |
| `/admin/crm` | Prospect pipeline and CRM workspace | Admin | [`src/pages/admin/CommerceProspects.jsx`](../../src/pages/admin/CommerceProspects.jsx) · `CommerceProspects` | — |
| `/admin/crm/legacy` | Legacy CRM board | Admin | [`src/pages/admin/AdminCRM.jsx`](../../src/pages/admin/AdminCRM.jsx) · `AdminCRM` | `leads`, `organizations`, `activities` |
| `/admin/leads` | Prospect search and enrichment | Admin | [`src/pages/admin/CommerceProspects.jsx`](../../src/pages/admin/CommerceProspects.jsx) · `CommerceProspects` | — |
| `/admin/crm/hubspot` | HubSpot CRM view | Admin | [`src/pages/admin/AdminHubSpot.jsx`](../../src/pages/admin/AdminHubSpot.jsx) · `AdminHubSpot` | `hubspot_contacts`, `hubspot_companies`, `hubspot_deals` |
| `/admin/reps` | Reps | Admin | [`src/pages/admin/AdminReps.jsx`](../../src/pages/admin/AdminReps.jsx) · `AdminReps` | `reps`, `orders`, `activities`, `calendar_events`, `rep_payouts` |
| `/admin/customers` | Customers | Admin | [`src/pages/admin/CommerceCustomers.jsx`](../../src/pages/admin/CommerceCustomers.jsx) · `AdminCustomers` | — |
| `/admin/customers/:id` | Customers | Admin | [`src/pages/admin/CommerceCustomers.jsx`](../../src/pages/admin/CommerceCustomers.jsx) · `AdminCustomers` | — |
| `/admin/customer-operations` | Older customer operations workspace | Admin | [`src/pages/admin/AdminCustomers.jsx`](../../src/pages/admin/AdminCustomers.jsx) · `LegacyAdminCustomers` | `profiles`, `organizations`, `reps`, `orders`, `addresses` |
| `/admin/pricing` | Customer pricing schedules | Admin | [`src/pages/admin/CommercePricing.jsx`](../../src/pages/admin/CommercePricing.jsx) · `CommercePricing` | — |
| `/admin/pricing/:id` | Selected pricing schedule | Admin | [`src/pages/admin/CommercePricing.jsx`](../../src/pages/admin/CommercePricing.jsx) · `CommercePricing` | — |
| `/admin/data-review` | Commerce source and data review | Admin | [`src/pages/admin/CommercePricing.jsx`](../../src/pages/admin/CommercePricing.jsx) · `CommerceDataReview` | — |
| `/admin/catalog-review` | Catalog and sellability review | Admin | [`src/pages/admin/CommercePricing.jsx`](../../src/pages/admin/CommercePricing.jsx) · `CommerceCatalogReview` | — |
| `/admin/team` | Team | Admin | [`src/pages/admin/AdminTeam.jsx`](../../src/pages/admin/AdminTeam.jsx) · `AdminTeam` | `profiles`, `rep_order_grants`, `audit_log` |
| `/admin/consignment` | Consignment | Admin | [`src/pages/admin/AdminConsignment.jsx`](../../src/pages/admin/AdminConsignment.jsx) · `AdminConsignment` | `organizations`, `distributor_products`, `inventory_lots`, `consignment_movements`, `purchase_orders` |
| `/admin/shopify-history` | Legacy Shopify order history and review | Admin | [`src/pages/admin/AdminShopifyHistory.jsx`](../../src/pages/admin/AdminShopifyHistory.jsx) · `AdminShopifyHistory` | `shopify_history_rows` |
| `/admin/inventory/barcodes` | Barcode mapping and exceptions | Admin | [`src/pages/admin/AdminBarcodes.jsx`](../../src/pages/admin/AdminBarcodes.jsx) · `AdminBarcodes` | — |
| `/admin/quotes` | Quotes | `admin`, `sales`, `sales_manager` | [`src/pages/admin/AdminQuotes.jsx`](../../src/pages/admin/AdminQuotes.jsx) · `AdminQuotes` | `/api/admin/quotes`, `/api/quotes/issue` |
| `/admin/sourcing` | Sourcing | Admin | [`src/pages/admin/AdminSourcing.jsx`](../../src/pages/admin/AdminSourcing.jsx) · `AdminSourcing` | `sourcing_requests`, `vendor_offers` |
| `/admin/orders` | Commerce order register | Admin | [`src/pages/admin/CommerceOrders.jsx`](../../src/pages/admin/CommerceOrders.jsx) · `CommerceOrders` | — |
| `/admin/chat` | Ask Beckett, commerce assistant and shared canvas | Admin | [`src/pages/admin/CommerceChat.jsx`](../../src/pages/admin/CommerceChat.jsx) · `CommerceChat` | — |
| `/admin/orders/new` | Order Create | Admin | [`src/pages/admin/CommerceOrderCreate.jsx`](../../src/pages/admin/CommerceOrderCreate.jsx) · `CommerceOrderCreate` | `/api/admin/order-drafts` |
| `/admin/orders/:id` | Commerce order detail | Admin | [`src/pages/admin/CommerceOrders.jsx`](../../src/pages/admin/CommerceOrders.jsx) · `CommerceOrders` | — |
| `/admin/order-operations` | Older order operations and lifecycle actions | Admin | [`src/pages/admin/AdminOrders.jsx`](../../src/pages/admin/AdminOrders.jsx) · `AdminOrders` | `orders`, `order_items` |
| `/admin/cms` | CMS | Admin | [`src/pages/admin/AdminCMS.jsx`](../../src/pages/admin/AdminCMS.jsx) · `AdminCMS` | `cms_pages`, `blog_posts`, `banners` |
| `/admin/vendors` | Vendor review and approval | Admin | [`src/pages/admin/AdminVendorApproval.jsx`](../../src/pages/admin/AdminVendorApproval.jsx) · `AdminVendorApproval` | `vendors` |
| `/admin/products` | Catalog and sellability review | Admin | [`src/pages/admin/CommercePricing.jsx`](../../src/pages/admin/CommercePricing.jsx) · `CommerceCatalogReview` | — |
| `/admin/product-operations` | Older product operations workspace | Admin | [`src/pages/admin/AdminProducts.jsx`](../../src/pages/admin/AdminProducts.jsx) · `AdminProducts` | `products`, `inventory` |
| `/admin/products/new` | Create a product | Admin | [`src/pages/admin/AdminProductEdit.jsx`](../../src/pages/admin/AdminProductEdit.jsx) · `AdminProductEdit` | `products`, `inventory`, `order_items` |
| `/admin/products/edit/:sku` | Edit a product by SKU | Admin | [`src/pages/admin/AdminProductEdit.jsx`](../../src/pages/admin/AdminProductEdit.jsx) · `AdminProductEdit` | `products`, `inventory`, `order_items` |
| `/admin/test-data` | Test Data | Admin | [`src/pages/admin/AdminTestData.jsx`](../../src/pages/admin/AdminTestData.jsx) · `AdminTestData` | `/api/admin/test-data` |
| `/admin/workspace-reset` | Workspace Reset | Admin | [`src/pages/admin/AdminWorkspaceReset.jsx`](../../src/pages/admin/AdminWorkspaceReset.jsx) · `AdminWorkspaceReset` | `/api/admin/workspace-reset` |
| `/admin/settings` | Settings | Admin | [`src/pages/admin/AdminSettings.jsx`](../../src/pages/admin/AdminSettings.jsx) · `AdminSettings` | — |
| `/admin/integrations` | Integrations | Admin | [`src/pages/admin/AdminIntegrations.jsx`](../../src/pages/admin/AdminIntegrations.jsx) · `AdminIntegrations` | `/api/qbo/company-info`, `/api/auth/qbo/connect`, `/api/auth/google/connect`, `audit_log` |
| `/admin/integrations/ai` | AI service controls | Admin | [`src/pages/admin/AdminAI.jsx`](../../src/pages/admin/AdminAI.jsx) · `AdminAI` | `ai_usage` |
| `/admin/settings/margin` | Margin Policy | Admin | [`src/pages/admin/AdminMarginPolicy.jsx`](../../src/pages/admin/AdminMarginPolicy.jsx) · `AdminMarginPolicy` | — |
| `/admin/surplus` | Inquiries workspace alias | `admin`, `sales`, `sales_manager` | [`src/pages/admin/AdminInquiries.jsx`](../../src/pages/admin/AdminInquiries.jsx) · `AdminInquiries` | `/api/admin/robotics-sync`, `/api/admin/inquiries` |
| `/admin/products/onboard` | Product research, evidence and onboarding | Admin | [`src/pages/admin/AdminProductOnboard.jsx`](../../src/pages/admin/AdminProductOnboard.jsx) · `AdminProductOnboard` | — |
| `/admin/replenishment` | Replenishment | Admin | [`src/pages/admin/AdminReplenishment.jsx`](../../src/pages/admin/AdminReplenishment.jsx) · `AdminReplenishment` | `inventory`, `orders`, `purchase_orders`, `products` |
| `/admin/purchase-orders/:id/print` | Purchase Order Print | Admin | [`src/pages/admin/PurchaseOrderPrint.jsx`](../../src/pages/admin/PurchaseOrderPrint.jsx) · `PurchaseOrderPrint` | — |
| `/admin/digest` | Operations digest view | Admin | [`src/pages/admin/AdminDigest.jsx`](../../src/pages/admin/AdminDigest.jsx) · `AdminDigest` | `daily_digests` |
| `/admin/decisions` | Financial approvals and Net-30 release | `admin`, `finance` | [`src/pages/admin/AdminDecisions.jsx`](../../src/pages/admin/AdminDecisions.jsx) · `AdminDecisions` | `/api/finance/decisions` |
| `/admin/refund-reviews` | Refund review queue | `admin`, `finance` | [`src/pages/admin/AdminRefundReviews.jsx`](../../src/pages/admin/AdminRefundReviews.jsx) · `AdminRefundReviews` | `/api/returns/action`, `/api/admin/refund-reviews` |
| `/admin/finance` | Receivables, payables and accounting review | `admin`, `finance` | [`src/pages/admin/AdminFinance.jsx`](../../src/pages/admin/AdminFinance.jsx) · `AdminFinance` | `/api/finance/record-payment` |
| `/admin/discovery` | Sourcing and supplier discovery | Admin | [`src/pages/admin/AdminDiscovery.jsx`](../../src/pages/admin/AdminDiscovery.jsx) · `AdminDiscovery` | `vendors`, `leads`, `audit_log` |
| `/admin/compliance` | Compliance | Admin | [`src/pages/admin/AdminCompliance.jsx`](../../src/pages/admin/AdminCompliance.jsx) · `AdminCompliance` | `compliance_events`, `vendors`, `products`, `audit_log`, `recall_notice_drafts` |
| `/admin/udi` | UDI labeling and device identifiers | Admin | [`src/pages/admin/AdminUdi.jsx`](../../src/pages/admin/AdminUdi.jsx) · `AdminUdi` | `udi_records`, `labeler_acknowledgments` |
| `/admin/fulfillment` | Picking, packing and shipping | Admin | [`src/pages/admin/AdminFulfillment.jsx`](../../src/pages/admin/AdminFulfillment.jsx) · `AdminFulfillment` | `/api/orders/label`, `/api/wms/picks/scan`, `/api/orders/handoff`, `/api/orders/allocate-owner`, `/api/distributor/readiness` |
| `/admin/purchase-orders/new` | Purchase Order Create | Admin | [`src/pages/admin/PurchaseOrderCreate.jsx`](../../src/pages/admin/PurchaseOrderCreate.jsx) · `PurchaseOrderCreate` | — |
| `/admin/purchase-orders/:id` | Purchase Order Create | Admin | [`src/pages/admin/PurchaseOrderCreate.jsx`](../../src/pages/admin/PurchaseOrderCreate.jsx) · `PurchaseOrderCreate` | — |
| `/admin/purchase-orders` | Purchase Orders | Admin | [`src/pages/admin/AdminPurchaseOrders.jsx`](../../src/pages/admin/AdminPurchaseOrders.jsx) · `AdminPurchaseOrders` | `/api/vendor/purchase-orders/send`, `purchase_orders` |
| `/admin/inventory/receive` | Receive supplier shipments | `admin`, `warehouse_manager`, `warehouse_operator` | [`src/pages/admin/AdminReceiving.jsx`](../../src/pages/admin/AdminReceiving.jsx) · `AdminReceiving` | `/api/wms/barcodes/resolve`, `/api/wms/dock-exceptions`, `purchase_orders`, `products`, `stock_movements` |
| `/admin/inventory/lots` | Lot, expiry and stock detail | Admin | [`src/pages/admin/AdminLots.jsx`](../../src/pages/admin/AdminLots.jsx) · `AdminLots` | `warehouses`, `lots`, `organizations` |
| `/admin/inventory/count` | Stock counts and adjustments | Admin | [`src/pages/admin/AdminCount.jsx`](../../src/pages/admin/AdminCount.jsx) · `AdminCount` | — |
| `/admin/inventory/transfers` | Inventory transfer workflow | Admin | [`src/pages/admin/AdminTransfers.jsx`](../../src/pages/admin/AdminTransfers.jsx) · `AdminTransfers` | — |
| `/admin/webhooks` | Webhook event and processing view | Admin | [`src/pages/admin/AdminWebhooks.jsx`](../../src/pages/admin/AdminWebhooks.jsx) · `AdminWebhooks` | `/api/qbo/receiving-import`, `webhook_events` |
