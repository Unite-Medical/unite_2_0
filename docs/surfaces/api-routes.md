# API routes

The 136 tracked non-underscore handlers under [`api/`](../../api/) are listed below. `api/_lib/` and `api/_data/` are implementation files and datasets, not public route entries. A route being registered does not mean its provider is configured or its action is enabled in every environment.

**Access shorthand:** warehouse = `admin`, `warehouse_manager`, `warehouse_operator`; staff = roles in [`staffWorkspace.js`](../../src/lib/staffWorkspace.js); buyer account/commerce context = signed session plus live profile and organization policy (see [auth and data flows](data-flows.md)). The table summarizes the boundary, not every action, state, ownership, origin or deployment check. Data/config lists are key direct references, not transitive dependency lists; a dash does not imply the handler has no dependencies. `DATABASE_URL` is shared by the Neon-backed handlers. See [Integrations](integrations.md) for provider configuration.

## account

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/account/addresses`](../../api/account/addresses.js) | POST | Update organization ship-to addresses | Buyer account | `addresses` |
| [`/api/account/bootstrap`](../../api/account/bootstrap.js) | GET | Read scoped buyer workspace tables | customer, distributor | `profiles`, `organizations`, `organization_users` |
| [`/api/account/customer-directory`](../../api/account/customer-directory.js) | GET | Read assigned customer directory | sales, sales_manager | — |
| [`/api/account/customers`](../../api/account/customers.js) | GET | Read staff customer workspace | admin, sales, sales_manager, customer_service | — |
| [`/api/account/legacy-orders`](../../api/account/legacy-orders.js) | GET | Read organization-matched historical orders | customer, distributor | `shopify_history_rows` |
| [`/api/account/payment-methods`](../../api/account/payment-methods.js) | GET/POST | List saved cards or begin Stripe setup | Buyer account | `STRIPE_SECRET_KEY` |
| [`/api/account/profile`](../../api/account/profile.js) | POST | Update buyer profile | customer, distributor | `profiles` |
| [`/api/account/tax-certificates`](../../api/account/tax-certificates.js) | GET/POST | List or submit tax certificates and evidence | customer, distributor, admin | `organization_users`, `tax_certificate_versions`, `BLOB_READ_WRITE_TOKEN` |
| [`/api/account/work`](../../api/account/work.js) | GET/POST | Read or update role-specific work board | Staff | `UNITE_JACOBE_EMAIL`, `UNITE_ASHLEY_EMAIL` |

## admin

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/admin/bi-pipeline`](../../api/admin/bi-pipeline.js) | GET/POST | Inspect or operate the BI ingestion pipeline | admin | `PUBLIC_APP_ORIGIN` |
| [`/api/admin/business-intelligence`](../../api/admin/business-intelligence.js) | GET/POST | Query or refresh BI reports | admin | `business_reports`, `PUBLIC_APP_ORIGIN`, `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_TOKEN_ENCRYPTION_KEY` |
| [`/api/admin/commerce-assistant`](../../api/admin/commerce-assistant.js) | POST/GET | Run Beckett sessions, polls, tools and files | admin | `commerce_agent_steps`, `commerce_agent_sessions`, `commerce_agent_cards`, `commerce_agent_requests`, `OPENAI_API_KEY`, `RESEND_API_KEY` |
| [`/api/admin/commerce-workspace`](../../api/admin/commerce-workspace.js) | GET/POST | Read or operate commerce review queues | admin | `UNITE_ENVIRONMENT`, `PUBLIC_APP_ORIGIN` |
| [`/api/admin/contract-prices`](../../api/admin/contract-prices.js) | POST | Write customer contract prices | admin, sales, sales_manager | `organizations`, `products`, `customer_contract_prices` |
| [`/api/admin/customer-activations`](../../api/admin/customer-activations.js) | POST | Manage customer activation links and notices | admin | `profiles`, `PUBLIC_SITE_URL` |
| [`/api/admin/customer-pilot`](../../api/admin/customer-pilot.js) | POST | Manage customer pilot readiness and access | admin | `staging_imports`, `profiles`, `organizations`, `UNITE_ENVIRONMENT`, `PUBLIC_APP_ORIGIN` |
| [`/api/admin/documents`](../../api/admin/documents.js) | GET/POST | List or manage packing/document records | admin | `tax_certificate_versions`, `organizations`, `tax_certificates`, `BLOB_READ_WRITE_TOKEN` |
| [`/api/admin/inquiries`](../../api/admin/inquiries.js) | GET/POST | Read or update public-inquiry triage | admin, sales, sales_manager | `public_inquiries`, `tasks`, `inquiry_notifications`, `UNITE_JACOBE_EMAIL` |
| [`/api/admin/inquiry-notification`](../../api/admin/inquiry-notification.js) | POST | Retry or deliver inquiry notifications | admin, sales, sales_manager | `public_inquiries`, `inquiry_notifications`, `UNITE_JACOBE_EMAIL` |
| [`/api/admin/inventory-evidence`](../../api/admin/inventory-evidence.js) | GET | Read inventory comparison and source evidence | admin | — |
| [`/api/admin/legacy-shopify-orders`](../../api/admin/legacy-shopify-orders.js) | POST | Review imported Shopify order records | admin | `legacy_shopify_migrations`, `UNITE_ENVIRONMENT` |
| [`/api/admin/notification-recipients`](../../api/admin/notification-recipients.js) | POST | Configure operational notification recipients | admin | `organizations`, `account_notification_recipients` |
| [`/api/admin/operations`](../../api/admin/operations.js) | GET/POST | Read and update operations desk | admin | — |
| [`/api/admin/order-approvals`](../../api/admin/order-approvals.js) | GET/POST | List and decide order approvals | GET staff; POST admin, finance (decision policy also applies) | `orders`, `order_items`, `accounting_jobs`, `audit_log` |
| [`/api/admin/order-detail`](../../api/admin/order-detail.js) | GET | Read order and related details | admin | `orders` |
| [`/api/admin/order-drafts`](../../api/admin/order-drafts.js) | GET/POST | List, price, save, submit or act on order drafts | admin, sales, sales_manager; action and customer scope | `orders`, `accounting_jobs`, `commerce_orders` |
| [`/api/admin/order-resume`](../../api/admin/order-resume.js) | POST | Resume eligible order processing | admin | `orders`, `order_items` |
| [`/api/admin/organization-merge`](../../api/admin/organization-merge.js) | GET/POST | Preview or perform organization merge | admin | `organizations` |
| [`/api/admin/organizations`](../../api/admin/organizations.js) | POST | Update organization/account records | admin | `organizations`, `profiles` |
| [`/api/admin/packing`](../../api/admin/packing.js) | GET/POST | List or resolve packing checkout reviews | admin | `checkout_reviews` |
| [`/api/admin/payment-methods`](../../api/admin/payment-methods.js) | POST | Manage organization payment grants | admin | `organizations`, `account_payment_methods` |
| [`/api/admin/prospects`](../../api/admin/prospects.js) | GET/POST | Search and enrich prospects; manage CRM records | admin | `prospect_excluded`, `prospect_lists`, `crm_leads`, `commerce_customers` |
| [`/api/admin/purchase-order-editor`](../../api/admin/purchase-order-editor.js) | GET/POST | Read and save supplier PO drafts | admin, sales, sales_manager | `purchase_orders`, `vendors`, `warehouses` |
| [`/api/admin/qbo-historical-match`](../../api/admin/qbo-historical-match.js) | GET/POST | Preview or apply legacy order-to-QBO matches | admin | `commerce_orders`, `profiles`, `VERCEL_PROJECT_ID`, `PUBLIC_APP_ORIGIN` |
| [`/api/admin/quote-delivery`](../../api/admin/quote-delivery.js) | GET/POST | Read delivery status or send/retry quotes | admin, sales, sales_manager | `quotes`, `addresses`, `organizations`, `quote_items` |
| [`/api/admin/quotes`](../../api/admin/quotes.js) | GET/POST | Read or manage the quote workspace | admin, sales, sales_manager | — |
| [`/api/admin/refund-reviews`](../../api/admin/refund-reviews.js) | GET | Read refund review records | admin, finance | `rmas`, `UNITE_ASHLEY_EMAIL` |
| [`/api/admin/rep-grants`](../../api/admin/rep-grants.js) | POST | Manage customer access grants for reps | admin | `profiles`, `rep_order_grants` |
| [`/api/admin/retention`](../../api/admin/retention.js) | GET/POST | Read or manage retention work | admin | `legal_holds` |
| [`/api/admin/robotics-sync`](../../api/admin/robotics-sync.js) | POST | Import Restore robotics signals and related CRM data | admin | — |
| [`/api/admin/roles`](../../api/admin/roles.js) | GET/POST | Read role assignments or update staff roles | admin | `profiles`, `activation_tokens` |
| [`/api/admin/shipment-plan`](../../api/admin/shipment-plan.js) | POST | Write order shipment splits | admin, sales, sales_manager, finance | `orders`, `reservations`, `order_items`, `UNITE_ASHLEY_EMAIL` |
| [`/api/admin/shopify-catchup`](../../api/admin/shopify-catchup.js) | GET/POST | Preview or apply Shopify catch-up imports | admin | `commerce_orders`, `commerce_customers`, `commerce_products`, `audit_log`, `SHOPIFY_API_VERSION`, `VERCEL_PROJECT_ID`, `PUBLIC_APP_ORIGIN` |
| [`/api/admin/staff-members`](../../api/admin/staff-members.js) | POST | Create/invite or update staff membership | admin | `profiles`, `registration_locks`, `PUBLIC_APP_ORIGIN` |
| [`/api/admin/tax-certificates`](../../api/admin/tax-certificates.js) | POST | Review customer tax certificates | admin | `tax_certificate_versions`, `tax_certificates` |
| [`/api/admin/test-data`](../../api/admin/test-data.js) | GET/POST | Inspect or manage test records | admin | `warehouses`, `UNITE_ENVIRONMENT`, `PUBLIC_APP_ORIGIN` |
| [`/api/admin/testing`](../../api/admin/testing.js) | GET/POST | Read or record staging checklist feedback | admin | `staging_feedback`, `staging_imports`, `UNITE_ENVIRONMENT` |
| [`/api/admin/welllink`](../../api/admin/welllink.js) | GET/POST | Manage WellLink program records and documents | admin, sales, sales_manager, finance, warehouse_operator, warehouse_manager | `welllink_tasks` |
| [`/api/admin/workspace-reset`](../../api/admin/workspace-reset.js) | GET/POST | Preview or run policy-limited workspace reset | admin | `workspace_resets`, `organizations`, `UNITE_ENVIRONMENT`, `PUBLIC_APP_ORIGIN` |

## ap

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/ap/settlement-payment`](../../api/ap/settlement-payment.js) | POST | Record a distributor settlement payment | admin, finance | `profiles`, `purchase_orders`, `consignment_movements` |
| [`/api/ap/vendor-bills`](../../api/ap/vendor-bills.js) | GET/POST | Read bill evidence or create QBO vendor bills | admin, finance | `consignment_movements`, `vendors`, `vendor_bills`, `purchase_orders`, `QBO_INVENTORY_ASSET_ACCOUNT_ID` |

## auth

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/auth/activate`](../../api/auth/activate.js) | POST | Redeem an activation token | Activation token | `activation_tokens`, `profiles`, `organization_users` |
| [`/api/auth/google/callback`](../../api/auth/google/callback.js) | GET callback | Exchange the authorization code for connector credentials | OAuth state and code | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| [`/api/auth/google/connect`](../../api/auth/google/connect.js) | GET | Start Gmail and Calendar OAuth | admin | `GOOGLE_CLIENT_ID` |
| [`/api/auth/mfa`](../../api/auth/mfa.js) | POST | Enroll or verify second factor during sign-in | MFA challenge | `profiles` |
| [`/api/auth/passkeys`](../../api/auth/passkeys.js) | GET/POST/DELETE | List, enroll, verify or remove WebAuthn/authenticator credentials | Session or sign-in challenge, by action | — |
| [`/api/auth/password-reset`](../../api/auth/password-reset.js) | POST | Start recovery or redeem a reset link | Public request; reset token to complete | `profiles`, `RESEND_API_KEY`, `UNITE_INQUIRY_FROM` |
| [`/api/auth/qbo/callback`](../../api/auth/qbo/callback.js) | GET | Exchange code and persist encrypted QBO credentials | admin + OAuth state and code | `QBO_TOKEN_ENCRYPTION_KEY`, `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_ENVIRONMENT` |
| [`/api/auth/qbo/connect`](../../api/auth/qbo/connect.js) | GET | Start QBO OAuth | admin | `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_TOKEN_ENCRYPTION_KEY` |
| [`/api/auth/qbo/disconnect`](../../api/auth/qbo/disconnect.js) | POST | Revoke the connection and update credential state | admin | `QBO_TOKEN_ENCRYPTION_KEY`, `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET` |
| [`/api/auth/register`](../../api/auth/register.js) | POST | Register an organization/profile | Public | `profiles`, `registration_locks`, `SESSION_SECRET` |
| [`/api/auth/role`](../../api/auth/role.js) | POST | Switch an active session to a granted role | Session; granted role | — |
| [`/api/auth/session`](../../api/auth/session.js) | GET/DELETE/POST | Get session, log in or log out | Public entry point; password and applicable MFA for login | `auth_login_limits`, `profiles`, `SESSION_SECRET` |

## catalog

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/catalog/pricing`](../../api/catalog/pricing.js) | POST | Project authoritative SKU pricing for an account | Buyer commerce context | — |

## customerio

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/customerio/outbox`](../../api/customerio/outbox.js) | GET/POST | Drain or administer messaging outbox | Cron bearer or admin; admin GET is status only | `customerio_outbox`, `gmail_outbox`, `customerio_events`, `system_health`, `CRON_SECRET`, `UNITE_ENVIRONMENT`, `CUSTOMERIO_APP_API_KEY` |

## db

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/db/sync`](../../api/db/sync.js) | GET/POST | Pull snapshot/deltas or write permitted rows | admin or sync token; server-owned tables restricted | `products`, `legal_holds`, `DB_SYNC_TOKEN` |

## distributor

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/distributor/orders`](../../api/distributor/orders.js) | POST | Place distributor order with stock ownership rules | Distributor commerce context | `orders` |
| [`/api/distributor/overview`](../../api/distributor/overview.js) | GET | Project owner-scoped inventory, orders and documents | distributor | `profiles`, `organizations`, `organization_users`, `orders` |
| [`/api/distributor/pickup-action`](../../api/distributor/pickup-action.js) | POST | Process pickup and custody transitions | admin, warehouse_manager, warehouse_operator | `profiles`, `distributor_pickups` |
| [`/api/distributor/pickups`](../../api/distributor/pickups.js) | POST | Request distributor pickup | distributor | `profiles`, `organizations`, `organization_users`, `orders` |
| [`/api/distributor/readiness`](../../api/distributor/readiness.js) | POST | Record distributor readiness checks | admin, warehouse_manager | `profiles`, `orders`, `tasks` |

## fin

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/fin/catalog`](../../api/fin/catalog.js) | GET | Return Fin-safe public catalog projection | Public | `UNITE_ENVIRONMENT` |
| [`/api/fin/customer-token`](../../api/fin/customer-token.js) | POST | Mint short-lived Fin credential for an account | Buyer session; feature/environment gate | `UNITE_FIN_CUSTOMER_ENABLED`, `SESSION_SECRET` |
| [`/api/fin/orders`](../../api/fin/orders.js) | GET | Read linked order status for Fin | Fin token; feature/environment gate and customer scope | `orders`, `order_items`, `shipments`, `UNITE_FIN_CUSTOMER_ENABLED`, `SESSION_SECRET`, `UNITE_ENVIRONMENT` |

## finance

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/finance/decisions`](../../api/finance/decisions.js) | GET/POST | Read or record finance decisions and release actions | admin, finance | — |
| [`/api/finance/payment-link`](../../api/finance/payment-link.js) | GET | Resolve an invoice payment URL | customer (own invoice), admin, finance | `invoices` |
| [`/api/finance/record-payment`](../../api/finance/record-payment.js) | GET/POST | Read payment work or reconcile manual receivables | admin, finance | `invoices`, `organizations`, `order_items`, `QBO_PAYMENT_SYNC_ENABLED` |

## Top level

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/health`](../../api/health.js) | Not gated | Return server and connector configuration status | Public | — |
| [`/api/proxy`](../../api/proxy.js) | Connector policy | Forward authorized requests to configured connector services | Live session, service role and method/path policy | — |

## hooks

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/hooks/calendly`](../../api/hooks/calendly.js) | POST | Receive scheduling events | Provider signature | `CALENDLY_WEBHOOK_SECRET` |
| [`/api/hooks/customerio`](../../api/hooks/customerio.js) | POST | Receive message-delivery status | Configured Basic auth or provider signature | `customerio_events`, `CUSTOMERIO_WEBHOOK_USERNAME`, `CUSTOMERIO_WEBHOOK_PASSWORD`, `CUSTOMERIO_WEBHOOK_SIGNING_SECRET` |
| [`/api/hooks/events`](../../api/hooks/events.js) | GET | Read webhook event log | admin | — |
| [`/api/hooks/fathom`](../../api/hooks/fathom.js) | POST | Receive meeting transcript events | Configured token or signature | `FATHOM_WEBHOOK_SECRET` |
| [`/api/hooks/flexport`](../../api/hooks/flexport.js) | POST | Receive freight events | Provider signature | `FLEXPORT_WEBHOOK_SECRET` |
| [`/api/hooks/qbo`](../../api/hooks/qbo.js) | POST | Receive QBO purchase-order changes | Provider signature | `QBO_PO_WEBHOOK_VERIFIER` |
| [`/api/hooks/restore`](../../api/hooks/restore.js) | POST | Receive Restore case snapshots/events | Provider signature | `RESTORE_WEBHOOK_SECRET` |
| [`/api/hooks/shipstation`](../../api/hooks/shipstation.js) | POST | Receive shipment notices and retrieve provider details | Configured webhook token | `SHIPSTATION_WEBHOOK_SECRET`, `SHIPSTATION_API_KEY`, `SHIPSTATION_API_SECRET` |
| [`/api/hooks/shopify`](../../api/hooks/shopify.js) | POST | Receive Shopify order/product events | Provider signature | `SHOPIFY_WEBHOOK_SECRET`, `SHOPIFY_CLIENT_SECRET`, `SHOPIFY_API_SECRET` |
| [`/api/hooks/stripe`](../../api/hooks/stripe.js) | POST | Receive payment/refund events | Provider signature | `orders`, `provider_events`, `provider_payment_identities`, `invoices`, `STRIPE_WEBHOOK_SECRET` |

## intercom

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/intercom/messenger-token`](../../api/intercom/messenger-token.js) | POST | Mint signed Messenger identity | Buyer account + live-environment gate | `INTERCOM_MESSENGER_SECRET` |

## internal

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/internal/bi-refresh`](../../api/internal/bi-refresh.js) | GET | Refresh BI data and reports | Cron bearer | `CRON_SECRET` |
| [`/api/internal/customer-migration`](../../api/internal/customer-migration.js) | GET/POST | Read migration status or import customer records | Migration token | `customer_migration_records`, `customer_migration_runs`, `UNITE_ENVIRONMENT`, `CUSTOMER_MIGRATION_TOKEN` |
| [`/api/internal/operations-refresh`](../../api/internal/operations-refresh.js) | GET | Refresh operations work and digest state | Cron bearer | `tasks`, `UNITE_ENVIRONMENT`, `CRON_SECRET`, `OPERATIONS_DIGEST_TEMPLATE_ID` |
| [`/api/internal/restore-savings-refresh`](../../api/internal/restore-savings-refresh.js) | GET | Refresh the public savings aggregate | Cron bearer | `CRON_SECRET`, `RESTORE_API_TOKEN` |
| [`/api/internal/shopify-history-import`](../../api/internal/shopify-history-import.js) | GET/POST | Read import stats or load historical Shopify rows | Snapshot export token and deployment-host gate | `shopify_history_rows`, `SHOPIFY_SNAPSHOT_EXPORT_TOKEN` |
| [`/api/internal/shopify-snapshot`](../../api/internal/shopify-snapshot.js) | GET | Export the scoped Shopify snapshot | Snapshot export token and deployment-host gate | `SHOPIFY_SNAPSHOT_EXPORT_TOKEN`, `SHOPIFY_API_VERSION` |
| [`/api/internal/staging-setup`](../../api/internal/staging-setup.js) | GET/POST | Read staging readiness or prepare staging activation | Staging-only setup token | `staging_setup_locks`, `staging_imports`, `shopify_history_rows`, `profiles`, `UNITE_ENVIRONMENT`, `STAGING_SETUP_TOKEN`, `PUBLIC_APP_ORIGIN` |

## metrics

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/metrics/savings`](../../api/metrics/savings.js) | GET | Read aggregate Restore savings | Public | — |

## orders

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/orders/allocate-owner`](../../api/orders/allocate-owner.js) | POST | Allocate order stock to an inventory owner | admin, sales, warehouse_manager | `orders`, `order_items` |
| [`/api/orders/estimate`](../../api/orders/estimate.js) | POST | Calculate authoritative checkout estimate | Buyer commerce context | `checkout_estimates` |
| [`/api/orders/handoff`](../../api/orders/handoff.js) | POST | Record physical shipment custody and stock movement | admin, warehouse_manager, warehouse_operator | `gmail_outbox` |
| [`/api/orders/label`](../../api/orders/label.js) | GET/POST | List ready shipments or create a carrier label | admin, warehouse_manager, warehouse_operator | `profiles`, `shipments`, `orders`, `order_items` |
| [`/api/orders/place`](../../api/orders/place.js) | POST | Place order and start payment or approval path | `customer` with commerce context and ordering authority | `orders`, `invoices`, `order_items`, `checkout_estimates` |
| [`/api/orders/shipments`](../../api/orders/shipments.js) | GET/POST | Read or advance split shipments | admin, finance, sales, sales_manager, warehouse_operator, warehouse_manager; action scoped | `UNITE_ASHLEY_EMAIL` |

## proxy

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/proxy/hts`](../../api/proxy/hts.js) | Not gated | Look up USITC tariff classification and rates | Public | — |

## public

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/public/inquiry`](../../api/public/inquiry.js) | POST | Submit and route a public inquiry | Public | `public_inquiries`, `UNITE_JACOBE_EMAIL` |

## qbo

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/qbo/company-info`](../../api/qbo/company-info.js) | GET | Read connected QBO company information | admin | — |
| [`/api/qbo/order-outbox`](../../api/qbo/order-outbox.js) | GET | Retry/account for eligible order-to-QBO writes | Cron bearer | `accounting_jobs`, `CRON_SECRET` |
| [`/api/qbo/payment-sync`](../../api/qbo/payment-sync.js) | GET | Reconcile QBO invoice payments | Cron bearer; feature gate | `CRON_SECRET`, `QBO_PAYMENT_SYNC_ENABLED` |
| [`/api/qbo/purchase-orders`](../../api/qbo/purchase-orders.js) | GET/POST | Read or sync QBO purchase-order data | admin | `qbo_po_transfers` |
| [`/api/qbo/receiving-import`](../../api/qbo/receiving-import.js) | GET/POST | Read/sync inbound QBO receiving work | GET cron bearer; POST admin | `webhook_events`, `QBO_PO_WEBHOOK_VERIFIER`, `CRON_SECRET` |

## quotes

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/quotes/acceptance`](../../api/quotes/acceptance.js) | GET/POST | Display or accept/decline issued quote and verify signer | Signed quote link; OTP for signing | `quotes`, `quote_items`, `profiles`, `quote_signer_challenges`, `QUOTE_OTP_SECRET`, `SESSION_SECRET` |
| [`/api/quotes/issue`](../../api/quotes/issue.js) | POST | Issue a versioned quote | admin, sales, sales_manager | `quote_items`, `gmail_outbox`, `QUOTE_LINK_SECRET`, `SESSION_SECRET`, `PUBLIC_APP_ORIGIN`, `PUBLIC_SITE_URL` |
| [`/api/quotes/quick`](../../api/quotes/quick.js) | POST | Build server-priced catalog quote | Public (business identity checks) or buyer commerce context | `pricing`, `customer_contract_prices`, `volume_breaks`, `quotes`, `QUOTE_LINK_SECRET`, `SESSION_SECRET` |
| [`/api/quotes/view`](../../api/quotes/view.js) | GET | Read an authorized quote projection | Session; view role and quote scope | `quotes`, `quote_items` |

## returns

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/returns/action`](../../api/returns/action.js) | POST | Review or advance return, receive stock or start refund | admin, finance, warehouse_manager, warehouse_operator, legacy warehouse role; action scoped | `rmas`, `lots`, `stock_movements`, `inventory_lots` |
| [`/api/returns/request`](../../api/returns/request.js) | POST | Request a return on an eligible order | Live session and order scope | `orders`, `order_items`, `rmas`, `organizations` |

## sourcing

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/sourcing/request`](../../api/sourcing/request.js) | POST | Submit a non-catalog sourcing request | Public or live session | `sourcing_requests` |

## staff

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/staff/order-workspace`](../../api/staff/order-workspace.js) | GET | Read staff order-entry data | admin, sales, sales_manager; customer scope | — |

## telemetry

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/telemetry/funnel`](../../api/telemetry/funnel.js) | GET/POST | Collect events or read funnel report | POST public; GET admin | `quote_funnel_events`, `SESSION_SECRET` |

## vendor

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/vendor/purchase-orders/action`](../../api/vendor/purchase-orders/action.js) | POST | Advance supplier PO operational state | admin, sourcing_manager, finance | `vendor_bills`, `vendor_bill_variances`, `purchase_orders` |
| [`/api/vendor/purchase-orders/draft`](../../api/vendor/purchase-orders/draft.js) | POST | Create supplier PO draft | admin, sourcing_manager | `vendor_offers`, `sourcing_requests`, `purchase_orders` |
| [`/api/vendor/purchase-orders/review`](../../api/vendor/purchase-orders/review.js) | POST/GET | Read or respond to a sent supplier PO | Vendor review token | `purchase_orders`, `po_communications` |
| [`/api/vendor/purchase-orders/send`](../../api/vendor/purchase-orders/send.js) | POST | Send or retry supplier PO review link | admin, sourcing_manager | `gmail_outbox`, `purchase_orders`, `VENDOR_PO_TOKEN_SECRET`, `SESSION_SECRET`, `PUBLIC_APP_ORIGIN`, `VERCEL_PROJECT_PRODUCTION_URL` |

## webhooks

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/webhooks/process`](../../api/webhooks/process.js) | GET/POST | Claim queued events and create manual review tasks | Cron bearer or admin; skipped in staging | `webhook_events`, `CRON_SECRET`, `UNITE_ENVIRONMENT` |

## welllink

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/welllink/requests`](../../api/welllink/requests.js) | GET/POST | Submit, read or review WellLink requests | Public submission; personal reads require session; reviews require capability | `welllink_requests` |

## wms

| Route → source | Methods | Purpose | Access | Rows / configuration |
| --- | --- | --- | --- | --- |
| [`/api/wms/barcodes/resolve`](../../api/wms/barcodes/resolve.js) | GET | Resolve warehouse scan identifiers | Warehouse | — |
| [`/api/wms/dock-exceptions`](../../api/wms/dock-exceptions.js) | POST | Record unknown-barcode receiving holds | Warehouse | `purchase_orders` |
| [`/api/wms/mobile`](../../api/wms/mobile.js) | GET/POST | Read warehouse mobile state and manage scans/evidence | Warehouse (action-specific policy) | `OPENAI_API_KEY` |
| [`/api/wms/movement`](../../api/wms/movement.js) | Not gated | Retired: directs writes to authoritative transitions (410) | None; no write | — |
| [`/api/wms/picks/scan`](../../api/wms/picks/scan.js) | POST | Record pick evidence without decrementing on-hand | Warehouse | `orders`, `order_items`, `reservations`, `lots` |
| [`/api/wms/receive`](../../api/wms/receive.js) | POST | Receive PO quantities into lots and inventory | Warehouse | `po_receipts`, `purchase_orders`, `products`, `receipt_locks` |
| [`/api/wms/reconcile`](../../api/wms/reconcile.js) | POST | Compare and optionally repair inventory drift | admin or sync token | `stock_movements`, `inventory` |
| [`/api/wms/reserve`](../../api/wms/reserve.js) | Not gated | Retired: directs reservations to order allocation (410) | None; no write | — |
| [`/api/wms/ship`](../../api/wms/ship.js) | Not gated | Retired: directs deductions to custody handoff (410) | None; no write | — |
| [`/api/wms/workstation`](../../api/wms/workstation.js) | GET | Read warehouse workstation projection | Warehouse | `profiles`, `purchase_orders`, `products`, `stock_movements` |

## Separate services (not counted in the 136)

| Service / source | Routes | Access and data |
| --- | --- | --- |
| [FastAPI forecasting sidecar](../../forecasting/app/main.py) | `GET /health`, `GET /forecast/{sku}`, `POST /forecast/run/{sku}`, `POST /forecast/run`; FastAPI schema/docs defaults | Forecasts and reorder points in its configured database; the FastAPI handlers do not themselves authorize the caller. The Unite Vercel proxy applies its own live session policy before forwarding. |
| [Private document scanner](../../scripts/document-scanner.mjs) | `POST /scan` | Configured scanner bearer; accepts document bytes for scanning and returns the result. |
