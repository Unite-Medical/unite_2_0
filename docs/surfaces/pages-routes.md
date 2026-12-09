# Pages and account routes

Source of route registration: [`src/App.jsx`](../../src/App.jsx). This list includes browser routes, redirects and the catch-all, not every product SKU or article instance. The data column shows direct dependencies in the page module; shared and transitive dependencies are described in [Data flows](data-flows.md). A public route can still have a token-gated action. “Session” is the browser gate; the backing handler or page can impose further ownership or state checks.

[Hosting routes](hosting.md) explains entry points for direct visits. [Staff routes](staff-routes.md) covers the remaining React registrations.

## Storefront and supply

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/` | Current storefront home (design D) | Public | [`src/pages/design/OptionD.jsx`](../../src/pages/design/OptionD.jsx) · `HomeD` | — |
| `/catalog` | Browse the catalog; account pricing is a separate API projection | Public | [`src/pages/Catalog.jsx`](../../src/pages/Catalog.jsx) · `Catalog` | `inventory`, `account_prices` |
| `/surplus` | Surplus inquiries for buying and selling | Public | [`src/pages/Surplus.jsx`](../../src/pages/Surplus.jsx) · `Surplus` | `/api/public/inquiry` |
| `/shortage-list` | Shortage-match UI and browser-side requests/leads | Public | [`src/pages/ShortageMatch.jsx`](../../src/pages/ShortageMatch.jsx) · `ShortageMatch` | `account_prices`, `shortage_requests`, `leads` |
| `/supply-risk` | Supply-risk information and sourcing entry point | Public | [`src/pages/SupplyRisk.jsx`](../../src/pages/SupplyRisk.jsx) · `SupplyRisk` | — |
| `/products/:id` | Current product detail, resolved by product identifier | Public | [`src/pages/design/OptionD.jsx`](../../src/pages/design/OptionD.jsx) · `ProductD` | — |

## Design lab and classic versions

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/design` | Storefront design comparison | Public | [`src/pages/design/DesignLab.jsx`](../../src/pages/design/DesignLab.jsx) · `DesignLab` | — |
| `/design/a` | Option A home | Public | [`src/pages/design/OptionA.jsx`](../../src/pages/design/OptionA.jsx) · `HomeA` | — |
| `/design/a/products/:sku` | Option A product detail | Public | [`src/pages/design/OptionA.jsx`](../../src/pages/design/OptionA.jsx) · `ProductA` | — |
| `/design/b` | Option B home | Public | [`src/pages/design/OptionB.jsx`](../../src/pages/design/OptionB.jsx) · `HomeB` | — |
| `/design/b/products/:sku` | Option B product detail | Public | [`src/pages/design/OptionB.jsx`](../../src/pages/design/OptionB.jsx) · `ProductB` | — |
| `/design/c` | Option C home | Public | [`src/pages/design/OptionC.jsx`](../../src/pages/design/OptionC.jsx) · `HomeC` | — |
| `/design/c/products/:sku` | Option C product detail | Public | [`src/pages/design/OptionC.jsx`](../../src/pages/design/OptionC.jsx) · `ProductC` | — |
| `/design/d` | Option D home | Public | [`src/pages/design/OptionD.jsx`](../../src/pages/design/OptionD.jsx) · `HomeD` | — |
| `/design/d/products/:sku` | Option D product detail | Public | [`src/pages/design/OptionD.jsx`](../../src/pages/design/OptionD.jsx) · `ProductD` | — |
| `/classic` | Previous storefront home | Public | [`src/pages/Homepage.jsx`](../../src/pages/Homepage.jsx) · `Homepage` | — |
| `/classic/products/:id` | Previous product-detail design | Public | [`src/pages/ProductDetail.jsx`](../../src/pages/ProductDetail.jsx) · `ProductDetail` | `account_prices` |

## Programs, services and segments

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/welllink` | WellLink program and request intake | Public | [`src/pages/WellLink.jsx`](../../src/pages/WellLink.jsx) · `WellLink` | `/api/welllink/requests` |
| `/regenicool` | Regeni Cool | Public | [`src/pages/RegeniCool.jsx`](../../src/pages/RegeniCool.jsx) · `RegeniCool` | `/api/public/inquiry` |
| `/procurement` | Procurement | Public | [`src/pages/Procurement.jsx`](../../src/pages/Procurement.jsx) · `Procurement` | — |
| `/government` | Government | Public | [`src/pages/Government.jsx`](../../src/pages/Government.jsx) · `Government` | — |
| `/case-studies/tjs` | Public TJS case study; not the TJS operating app | Public | [`src/pages/CaseStudyTJS.jsx`](../../src/pages/CaseStudyTJS.jsx) · `CaseStudyTJS` | — |
| `/services` | Services | Public | [`src/pages/Services.jsx`](../../src/pages/Services.jsx) · `Services` | — |
| `/robotics` | Robotics | Public | [`src/pages/Robotics.jsx`](../../src/pages/Robotics.jsx) · `Robotics` | `/api/public/inquiry`, `/api/metrics/savings` |
| `/diagnostics` | Diagnostics | Public | [`src/pages/Diagnostics.jsx`](../../src/pages/Diagnostics.jsx) · `Diagnostics` | `leads` |
| `/services/distribution` | Service Distribution | Public | [`src/pages/ServiceDistribution.jsx`](../../src/pages/ServiceDistribution.jsx) · `ServiceDistribution` | — |
| `/services/pdac` | Service PDAC | Public | [`src/pages/ServicePDAC.jsx`](../../src/pages/ServicePDAC.jsx) · `ServicePDAC` | — |
| `/services/distributors` | Service Distributors | Public | [`src/pages/ServiceDistributors.jsx`](../../src/pages/ServiceDistributors.jsx) · `ServiceDistributors` | — |
| `/services/private-label` | Service Private Label | Public | [`src/pages/ServicePrivateLabel.jsx`](../../src/pages/ServicePrivateLabel.jsx) · `ServicePrivateLabel` | — |
| `/segments/asc` | Segment ASC | Public | [`src/pages/segments/SegmentASC.jsx`](../../src/pages/segments/SegmentASC.jsx) · `SegmentASC` | — |
| `/segments/pharmacy` | Segment Pharmacy | Public | [`src/pages/segments/SegmentPharmacy.jsx`](../../src/pages/segments/SegmentPharmacy.jsx) · `SegmentPharmacy` | — |
| `/segments/ems` | Segment EMS | Public | [`src/pages/segments/SegmentEMS.jsx`](../../src/pages/segments/SegmentEMS.jsx) · `SegmentEMS` | — |
| `/segments/distributors` | Segment Dealers | Public | [`src/pages/segments/SegmentDealers.jsx`](../../src/pages/segments/SegmentDealers.jsx) · `SegmentDealers` | — |

## Account, checkout, quotes and supplier links

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/quote` | Choose a quote or sourcing path | Public | [`src/pages/QuoteStart.jsx`](../../src/pages/QuoteStart.jsx) · `QuoteStart` | `/api/sourcing/request` |
| `/q/:token` | Quote acceptance via signed link and signer challenge | Signed link for server actions | [`src/pages/QuoteAccept.jsx`](../../src/pages/QuoteAccept.jsx) · `QuoteAccept` | `/api/quotes/acceptance`, `quote_items`, `orders` |
| `/vendor/purchase-orders/:id` | Supplier review and response; server operations require the review token | Signed link for server actions | [`src/pages/VendorPurchaseOrderReview.jsx`](../../src/pages/VendorPurchaseOrderReview.jsx) · `VendorPurchaseOrderReview` | `/api/vendor/purchase-orders/review`, `purchase_orders` |
| `/cart` | Cart | Session + ordering approval | [`src/pages/Cart.jsx`](../../src/pages/Cart.jsx) · `Cart` | — |
| `/checkout` | Checkout | Session + ordering approval | [`src/pages/Checkout.jsx`](../../src/pages/Checkout.jsx) · `Checkout` | `/api/orders/estimate`, `addresses`, `account_payment_methods` |
| `/orders/:id/confirmed` | Order Success | Session | [`src/pages/OrderSuccess.jsx`](../../src/pages/OrderSuccess.jsx) · `OrderSuccess` | `order_items`, `shipments`, `invoices`, `addresses`, `organizations` |
| `/orders/:id/track` | Track Order | Session | [`src/pages/TrackOrder.jsx`](../../src/pages/TrackOrder.jsx) · `TrackOrder` | `shipments`, `orders`, `order_items`, `warehouses` |
| `/activate` | Redeem an account activation link | Public; waits for startup | [`src/pages/ActivateAccount.jsx`](../../src/pages/ActivateAccount.jsx) · `ActivateAccount` | `/api/auth/activate` |
| `/account/documents` | Customer-facing documents | `customer`, `distributor` | [`src/pages/AccountDocuments.jsx`](../../src/pages/AccountDocuments.jsx) · `AccountDocuments` | `/api/account/tax-certificates` |
| `/login` | Sign in, complete MFA, or recover a password | Public; waits for startup | [`src/pages/Login.jsx`](../../src/pages/Login.jsx) · `Login` | — |
| `/register` | Create an account | Public; waits for startup | [`src/pages/Register.jsx`](../../src/pages/Register.jsx) · `Register` | — |
| `/dashboard` | Buyer home for order history and account activity | `customer`, `distributor` | [`src/pages/Dashboard.jsx`](../../src/pages/Dashboard.jsx) · `Dashboard` | `/api/account/legacy-orders`, `organizations`, `orders`, `order_items` |
| `/account/orders/:id` | Account Order Details | `customer`, `distributor` | [`src/pages/AccountOrderDetails.jsx`](../../src/pages/AccountOrderDetails.jsx) · `AccountOrderDetails` | `order_items`, `shipments`, `invoices`, `addresses` |
| `/account/settings` | Profile, addresses, payment methods and tax settings | `customer`, `distributor` | [`src/pages/AccountSettings.jsx`](../../src/pages/AccountSettings.jsx) · `AccountSettings` | `/api/account/profile`, `/api/account/addresses`, `/api/account/payment-methods`, `addresses`, `profiles` |
| `/account/invoices` | Buyer invoices and payment actions | `customer`, `distributor` | [`src/pages/Invoices.jsx`](../../src/pages/Invoices.jsx) · `Invoices` | `/api/finance/payment-link`, `invoices` |
| `/account/quotes` | Account Quotes | `customer`, `distributor` | [`src/pages/AccountQuotes.jsx`](../../src/pages/AccountQuotes.jsx) · `AccountQuotes` | `quotes` |
| `/account/order` | Quick order by SKU and saved lists | `customer`, `distributor` + ordering approval | [`src/pages/AccountOrder.jsx`](../../src/pages/AccountOrder.jsx) · `AccountOrder` | `/api/returns/request`, `organizations`, `orders`, `order_items` |
| `/account/reorder` | Quick order in reorder mode | `customer`, `distributor` + ordering approval | [`src/pages/AccountOrder.jsx`](../../src/pages/AccountOrder.jsx) · `AccountOrder` | `/api/returns/request`, `organizations`, `orders`, `order_items` |
| `/account/team` | Organization member list and seats | `customer`, `distributor` | [`src/pages/AccountTeam.jsx`](../../src/pages/AccountTeam.jsx) · `AccountTeam` | `profiles` |
| `/invoices/:id/print` | Invoice Print | Session | [`src/pages/InvoicePrint.jsx`](../../src/pages/InvoicePrint.jsx) · `InvoicePrint` | `/api/finance/record-payment`, `order_items`, `organizations`, `products` |
| `/portal/quote` | Quick Quote basket and non-catalog sourcing intake | Public | [`src/pages/PortalQuote.jsx`](../../src/pages/PortalQuote.jsx) · `PortalQuote` | `/api/quotes/quick`, `/api/sourcing/request`, `account_prices` |

## React redirects

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/surplus/market` | Redirect → `/surplus` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/products` | Redirect → `/catalog` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/about/veteran-owned` | Redirect → `/procurement` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/solutions` | Redirect → `/services` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/solutions/asc` | Redirect → `/segments/asc` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/solutions/pharmacy` | Redirect → `/segments/pharmacy` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/solutions/government` | Redirect → `/government` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/solutions/distributors` | Redirect → `/segments/distributors` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/solutions/ems` | Redirect → `/segments/ems` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/services/robotics` | Redirect → `/robotics` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/services/dealer` | Redirect → `/services/distributors` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/services/education` | Redirect → `/blog` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/segments/gov` | Redirect → `/government` | Public | [`src/App.jsx`](../../src/App.jsx) | — |
| `/shop` | Redirect → `/catalog` | Public | [`src/App.jsx`](../../src/App.jsx) | — |

## Company, resources and policies

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/about` | About | Public | [`src/pages/About.jsx`](../../src/pages/About.jsx) · `About` | — |
| `/compliance` | Compliance | Public | [`src/pages/Compliance.jsx`](../../src/pages/Compliance.jsx) · `Compliance` | `doc_requests` |
| `/careers` | Careers | Public | [`src/pages/Careers.jsx`](../../src/pages/Careers.jsx) · `Careers` | — |
| `/portfolio` | Portfolio | Public | [`src/pages/Portfolio.jsx`](../../src/pages/Portfolio.jsx) · `Portfolio` | — |
| `/contact` | Contact | Public | [`src/pages/Contact.jsx`](../../src/pages/Contact.jsx) · `Contact` | `/api/public/inquiry` |
| `/support` | Support | Public | [`src/pages/Support.jsx`](../../src/pages/Support.jsx) · `Support` | — |
| `/locations` | Locations | Public | [`src/pages/Locations.jsx`](../../src/pages/Locations.jsx) · `Locations` | — |
| `/blog` | Blog | Public | [`src/pages/Blog.jsx`](../../src/pages/Blog.jsx) · `Blog` | `blog_posts` |
| `/blog/:slug` | Blog Post | Public | [`src/pages/BlogPost.jsx`](../../src/pages/BlogPost.jsx) · `BlogPost` | `blog_posts` |
| `/resources` | Resources | Public | [`src/pages/Resources.jsx`](../../src/pages/Resources.jsx) · `Resources` | — |
| `/resources/coding` | Coding Resources | Public | [`src/pages/CodingResources.jsx`](../../src/pages/CodingResources.jsx) · `CodingResources` | — |
| `/privacy` | Privacy | Public | [`src/pages/legal/Legal.jsx`](../../src/pages/legal/Legal.jsx) · `Privacy` | — |
| `/terms` | Terms | Public | [`src/pages/legal/Legal.jsx`](../../src/pages/legal/Legal.jsx) · `Terms` | — |
| `/returns` | Returns | Public | [`src/pages/legal/Legal.jsx`](../../src/pages/legal/Legal.jsx) · `Returns` | — |
| `/shipping` | Shipping Page | Public | [`src/pages/legal/Legal.jsx`](../../src/pages/legal/Legal.jsx) · `ShippingPage` | — |
| `*` | Not-found fallback; not a literal URL | Public | [`src/pages/NotFound.jsx`](../../src/pages/NotFound.jsx) · `NotFound` | — |

## Distributor portal

All seven distributor paths open the same component. It starts on **My inventory** even for the named subpaths; switching to **Place blind-ship order**, **Shipping & pickups**, **Settlement POs**, **Activity** or **Documents** uses local tab state, not the pathname. The subpaths are not independent deep links.

| Route | Purpose | Browser gate | Source | Data / API clues |
| --- | --- | --- | --- | --- |
| `/distributor` | Owner-scoped portal overview | `distributor` | [`src/pages/DistributorPortal.jsx`](../../src/pages/DistributorPortal.jsx) · `DistributorPortal` | `/api/distributor/overview`, `/api/distributor/pickups`, `organizations`, `distributor_products`, `inventory_lots` |
| `/distributor/inventory` | Consigned products, lots and movements | `distributor` | [`src/pages/DistributorPortal.jsx`](../../src/pages/DistributorPortal.jsx) · `DistributorPortal` | `/api/distributor/overview`, `/api/distributor/pickups`, `organizations`, `distributor_products`, `inventory_lots` |
| `/distributor/order` | Portal alias; blind-ship order is a tab | `distributor` | [`src/pages/DistributorPortal.jsx`](../../src/pages/DistributorPortal.jsx) · `DistributorPortal` | `/api/distributor/orders` |
| `/distributor/po-upload` | Portal alias; not an independent PO upload page | `distributor` | [`src/pages/DistributorPortal.jsx`](../../src/pages/DistributorPortal.jsx) · `DistributorPortal` | `/api/distributor/overview` |
| `/distributor/shipping` | Portal alias; shipping and pickups is a tab | `distributor` | [`src/pages/DistributorPortal.jsx`](../../src/pages/DistributorPortal.jsx) · `DistributorPortal` | `/api/distributor/pickups`, `distributor_pickup_events` |
| `/distributor/settlement` | Portal alias; settlement is a tab | `distributor` | [`src/pages/DistributorPortal.jsx`](../../src/pages/DistributorPortal.jsx) · `DistributorPortal` | `consignment_movements`, `purchase_orders` |
| `/distributor/documents` | Portal alias; documents is a tab | `distributor` | [`src/pages/DistributorPortal.jsx`](../../src/pages/DistributorPortal.jsx) · `DistributorPortal` | `distributor_documents`, `distributor_ship_identities` |
