# Integrations

This catalog describes **connections in code**, not production connection health. Most are environment-, role-, or action-gated. Configuration below lists variable names only, not values. See [private runtime configuration](../PRIVATE_RUNTIME_CONFIGURATION.md) for where private data and credentials belong.

The shared [connector registry](../../api/_lib/services.js) routes configured REST services through [`/api/proxy/:path*`](../../api/proxy.js). The proxy uses a live session and [service policies](../../api/_lib/rowStore.js); dedicated routes implement higher-level writes. Some [browser wrappers](../../src/lib/external/) have fallback behavior, so a rendered UI is not proof of an upstream connection.

## Commerce, warehouse and operations

| Integration | Source and data flow | Configuration (key names) |
| --- | --- | --- |
| Neon/Postgres | [`db/sync`](../../api/db/sync.js), [`migrate.mjs`](../../scripts/migrate.mjs): operational JSONB in `um_rows`, scoped reads in the domain handlers; also backs BI, jobs and auth | `DATABASE_URL`, `DB_SYNC_TOKEN` |
| Vercel routing, functions and Cron | [`vercel.json`](../../vercel.json), [`prerender.mjs`](../../scripts/prerender.mjs): static storefront output, workspace rewrites, APIs and scheduled refresh/outbox calls | `CRON_SECRET`, `UNITE_ENVIRONMENT`, `VITE_UNITE_ENVIRONMENT`, `VERCEL_PROJECT_PRODUCTION_URL` |
| Vercel Blob | [Tax evidence](../../api/account/tax-certificates.js), [WellLink storage](../../api/_lib/welllinkStorage.js), [assistant files](../../api/_lib/commerceAgentFiles.js): private uploads and gated retrieval | `BLOB_READ_WRITE_TOKEN` |
| Stripe | [Payment flow](../../api/_lib/stripeOrders.js), [webhook](../../api/hooks/stripe.js), [saved cards](../../api/account/payment-methods.js), [assistant MCP](../../api/_lib/commerceAgentStripe.js): payment and refund state, hosted setup/checkout, BI reads and assistant reads via distinct credentials | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_AGENT_API_KEY` |
| QuickBooks Online (QBO) | [OAuth/tokens](../../api/_lib/qboTokens.js), [order accounting](../../api/_lib/orderAccounting.js), [QBO handlers](../../api/qbo/), [PO webhook](../../api/hooks/qbo.js): invoices, purchase orders, vendor bills, payment and receipt reconciliation | `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_ENVIRONMENT`, `QBO_TOKEN_ENCRYPTION_KEY`, `QBO_PAYMENT_SYNC_ENABLED`, `QBO_INVENTORY_ASSET_ACCOUNT_ID`, `QBO_PO_WEBHOOK_VERIFIER` |
| ShipStation | [Shipping and labels](../../api/_lib/orderShipping.js), [shipment notice](../../api/hooks/shipstation.js), [assistant reads](../../api/_lib/commerceAgentShipstation.js), [BI](../../api/_lib/biSources.js): rates/labels, shipment evidence, store-scoped BI | `SHIPSTATION_API_KEY`, `SHIPSTATION_API_SECRET`, `SHIPSTATION_WEBHOOK_SECRET`, `SHIPSTATION_STORE_ID` |
| Shopify | [Catch-up](../../api/admin/shopify-catchup.js), [webhook](../../api/hooks/shopify.js), [historical import](../../api/internal/shopify-history-import.js), [assistant](../../api/_lib/commerceAgentShopify.js): admin source data, history, BI, and storefront catalog/policy via Shopify MCP/UCP | `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_ADMIN_TOKEN` or `SHOPIFY_CLIENT_ID` / `SHOPIFY_CLIENT_SECRET`, `SHOPIFY_API_VERSION`, `SHOPIFY_WEBHOOK_SECRET`, `SHOPIFY_SNAPSHOT_EXPORT_TOKEN` |
| Flexport | [Browser adapter](../../src/lib/external/flexport.js), [assistant freight visibility](../../api/_lib/commerceAgentFlexport.js), [webhook](../../api/hooks/flexport.js): freight status/evidence; shared proxy reads only | `FLEXPORT_API_KEY` or `FLEXPORT_CLIENT_ID` / `FLEXPORT_CLIENT_SECRET`, `FLEXPORT_WEBHOOK_SECRET` |
| Cin7 Core | [Browser adapter](../../src/lib/external/cin7.js) and shared registry: optional inventory connector; not the checkout inventory authority | `CIN7_ACCOUNT_ID`, `CIN7_APPLICATION_KEY` |
| Restore Robotics | [Feed](../../api/_lib/restoreFeed.js), [webhook](../../api/hooks/restore.js), [savings refresh](../../api/internal/restore-savings-refresh.js), [robotics sync](../../api/admin/robotics-sync.js): case snapshots, public aggregate savings and robotics inquiry workflows | `RESTORE_API_TOKEN`, `RESTORE_WEBHOOK_SECRET` |
| WellLink | [Public intake](../../api/welllink/requests.js), [staff handler](../../api/admin/welllink.js), [seed/import support](../../api/_lib/welllink.js): program requests, leads, tasks and private documents | `WELLLINK_SOURCE_JSON`, `BLOB_READ_WRITE_TOKEN` |
| Prophet forecasting sidecar | [FastAPI service](../../forecasting/app/main.py), [DB adapter](../../forecasting/app/db.py), [browser wrapper](../../src/lib/external/forecast.js): optional demand forecast reads and runs; separate from Vercel handlers | `FORECAST_API_URL`, `FORECAST_API_TOKEN`, `FORECASTING_DATABASE_URL` (fallback `DATABASE_URL`) |
| Private document scanner | [Document processing](../../api/_lib/documentProcessing.js), [scanner implementation](../../scripts/document-scanner.mjs): uploaded evidence is scanned before eligible extraction | `DOCUMENT_SCAN_URL`, `DOCUMENT_SCAN_TOKEN` |

## Customer communication, CRM and AI

| Integration | Source and data flow | Configuration (key names) |
| --- | --- | --- |
| Customer.io | [Provider adapter](../../api/_lib/customerio.js), [outbox](../../api/customerio/outbox.js), [delivery webhook](../../api/hooks/customerio.js): transactional notifications and delivery feedback | `CUSTOMERIO_APP_API_KEY`, `CUSTOMERIO_REGION`, `CUSTOMERIO_WEBHOOK_SIGNING_SECRET` or `CUSTOMERIO_WEBHOOK_USERNAME` / `CUSTOMERIO_WEBHOOK_PASSWORD`, template IDs |
| Resend | [Inquiry delivery](../../api/_lib/inquiryDelivery.js), [quote delivery](../../api/_lib/quoteDelivery.js), [assistant email](../../api/_lib/commerceAgentEmail.js): transactional and staff-assisted outbound mail | `RESEND_API_KEY`, sender settings such as `UNITE_INQUIRY_FROM` |
| Gmail | [Google connect](../../api/auth/google/connect.js), [callback](../../api/auth/google/callback.js), [adapter](../../src/lib/external/gmail.js): connector OAuth and email tooling | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` |
| Google Calendar | [Google connector](../../api/_lib/services.js) and [calendar adapter](../../src/lib/external/gcal.js): shared OAuth with Gmail, separate calendar service | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` |
| Calendly | [Connector](../../src/lib/external/calendly.js), [webhook](../../api/hooks/calendly.js): scheduling and event intake | `CALENDLY_API_KEY`, `CALENDLY_WEBHOOK_SECRET` |
| Fathom | [Webhook](../../api/hooks/fathom.js) and [adapter](../../src/lib/external/fathom.js): meeting transcript event intake | `FATHOM_WEBHOOK_SECRET` |
| Intercom Messenger and Events | [Client Messenger](../../src/components/layout/IntercomMessenger.jsx), [identity endpoint](../../api/intercom/messenger-token.js), [event adapter](../../api/_lib/intercomEvents.js): signed buyer Messenger identity and lifecycle events; environment policy applies | `INTERCOM_MESSENGER_SECRET`, `INTERCOM_ACCESS_TOKEN`, `UNITE_ENVIRONMENT` |
| Intercom Fin | [Fin API](../../api/fin/), [access policy](../../api/_lib/fin.js): public-safe catalog; optional buyer-linked order lookup using a separate short-lived token | `SESSION_SECRET`, `UNITE_FIN_CUSTOMER_ENABLED`, `UNITE_ENVIRONMENT` |
| HubSpot | [CRM UI](../../src/pages/admin/AdminHubSpot.jsx), [robotics sync](../../api/_lib/roboticsHubspot.js), [adapter](../../src/lib/external/hubspot.js): CRM views and robotics inquiries | `HUBSPOT_PRIVATE_APP_TOKEN` |
| Attio | [Prospect adapter](../../api/_lib/prospectAttio.js), [prospect API](../../api/admin/prospects.js): reads/enriches CRM context and pushes supported prospect records | `ATTIO_API_KEY` |
| Exa Websets | [Exa adapter](../../api/_lib/prospectExa.js), [prospect API](../../api/admin/prospects.js): lead discovery/enrichment and search-run polling | `EXA_API_KEY` |
| OpenAI | [Beckett](../../api/admin/commerce-assistant.js), [tool registry](../../api/_lib/commerceAgentTools.js), [warehouse mobile](../../api/wms/mobile.js): staff commerce assistant and warehouse evidence OCR; image-generation scripts are separate tooling | `OPENAI_API_KEY` |
| Anthropic | [Registry](../../api/_lib/services.js), [document processing](../../api/_lib/documentProcessing.js): optional Claude calls and certificate extraction | `ANTHROPIC_API_KEY`, `DOCUMENT_EXTRACTION_MODEL` |

## Intelligence, regulatory and analytics

| Integration | Source and data flow | Configuration (key names) |
| --- | --- | --- |
| GS1 US Data Hub | [GS1 adapter](../../src/lib/external/gs1.js), shared registry: GTIN/product lookup | `GS1_API_KEY`, `GS1_ACCOUNT_ID` |
| openFDA | [Device API client](../../src/lib/external/openfda.js): product/device evidence lookups | No key in the client |
| FDA GUDID portal | [UDI workflow](../../src/lib/gudid.js): prepare device records and record manual portal submission; not an automated FDA write API | Manual access outside this repo |
| USITC HTS | [HTS proxy](../../api/proxy/hts.js), [client](../../src/lib/external/hts.js), [Section 301 rules](../../src/lib/external/section301.js): tariff lookup and pricing input; Section 301 logic is local | No key in this handler |
| ImportGenius | [Trade data adapter](../../src/lib/external/importgenius.js) and shared registry: optional trade/supplier intelligence | `IMPORTGENIUS_API_KEY` |
| ExchangeRate-API | [Exchange-rate adapter](../../src/lib/external/exchangeRates.js): public USD FX lookup and local cache | No key in this client |
| PostHog | [Client and gating](../../src/lib/analytics/posthog.js), [sanitization](../../src/lib/analytics/posthog-core.js): production/public path analytics | `VITE_UNITE_POSTHOG_KEY`, `VITE_UNITE_POSTHOG_HOST`, `VITE_UNITE_ANALYTICS_ENABLED` |
| Google Analytics 4 | [Events](../../src/lib/analytics/index.js), [GA4 transport](../../src/lib/analytics/ga4-core.js): configured public analytics events | `VITE_UNITE_GA4_ID`, `VITE_UNITE_GA4_ENABLED` |
| Vercel Analytics | [Page tracker](../../src/components/AnalyticsPageTracker.jsx), [filter](../../src/lib/analytics/vercel.js): public page telemetry separate from the first-party funnel | Vercel Analytics deployment configuration |

The tables contain **35 integration surfaces** (some share a provider or platform). TJS has a public case study here but its operating systems, lead generation and agents are not implemented by that page. No direct Quo/OpenPhone runtime client was found in `src/`, `api/` or `scripts/`. A proxy role mention or a runbook reference alone does not establish an active integration.

The build-time [public agent descriptor](../../public/.well-known/unite-agent.json) points at Shopify-hosted shopping/policy endpoints; it is not a Unite-hosted MCP server. [Build verification](../../scripts/verify_assistant_connections.mjs) can check external assistant connectors when enabled; it is not implied by this static catalog.
