const SalesOrders=lazy(()=>import('./pages/SalesOperations.jsx').then(m=>({default:m.SalesOrders})));
const SalesPurchases=lazy(()=>import('./pages/SalesOperations.jsx').then(m=>({default:m.SalesPurchases})));
const DesignLab = lazy(() => import('./pages/design/DesignLab.jsx').then(m=>({default:m.DesignLab})));
const HomeA = lazy(() => import('./pages/design/OptionA.jsx').then(m=>({default:m.HomeA})));
const ProductA = lazy(() => import('./pages/design/OptionA.jsx').then(m=>({default:m.ProductA})));
const HomeB = lazy(() => import('./pages/design/OptionB.jsx').then(m=>({default:m.HomeB})));
const ProductB = lazy(() => import('./pages/design/OptionB.jsx').then(m=>({default:m.ProductB})));
const HomeC = lazy(() => import('./pages/design/OptionC.jsx').then(m=>({default:m.HomeC})));
const ProductC = lazy(() => import('./pages/design/OptionC.jsx').then(m=>({default:m.ProductC})));
const HomeD = lazy(() => import('./pages/design/OptionD.jsx').then(m=>({default:m.HomeD})));
const ProductD = lazy(() => import('./pages/design/OptionD.jsx').then(m=>({default:m.ProductD})));
const NotFound = lazy(() => import('./pages/NotFound.jsx').then(m=>({default:m.NotFound})));
import { AnalyticsPageTracker } from './components/AnalyticsPageTracker.jsx';
const WarehouseMobile = lazy(() => import('./pages/WarehouseMobile.jsx').then(m=>({default:m.WarehouseMobile})));
const WarehouseLabels = lazy(() => import('./pages/admin/WarehouseLabels.jsx').then(m=>({default:m.WarehouseLabels})));
const StaffShipments = lazy(() => import('./pages/admin/StaffShipments.jsx').then(m=>({default:m.StaffShipments})));
const AdminDecisions = lazy(() => import('./pages/admin/AdminDecisions.jsx').then(m=>({default:m.AdminDecisions})));
const AdminRefundReviews = lazy(() => import('./pages/admin/AdminRefundReviews.jsx').then(m=>({default:m.AdminRefundReviews})));
const AdminInquiries = lazy(() => import('./pages/admin/AdminInquiries.jsx').then(m=>({default:m.AdminInquiries})));
const RegeniCool = lazy(() => import('./pages/RegeniCool.jsx').then(m=>({default:m.RegeniCool})));
import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';

import { ScrollToTop } from './components/layout/ScrollToTop.jsx';
import { IntercomMessenger } from './components/layout/IntercomMessenger.jsx';
import { BugReporter } from './components/layout/BugReporter.jsx';
import { AppErrorBoundary } from './components/layout/AppErrorBoundary.jsx';
import { PageLoader } from './components/layout/PageLoader.jsx';
import { DLoader } from './pages/design/DLoader.jsx';
import { useStartupReady } from './lib/startup.js';
import { Bootstrap } from './components/layout/Bootstrap.jsx';
import { RequireAdmin } from './components/layout/RequireAdmin.jsx';
import { RequireSession } from './components/layout/RequireSession.jsx';
import { QUOTE_DESK_ROLES } from './lib/staffWorkspace.js';
const AdminTesting = lazy(() => import('./pages/admin/AdminTesting.jsx').then(m=>({default:m.AdminTesting})));
const AdminErrors = lazy(() => import('./pages/admin/AdminErrors.jsx').then(m=>({default:m.AdminErrors})));

const Homepage = lazy(() => import('./pages/Homepage.jsx').then((m) => ({ default: m.Homepage })));
const Catalog = lazy(() => import('./pages/Catalog.jsx').then((m) => ({ default: m.Catalog })));
const Quote = lazy(() => import('./pages/Quote.jsx').then((m) => ({ default: m.Quote })));
const WellLink = lazy(() => import('./pages/WellLink.jsx').then(m=>({default:m.WellLink})));
const QuoteStart = lazy(() => import('./pages/QuoteStart.jsx').then((m) => ({ default: m.QuoteStart })));
const QuotePrint = lazy(() => import('./pages/QuotePrint.jsx').then((m) => ({ default: m.QuotePrint })));
const QuoteAccept = lazy(() => import('./pages/QuoteAccept.jsx').then((m) => ({ default: m.QuoteAccept })));
const PortalQuote = lazy(() => import('./pages/PortalQuote.jsx').then((m) => ({ default: m.PortalQuote })));
const AccountQuotes = lazy(() => import('./pages/AccountQuotes.jsx').then((m) => ({ default: m.AccountQuotes })));
const AccountTeam = lazy(() => import('./pages/AccountTeam.jsx').then((m) => ({ default: m.AccountTeam })));
const RepPortal = lazy(() => import('./pages/RepPortal.jsx').then((m) => ({ default: m.RepPortal })));
const CustomerDirectory = lazy(() => import('./pages/CustomerDirectory.jsx').then((m) => ({ default: m.CustomerDirectory })));
const Surplus = lazy(() => import('./pages/Surplus.jsx').then((m) => ({ default: m.Surplus })));
const ShortageMatch = lazy(() => import('./pages/ShortageMatch.jsx').then((m) => ({ default: m.ShortageMatch })));
const SupplyRisk = lazy(() => import('./pages/SupplyRisk.jsx').then((m) => ({ default: m.SupplyRisk })));
const ProductDetail = lazy(() => import('./pages/ProductDetail.jsx').then((m) => ({ default: m.ProductDetail })));
const Cart = lazy(() => import('./pages/Cart.jsx').then((m) => ({ default: m.Cart })));
const Checkout = lazy(() => import('./pages/Checkout.jsx').then((m) => ({ default: m.Checkout })));
const OrderSuccess = lazy(() => import('./pages/OrderSuccess.jsx').then((m) => ({ default: m.OrderSuccess })));
const TrackOrder = lazy(() => import('./pages/TrackOrder.jsx').then((m) => ({ default: m.TrackOrder })));
const About = lazy(() => import('./pages/About.jsx').then((m) => ({ default: m.About })));
const Contact = lazy(() => import('./pages/Contact.jsx').then((m) => ({ default: m.Contact })));
const Support = lazy(() => import('./pages/Support.jsx').then((m) => ({ default: m.Support })));
const Locations = lazy(() => import('./pages/Locations.jsx').then((m) => ({ default: m.Locations })));
const Blog = lazy(() => import('./pages/Blog.jsx').then((m) => ({ default: m.Blog })));
const BlogPost = lazy(() => import('./pages/BlogPost.jsx').then((m) => ({ default: m.BlogPost })));
const Resources = lazy(() => import('./pages/Resources.jsx').then((m) => ({ default: m.Resources })));
const Compliance = lazy(() => import('./pages/Compliance.jsx').then((m) => ({ default: m.Compliance })));
const Careers = lazy(() => import('./pages/Careers.jsx').then((m) => ({ default: m.Careers })));
const Portfolio = lazy(() => import('./pages/Portfolio.jsx').then((m) => ({ default: m.Portfolio })));
const Procurement = lazy(() => import('./pages/Procurement.jsx').then((m) => ({ default: m.Procurement })));
const CodingResources = lazy(() => import('./pages/CodingResources.jsx').then((m) => ({ default: m.CodingResources })));
const Privacy = lazy(() => import('./pages/legal/Legal.jsx').then((m) => ({ default: m.Privacy })));
const Terms = lazy(() => import('./pages/legal/Legal.jsx').then((m) => ({ default: m.Terms })));
const Returns = lazy(() => import('./pages/legal/Legal.jsx').then((m) => ({ default: m.Returns })));
const ShippingPage = lazy(() => import('./pages/legal/Legal.jsx').then((m) => ({ default: m.Shipping })));
const Services = lazy(() => import('./pages/Services.jsx').then((m) => ({ default: m.Services })));
const ServiceDistribution = lazy(() => import('./pages/ServiceDistribution.jsx').then((m) => ({ default: m.ServiceDistribution })));
const ServicePDAC = lazy(() => import('./pages/ServicePDAC.jsx').then((m) => ({ default: m.ServicePDAC })));
const ServiceDistributors = lazy(() => import('./pages/ServiceDistributors.jsx').then((m) => ({ default: m.ServiceDistributors })));
const ServicePrivateLabel = lazy(() => import('./pages/ServicePrivateLabel.jsx').then((m) => ({ default: m.ServicePrivateLabel })));
const Government = lazy(() => import('./pages/Government.jsx').then((m) => ({ default: m.Government })));
const Robotics = lazy(() => import('./pages/Robotics.jsx').then((m) => ({ default: m.Robotics })));
const Diagnostics = lazy(() => import('./pages/Diagnostics.jsx').then((m) => ({ default: m.Diagnostics })));
const CaseStudyTJS = lazy(() => import('./pages/CaseStudyTJS.jsx').then((m) => ({ default: m.CaseStudyTJS })));
const SegmentASC = lazy(() => import('./pages/segments/SegmentASC.jsx').then((m) => ({ default: m.SegmentASC })));
const SegmentPharmacy = lazy(() => import('./pages/segments/SegmentPharmacy.jsx').then((m) => ({ default: m.SegmentPharmacy })));
const SegmentEMS = lazy(() => import('./pages/segments/SegmentEMS.jsx').then((m) => ({ default: m.SegmentEMS })));
const SegmentDealers = lazy(() => import('./pages/segments/SegmentDealers.jsx').then((m) => ({ default: m.SegmentDealers })));
const Login = lazy(() => import('./pages/Login.jsx').then((m) => ({ default: m.Login })));
const Register = lazy(() => import('./pages/Register.jsx').then((m) => ({ default: m.Register })));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx').then((m) => ({ default: m.Dashboard })));
const AccountSettings = lazy(() => import('./pages/AccountSettings.jsx').then((m) => ({ default: m.AccountSettings })));
const AccountOrderDetails = lazy(() => import('./pages/AccountOrderDetails.jsx').then((m) => ({ default: m.AccountOrderDetails })));
const Invoices = lazy(() => import('./pages/Invoices.jsx').then((m) => ({ default: m.Invoices })));
const InvoicePrint = lazy(() => import('./pages/InvoicePrint.jsx').then((m) => ({ default: m.InvoicePrint })));
const PurchaseOrderPrint = lazy(() => import('./pages/admin/PurchaseOrderPrint.jsx').then((m) => ({ default: m.PurchaseOrderPrint })));
const AdminOverview = lazy(() => import('./pages/admin/AdminOverview.jsx').then((m) => ({ default: m.AdminOverview })));
const AdvancedBI = lazy(() => import('./pages/admin/AdvancedBI.jsx').then(m => ({ default: m.AdvancedBI })));
const AdminAnalytics = lazy(() => import('./pages/admin/AdminAnalytics.jsx').then((m) => ({ default: m.AdminAnalytics })));
const AdminInventory = lazy(() => import('./pages/admin/AdminInventory.jsx').then((m) => ({ default: m.AdminInventory })));
const CommerceProspects = lazy(() => import('./pages/admin/CommerceProspects.jsx').then(m=>({default:m.CommerceProspects})));
const AdminCRM = lazy(() => import('./pages/admin/AdminCRM.jsx').then((m) => ({ default: m.AdminCRM })));
const AdminHubSpot = lazy(() => import('./pages/admin/AdminHubSpot.jsx').then((m) => ({ default: m.AdminHubSpot })));
const AdminReps = lazy(() => import('./pages/admin/AdminReps.jsx').then((m) => ({ default: m.AdminReps })));
const AdminOrders = lazy(() => import('./pages/admin/AdminOrders.jsx').then((m) => ({ default: m.AdminOrders })));
const AdminCMS = lazy(() => import('./pages/admin/AdminCMS.jsx').then((m) => ({ default: m.AdminCMS })));
const AdminVendorApproval = lazy(() => import('./pages/admin/AdminVendorApproval.jsx').then((m) => ({ default: m.AdminVendorApproval })));
const AdminQuotes = lazy(() => import('./pages/admin/AdminQuotes.jsx').then((m) => ({ default: m.AdminQuotes })));
const AdminSourcing = lazy(() => import('./pages/admin/AdminSourcing.jsx').then((m) => ({ default: m.AdminSourcing })));
const AdminCustomers = lazy(() => import('./pages/admin/CommerceCustomers.jsx').then((m) => ({ default: m.CommerceCustomers })));
const CommerceChat = lazy(() => import('./pages/admin/CommerceChat.jsx').then(m=>({default:m.CommerceChat})));
const CommerceOrderCreate = lazy(() => import('./pages/admin/CommerceOrderCreate.jsx').then(m=>({default:m.CommerceOrderCreate})));
const CommerceOrders = lazy(() => import('./pages/admin/CommerceOrders.jsx').then(m=>({default:m.CommerceOrders})));
const OrderApprovals = lazy(() => import('./pages/admin/OrderApprovals.jsx').then(m=>({default:m.OrderApprovals})));
const EmailedPOs = lazy(() => import('./pages/admin/EmailedPOs.jsx').then(m=>({default:m.EmailedPOs})));
const DropShipOrders = lazy(() => import('./pages/admin/DropShipOrders.jsx').then(m=>({default:m.DropShipOrders})));
const CommercePricing = lazy(() => import('./pages/admin/CommercePricing.jsx').then(m=>({default:m.CommercePricing})));
const CommerceDataReview = lazy(() => import('./pages/admin/CommercePricing.jsx').then(m=>({default:m.CommerceDataReview})));
const CommerceCatalogReview = lazy(() => import('./pages/admin/CommercePricing.jsx').then(m=>({default:m.CommerceCatalogReview})));
const LegacyAdminCustomers = lazy(() => import('./pages/admin/AdminCustomers.jsx').then(m=>({default:m.AdminCustomers})));
const AdminProducts = lazy(() => import('./pages/admin/AdminProducts.jsx').then((m) => ({ default: m.AdminProducts })));
const AdminProductEdit = lazy(() => import('./pages/admin/AdminProductEdit.jsx').then((m) => ({ default: m.AdminProductEdit })));
const AdminTestData = lazy(() => import('./pages/admin/AdminTestData.jsx').then(m => ({default:m.AdminTestData})));
const AdminWorkspaceReset = lazy(() => import('./pages/admin/AdminWorkspaceReset.jsx').then(m => ({default:m.AdminWorkspaceReset})));
const AdminSettings = lazy(() => import('./pages/admin/AdminSettings.jsx').then((m) => ({ default: m.AdminSettings })));
const AdminIntegrations = lazy(() => import('./pages/admin/AdminIntegrations.jsx').then((m) => ({ default: m.AdminIntegrations })));
const AdminAI = lazy(() => import('./pages/admin/AdminAI.jsx').then((m) => ({ default: m.AdminAI })));
const AdminMarginPolicy = lazy(() => import('./pages/admin/AdminMarginPolicy.jsx').then((m) => ({ default: m.AdminMarginPolicy })));
const AdminProductOnboard = lazy(() => import('./pages/admin/AdminProductOnboard.jsx').then((m) => ({ default: m.AdminProductOnboard })));
const AdminReplenishment = lazy(() => import('./pages/admin/AdminReplenishment.jsx').then((m) => ({ default: m.AdminReplenishment })));
const AdminDigest = lazy(() => import('./pages/admin/AdminDigest.jsx').then((m) => ({ default: m.AdminDigest })));
const AdminFinance = lazy(() => import('./pages/admin/AdminFinance.jsx').then((m) => ({ default: m.AdminFinance })));
const AdminDiscovery = lazy(() => import('./pages/admin/AdminDiscovery.jsx').then((m) => ({ default: m.AdminDiscovery })));
const AdminCompliance = lazy(() => import('./pages/admin/AdminCompliance.jsx').then((m) => ({ default: m.AdminCompliance })));
const AdminUdi = lazy(() => import('./pages/admin/AdminUdi.jsx').then((m) => ({ default: m.AdminUdi })));
const AdminWebhooks = lazy(() => import('./pages/admin/AdminWebhooks.jsx').then((m) => ({ default: m.AdminWebhooks })));
const AdminFulfillment = lazy(() => import('./pages/admin/AdminFulfillment.jsx').then((m) => ({ default: m.AdminFulfillment })));
const PurchaseOrderCreate = lazy(() => import('./pages/admin/PurchaseOrderCreate.jsx').then((m) => ({ default: m.PurchaseOrderCreate })));
const AdminPurchaseOrders = lazy(() => import('./pages/admin/AdminPurchaseOrders.jsx').then((m) => ({ default: m.AdminPurchaseOrders })));
const AdminReceiving = lazy(() => import('./pages/admin/AdminReceiving.jsx').then((m) => ({ default: m.AdminReceiving })));
const AdminLots = lazy(() => import('./pages/admin/AdminLots.jsx').then((m) => ({ default: m.AdminLots })));
const AdminCount = lazy(() => import('./pages/admin/AdminCount.jsx').then((m) => ({ default: m.AdminCount })));
const AdminTransfers = lazy(() => import('./pages/admin/AdminTransfers.jsx').then((m) => ({ default: m.AdminTransfers })));
const AdminTeam = lazy(() => import('./pages/admin/AdminTeam.jsx').then((m) => ({ default: m.AdminTeam })));
const AdminConsignment = lazy(() => import('./pages/admin/AdminConsignment.jsx').then((m) => ({ default: m.AdminConsignment })));
const AdminShopifyHistory = lazy(() => import('./pages/admin/AdminShopifyHistory.jsx').then((m) => ({ default: m.AdminShopifyHistory })));
const AdminBarcodes = lazy(() => import('./pages/admin/AdminBarcodes.jsx').then((m) => ({ default: m.AdminBarcodes })));
const AccountOrder = lazy(() => import('./pages/AccountOrder.jsx').then((m) => ({ default: m.AccountOrder })));
const DistributorPortal = lazy(() => import('./pages/DistributorPortal.jsx').then((m) => ({ default: m.DistributorPortal })));
const CustomerPickup = lazy(() => import('./pages/CustomerPickup.jsx').then((m) => ({ default: m.CustomerPickup })));
const VendorPurchaseOrderReview = lazy(() => import('./pages/VendorPurchaseOrderReview.jsx').then((m) => ({ default: m.VendorPurchaseOrderReview })));

const ActivateAccount = lazy(() => import('./pages/ActivateAccount.jsx').then(m=>({default:m.ActivateAccount})));
const AdminPacking = lazy(() => import('./pages/admin/AdminPacking.jsx').then(m=>({default:m.AdminPacking})));
const AdminWellLink = lazy(() => import('./pages/admin/AdminWellLink.jsx').then(m=>({default:m.AdminWellLink})));
const StaffSecurity = lazy(() => import('./pages/StaffSecurity.jsx').then(m=>({default:m.StaffSecurity})));
const StaffWork = lazy(() => import('./pages/StaffWork.jsx').then(m=>({default:m.StaffWork})));
const AdminDocuments = lazy(() => import('./pages/admin/AdminDocuments.jsx').then(m=>({default:m.AdminDocuments})));
const AdminDesk = lazy(() => import('./pages/admin/AdminDesk.jsx').then(m=>({default:m.AdminDesk})));
const AdminLaunch = lazy(() => import('./pages/admin/AdminLaunch.jsx').then(m=>({default:m.AdminLaunch})));
const AccountDocuments = lazy(() => import('./pages/AccountDocuments.jsx').then(m=>({default:m.AccountDocuments})));

// Keep sign-in and activation mutations from racing the initial session lookup.
function SessionStartup({ children }) {
  return useStartupReady() ? children : <PageLoader />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AnalyticsPageTracker />
      <IntercomMessenger />
      <BugReporter />
      {import.meta.env.VITE_UNITE_ENVIRONMENT==='staging'&&<div className="um-staging-banner">Staging environment <span aria-hidden="true">·</span> <a href="/admin/testing">Damon’s checklist and feedback</a></div>}
      <a href="#main" className="um-skip-link">Skip to content</a>
      <ScrollToTop />
      <Bootstrap />
      <AppErrorBoundary>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Suspense fallback={<DLoader />}><HomeD /></Suspense>} />
          <Route path="/design" element={<DesignLab />} />
          <Route path="/design/a" element={<HomeA />} />
          <Route path="/design/a/products/:sku" element={<ProductA />} />
          <Route path="/design/b" element={<HomeB />} />
          <Route path="/design/b/products/:sku" element={<ProductB />} />
          <Route path="/design/c" element={<HomeC />} />
          <Route path="/design/c/products/:sku" element={<ProductC />} />
          <Route path="/design/d" element={<Suspense fallback={<DLoader />}><HomeD /></Suspense>} />
          <Route path="/design/d/products/:sku" element={<Suspense fallback={<DLoader />}><ProductD /></Suspense>} />
          <Route path="/classic" element={<Homepage />} />
          <Route path="/classic/products/:id" element={<ProductDetail />} />
          <Route path="/catalog" element={<Catalog />} />
          {/* A5 quote router (PRD-28 §5.4) — the chooser is the front door;
              the engine demo moves to /quote/engine. */}
          <Route path="/welllink" element={<WellLink />} />
          <Route path="/quote" element={<QuoteStart />} />
          <Route path="/quote/engine" element={<RequireSession roles={['sales', 'sales_manager', 'customer_service', 'admin']}><Quote /></RequireSession>} />
          <Route path="/quote/new" element={<RequireSession roles={QUOTE_DESK_ROLES}><Navigate to="/admin/quotes?new=1" replace /></RequireSession>} />
          <Route path="/quotes/:id/print" element={<RequireSession roles={['sales', 'sales_manager', 'customer_service', 'admin']}><QuotePrint /></RequireSession>} />
          <Route path="/q/:token" element={<QuoteAccept />} />
          <Route path="/vendor/purchase-orders/:id" element={<VendorPurchaseOrderReview />} />
          <Route path="/pickup/:id" element={<CustomerPickup />} />
          <Route path="/regenicool" element={<RegeniCool />} />
          <Route path="/surplus" element={<Surplus />} />
          <Route path="/surplus/market" element={<Navigate to="/surplus" replace />} />
          <Route path="/shortage-list" element={<ShortageMatch />} />
          <Route path="/supply-risk" element={<SupplyRisk />} />
          <Route path="/products" element={<Navigate to="/catalog" replace />} />
          <Route path="/products/:id" element={<Suspense fallback={<DLoader />}><ProductD /></Suspense>} />

          <Route path="/cart" element={<RequireSession approvedAccount><Cart /></RequireSession>} />
          <Route path="/checkout" element={<RequireSession approvedAccount><Checkout /></RequireSession>} />
          <Route path="/orders/:id/confirmed" element={<RequireSession><OrderSuccess /></RequireSession>} />
          <Route path="/orders/:id/track" element={<RequireSession><TrackOrder /></RequireSession>} />

          <Route path="/about" element={<About />} />
          {/* /about/veteran-owned 301→ /procurement at the Vercel edge; client fallback for dev. */}
          <Route path="/about/veteran-owned" element={<Navigate to="/procurement" replace />} />
          <Route path="/compliance" element={<Compliance />} />
          <Route path="/careers" element={<Careers />} />
          <Route path="/portfolio" element={<Portfolio />} />
          <Route path="/procurement" element={<Procurement />} />
          <Route path="/government" element={<Government />} />
          <Route path="/case-studies/tjs" element={<CaseStudyTJS />} />

          <Route path="/contact" element={<Contact />} />
          <Route path="/support" element={<Support />} />
          <Route path="/locations" element={<Locations />} />
          <Route path="/blog" element={<Blog />} />
          <Route path="/blog/:slug" element={<BlogPost />} />
          <Route path="/resources" element={<Resources />} />
          <Route path="/resources/coding" element={<CodingResources />} />

          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/returns" element={<Returns />} />
          <Route path="/shipping" element={<ShippingPage />} />

          {/* /solutions is killed in prod (Vercel 301 → /services); client fallback for dev. */}
          <Route path="/solutions" element={<Navigate to="/services" replace />} />
          <Route path="/solutions/asc" element={<Navigate to="/segments/asc" replace />} />
          <Route path="/solutions/pharmacy" element={<Navigate to="/segments/pharmacy" replace />} />
          <Route path="/solutions/government" element={<Navigate to="/government" replace />} />
          <Route path="/solutions/distributors" element={<Navigate to="/segments/distributors" replace />} />
          <Route path="/solutions/ems" element={<Navigate to="/segments/ems" replace />} />

          <Route path="/services" element={<Services />} />
          <Route path="/robotics" element={<Robotics />} />
          <Route path="/services/robotics" element={<Navigate to="/robotics" replace />} />
          <Route path="/diagnostics" element={<Diagnostics />} />
          <Route path="/services/distribution" element={<ServiceDistribution />} />
          <Route path="/services/pdac" element={<ServicePDAC />} />
          <Route path="/services/distributors" element={<ServiceDistributors />} />
          <Route path="/services/private-label" element={<ServicePrivateLabel />} />
          {/* Legacy slugs — Vercel 301s these in prod; client fallback in dev. */}
          <Route path="/services/dealer" element={<Navigate to="/services/distributors" replace />} />
          <Route path="/services/education" element={<Navigate to="/blog" replace />} />

          <Route path="/segments/asc" element={<SegmentASC />} />
          {/* /segments/gov 301→ /government at the edge; client fallback for dev. */}
          <Route path="/segments/gov" element={<Navigate to="/government" replace />} />
          <Route path="/segments/pharmacy" element={<SegmentPharmacy />} />
          <Route path="/segments/ems" element={<SegmentEMS />} />
          <Route path="/segments/distributors" element={<SegmentDealers />} />

          <Route path="/activate" element={<SessionStartup><ActivateAccount /></SessionStartup>} />
          <Route path="/account/documents" element={<RequireSession roles={['customer','distributor']}><AccountDocuments /></RequireSession>} />
          <Route path="/staff/welllink" element={<RequireSession roles={['admin','sales','sales_manager','finance','warehouse_operator','warehouse_manager']}><AdminWellLink /></RequireSession>} />
          <Route path="/warehouse/labels" element={<RequireSession roles={['admin','warehouse_manager','warehouse_operator']}><WarehouseLabels /></RequireSession>} />
          <Route path="/warehouse" element={<RequireSession roles={['admin','warehouse_manager','warehouse_operator']}><WarehouseMobile /></RequireSession>} />
          <Route path="/work/security" element={<RequireSession><StaffSecurity /></RequireSession>} />
          <Route path="/work" element={<RequireSession roles={['admin','sales','sales_manager','customer_service','warehouse_operator','warehouse_manager','finance','sourcing','sourcing_manager']}><StaffWork /></RequireSession>} />
          <Route path="/admin/packing" element={<RequireAdmin><AdminPacking /></RequireAdmin>} />
          <Route path="/admin/documents" element={<RequireAdmin><AdminDocuments /></RequireAdmin>} />
          <Route path="/admin/desk" element={<RequireAdmin><AdminDesk /></RequireAdmin>} />
          <Route path="/admin/launch" element={<RequireAdmin><AdminLaunch /></RequireAdmin>} />
          <Route path="/admin/testing" element={<RequireAdmin><AdminTesting /></RequireAdmin>} />
          <Route path="/admin/errors" element={<RequireAdmin><AdminErrors /></RequireAdmin>} />
          <Route path="/login" element={<SessionStartup><Login /></SessionStartup>} />
          <Route path="/register" element={<SessionStartup><Register /></SessionStartup>} />

          <Route path="/dashboard" element={<RequireSession roles={['customer', 'distributor']}><Dashboard /></RequireSession>} />
          <Route path="/account/orders/:id" element={<RequireSession roles={['customer', 'distributor']}><AccountOrderDetails /></RequireSession>} />
          <Route path="/account/settings" element={<RequireSession roles={['customer', 'distributor']}><AccountSettings /></RequireSession>} />
          <Route path="/account/invoices" element={<RequireSession roles={['customer', 'distributor']}><Invoices /></RequireSession>} />
          <Route path="/account/quotes" element={<RequireSession roles={['customer', 'distributor']}><AccountQuotes /></RequireSession>} />
          <Route path="/account/order" element={<RequireSession approvedAccount roles={['customer', 'distributor']}><AccountOrder /></RequireSession>} />
          <Route path="/account/reorder" element={<RequireSession approvedAccount roles={['customer', 'distributor']}><AccountOrder /></RequireSession>} />
          <Route path="/account/team" element={<RequireSession roles={['customer', 'distributor']}><AccountTeam /></RequireSession>} />

          <Route path="/distributor" element={<RequireSession roles={['distributor']}><DistributorPortal /></RequireSession>} />
          <Route path="/distributor/inventory" element={<RequireSession roles={['distributor']}><DistributorPortal /></RequireSession>} />
          <Route path="/distributor/order" element={<RequireSession roles={['distributor']}><DistributorPortal /></RequireSession>} />
          <Route path="/distributor/po-upload" element={<RequireSession roles={['distributor']}><DistributorPortal /></RequireSession>} />
          <Route path="/distributor/shipping" element={<RequireSession roles={['distributor']}><DistributorPortal /></RequireSession>} />
          <Route path="/distributor/settlement" element={<RequireSession roles={['distributor']}><DistributorPortal /></RequireSession>} />
          <Route path="/distributor/documents" element={<RequireSession roles={['distributor']}><DistributorPortal /></RequireSession>} />
          <Route path="/invoices/:id/print" element={<RequireSession><InvoicePrint /></RequireSession>} />
          <Route path="/portal/quote" element={<PortalQuote />} />
          <Route path="/rep" element={<RequireSession roles={['sales', 'sales_manager', 'customer_service', 'admin']}><RepPortal /></RequireSession>} />
          <Route path="/rep/customers" element={<RequireSession roles={['sales', 'sales_manager']}><CustomerDirectory /></RequireSession>} />

          <Route path="/admin"           element={<RequireAdmin><AdminOverview /></RequireAdmin>} />
          <Route path="/admin/advanced-bi" element={<RequireAdmin><AdvancedBI /></RequireAdmin>} />
          <Route path="/admin/analytics" element={<RequireAdmin><AdminAnalytics /></RequireAdmin>} />
          <Route path="/admin/inventory" element={<RequireAdmin><AdminInventory /></RequireAdmin>} />
          <Route path="/admin/crm" element={<RequireAdmin><CommerceProspects crm /></RequireAdmin>} />
          <Route path="/admin/crm/legacy" element={<RequireAdmin><AdminCRM /></RequireAdmin>} />
          <Route path="/admin/leads" element={<RequireAdmin><CommerceProspects /></RequireAdmin>} />
          <Route path="/admin/crm/hubspot" element={<RequireAdmin><AdminHubSpot /></RequireAdmin>} />
          <Route path="/admin/reps"      element={<RequireAdmin><AdminReps /></RequireAdmin>} />
          <Route path="/admin/customers" element={<RequireAdmin><AdminCustomers /></RequireAdmin>} />
          <Route path="/admin/customers/:id" element={<RequireAdmin><AdminCustomers /></RequireAdmin>} />
          <Route path="/admin/customer-operations" element={<RequireAdmin><LegacyAdminCustomers /></RequireAdmin>} />
          <Route path="/admin/pricing" element={<RequireAdmin><CommercePricing /></RequireAdmin>} />
          <Route path="/admin/pricing/:id" element={<RequireAdmin><CommercePricing /></RequireAdmin>} />
          <Route path="/admin/data-review" element={<RequireAdmin><CommerceDataReview /></RequireAdmin>} />
          <Route path="/admin/catalog-review" element={<RequireAdmin><CommerceCatalogReview /></RequireAdmin>} />
          <Route path="/admin/team"      element={<RequireAdmin><AdminTeam /></RequireAdmin>} />
          <Route path="/admin/consignment" element={<RequireAdmin><AdminConsignment /></RequireAdmin>} />
          <Route path="/admin/shopify-history" element={<RequireAdmin><AdminShopifyHistory /></RequireAdmin>} />
          <Route path="/admin/inventory/barcodes" element={<RequireAdmin><AdminBarcodes /></RequireAdmin>} />
          <Route path="/admin/quotes"    element={<RequireSession roles={QUOTE_DESK_ROLES}><AdminQuotes /></RequireSession>} />
          <Route path="/admin/sourcing"  element={<RequireAdmin><AdminSourcing /></RequireAdmin>} />
          <Route path="/admin/orders" element={<RequireAdmin><CommerceOrders /></RequireAdmin>} />
          <Route path="/staff/emailed-pos" element={<RequireSession roles={['admin','sales','sales_manager']}><EmailedPOs /></RequireSession>} />
          <Route path="/staff/drop-ship" element={<RequireSession roles={['admin','sales','sales_manager','finance']}><DropShipOrders /></RequireSession>} />
          <Route path="/staff/drop-ship/:orderId" element={<RequireSession roles={['admin','sales','sales_manager','finance']}><DropShipOrders /></RequireSession>} />
          <Route path="/staff/order-approvals" element={<RequireSession roles={['admin','sales','sales_manager','customer_service','warehouse_operator','warehouse_manager','finance','sourcing','sourcing_manager']}><OrderApprovals /></RequireSession>} />
          <Route path="/admin/chat" element={<RequireAdmin><CommerceChat /></RequireAdmin>} />
          <Route path="/sales/orders" element={<RequireSession roles={['admin','sales','sales_manager']}><SalesOrders /></RequireSession>} />
          <Route path="/sales/orders/new" element={<RequireSession roles={['admin','sales','sales_manager']}><CommerceOrderCreate /></RequireSession>} />
          <Route path="/sales/orders/:id" element={<RequireSession roles={['admin','sales','sales_manager']}><SalesOrders /></RequireSession>} />
          <Route path="/sales/purchase-orders" element={<RequireSession roles={['admin','sales','sales_manager']}><SalesPurchases /></RequireSession>} />
          <Route path="/sales/purchase-orders/new" element={<RequireSession roles={['admin','sales','sales_manager']}><PurchaseOrderCreate /></RequireSession>} />
          <Route path="/sales/purchase-orders/:id" element={<RequireSession roles={['admin','sales','sales_manager']}><PurchaseOrderCreate /></RequireSession>} />
          <Route path="/admin/orders/new" element={<RequireAdmin><CommerceOrderCreate /></RequireAdmin>} />
          <Route path="/admin/orders/:id" element={<RequireAdmin><CommerceOrders /></RequireAdmin>} />
          <Route path="/admin/order-operations" element={<RequireAdmin><AdminOrders /></RequireAdmin>} />
          <Route path="/admin/cms"       element={<RequireAdmin><AdminCMS /></RequireAdmin>} />
          <Route path="/admin/vendors"   element={<RequireAdmin><AdminVendorApproval /></RequireAdmin>} />
          <Route path="/admin/products" element={<RequireAdmin><CommerceCatalogReview /></RequireAdmin>} />
          <Route path="/admin/product-operations" element={<RequireAdmin><AdminProducts /></RequireAdmin>} />
          <Route path="/admin/products/new" element={<RequireAdmin><AdminProductEdit /></RequireAdmin>} />
          <Route path="/admin/products/edit/:sku" element={<RequireAdmin><AdminProductEdit /></RequireAdmin>} />
          <Route path="/admin/test-data" element={<RequireAdmin><AdminTestData /></RequireAdmin>} />
          <Route path="/admin/workspace-reset" element={<RequireAdmin><AdminWorkspaceReset /></RequireAdmin>} />
          <Route path="/admin/settings"  element={<RequireAdmin><AdminSettings /></RequireAdmin>} />
          <Route path="/admin/integrations"     element={<RequireAdmin><AdminIntegrations /></RequireAdmin>} />
          <Route path="/admin/integrations/ai"  element={<RequireAdmin><AdminAI /></RequireAdmin>} />
          <Route path="/admin/settings/margin"  element={<RequireAdmin><AdminMarginPolicy /></RequireAdmin>} />
          <Route path="/admin/surplus" element={<RequireSession roles={['admin', 'sales', 'sales_manager']}><AdminInquiries /></RequireSession>} />
          <Route path="/staff/inquiries" element={<RequireSession roles={['admin', 'sales', 'sales_manager']}><AdminInquiries /></RequireSession>} />
          <Route path="/admin/products/onboard" element={<RequireAdmin><AdminProductOnboard /></RequireAdmin>} />
          <Route path="/admin/replenishment"    element={<RequireAdmin><AdminReplenishment /></RequireAdmin>} />
          <Route path="/admin/purchase-orders/:id/print" element={<RequireAdmin><PurchaseOrderPrint /></RequireAdmin>} />
          <Route path="/admin/digest"           element={<RequireAdmin><AdminDigest /></RequireAdmin>} />
          <Route path="/staff/shipments" element={<RequireSession roles={['admin','finance','sales','sales_manager','warehouse_manager','warehouse_operator']}><StaffShipments /></RequireSession>} />
          <Route path="/admin/decisions" element={<RequireSession roles={['admin','finance']}><AdminDecisions /></RequireSession>} />
          <Route path="/admin/refund-reviews" element={<RequireSession roles={['admin', 'finance']}><AdminRefundReviews /></RequireSession>} />
          <Route path="/admin/finance"          element={<RequireSession roles={['admin', 'finance']}><AdminFinance /></RequireSession>} />
          <Route path="/admin/discovery"        element={<RequireAdmin><AdminDiscovery /></RequireAdmin>} />
          <Route path="/admin/compliance"       element={<RequireAdmin><AdminCompliance /></RequireAdmin>} />
          <Route path="/admin/udi"              element={<RequireAdmin><AdminUdi /></RequireAdmin>} />
          <Route path="/admin/fulfillment"      element={<RequireAdmin><AdminFulfillment /></RequireAdmin>} />
          <Route path="/admin/purchase-orders/new" element={<RequireAdmin><PurchaseOrderCreate /></RequireAdmin>} />
          <Route path="/admin/purchase-orders/:id" element={<RequireAdmin><PurchaseOrderCreate /></RequireAdmin>} />
          <Route path="/admin/purchase-orders"  element={<RequireAdmin><AdminPurchaseOrders /></RequireAdmin>} />
          <Route path="/admin/inventory/receive" element={<RequireSession roles={['admin', 'warehouse_manager', 'warehouse_operator']}><AdminReceiving /></RequireSession>} />
          <Route path="/admin/inventory/lots"   element={<RequireAdmin><AdminLots /></RequireAdmin>} />
          <Route path="/admin/inventory/count"  element={<RequireAdmin><AdminCount /></RequireAdmin>} />
          <Route path="/admin/inventory/transfers" element={<RequireAdmin><AdminTransfers /></RequireAdmin>} />
          <Route path="/admin/webhooks"         element={<RequireAdmin><AdminWebhooks /></RequireAdmin>} />

          <Route path="/shop" element={<Navigate to="/catalog" replace />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      </AppErrorBoundary>
    </BrowserRouter>
  );
}
