# Unite 2.0 surface index

This is the code-derived map of `Unite-Medical/unite_2_0`. It covers the public storefront, buyer and distributor accounts, staff workspaces, APIs, external connections and data flows. The TJS case study and general lead-search UI are in this repo; the TJS operating repo, business-development automation and cross-company agent org chart are outside this map.

| Start here | Coverage |
| --- | --- |
| [Pages and account routes](pages-routes.md) | 91 React route registrations outside staff: public, buyer, distributor, supplier and quote links, plus aliases and the fallback |
| [Staff and admin surfaces](staff-routes.md) | 83 React route registrations, including role-gated sales, finance, warehouse and admin workspaces |
| [Hosting routes](hosting.md) | 139 redirects, 34 rewrites and the distinction between a client route and a deployed entry point |
| [API routes](api-routes.md) | 136 file-backed Vercel handlers, including retired routes and separate sidecar entry points |
| [Integrations](integrations.md) | 35 connection surfaces, including optional adapters, and what code and configuration each uses |
| [Data flows and scheduled jobs](data-flows.md) | Auth, storage, orders, quotes, warehouse, finance, CRM, BI and all eight Vercel crons |

**What this proves:** the paths and behavior are in source. It does not establish connector health, deployed data, feature enablement, or whether a shipping/finance task is operationally ready. Browser guards, server permissions and deployment rewrites are separate; use the referenced source for action-level decisions.

**Keep this map current:** update page lists from [`src/App.jsx`](../../src/App.jsx), staff navigation from [`staffWorkspace.js`](../../src/lib/staffWorkspace.js), hosting and crons from [`vercel.json`](../../vercel.json), and API rows from [`api/`](../../api/) (excluding the underscore-prefixed helper/data folders). When a route changes, also check its server role, action and ownership policy. When a connector changes, record its purpose, implementation and configuration variable names, not values. Use [developer setup](../DEVELOPER-SETUP.md) and [private runtime configuration](../PRIVATE_RUNTIME_CONFIGURATION.md) for environment access.
