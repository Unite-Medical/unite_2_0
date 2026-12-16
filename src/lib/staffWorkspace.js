// Shared presentation policy. The API independently enforces the same role boundary.
export const STAFF_ROLES = ['admin','sales','sales_manager','customer_service','warehouse_operator','warehouse_manager','finance','sourcing','sourcing_manager'];
export const QUOTE_DESK_ROLES = ['admin','sales','sales_manager'];
export const teamForRole = role => role === 'admin' ? 'all' : role === 'finance' ? 'finance' : role?.startsWith('warehouse_') ? 'warehouse' : ['sourcing','sourcing_manager'].includes(role) ? 'sourcing' : 'sales';
export const STAFF_TEAMS = {
 all: {label:'Everyone',title:'A clear view of the day.',description:'Decisions, handoffs, and the work that needs your attention.',person:'Damon',routine:['Review approval requests','Unblock the team','Check overdue customer work']},
 sales: {label:'Sales & service',title:'Keep every customer moving.',description:'Inquiries, quotes, sourcing, and follow-ups in one place.',person:'Jacobe',routine:['Respond to new inquiries','Follow up on quotes and sourcing','Update customers on backorders']},
 warehouse: {label:'Warehouse',title:'Know what’s coming. Know what’s going.',description:'Deliveries, open shipments, pickups, and stock checks.',person:'Darren',routine:['Check incoming purchase orders','Review today’s outgoing work','Record counts and discrepancies']},
 finance: {label:'Finance',title:'Keep the numbers moving.',description:'Payments, billing checks, and refund reviews that need attention.',person:'Ashley',routine:['Match payments to invoices','Review received quantities and bills','Review refunds before Damon’s approval']},
 sourcing: {label:'Sourcing',title:'Find the next way forward.',description:'Open requests, supplier responses, and purchasing follow-ups.',person:'Sourcing team',routine:['Review incoming requests','Follow up on supplier offers','Confirm purchase-order acknowledgments']},
};
export function staffHome(role) { return STAFF_ROLES.includes(role) ? '/work' : role === 'distributor' ? '/distributor' : '/dashboard'; }
const APPROVALS={label:'Waiting for approval',path:'/staff/order-approvals',id:'order-approvals'};
const DROP_SHIP={label:'Drop-ship orders',path:'/staff/drop-ship',id:'drop-ship'};
const EMAILED_POS={label:'Emailed POs',path:'/staff/emailed-pos',id:'emailed-pos'};
export function staffShortcuts(role, options) {
 const list=roleShortcuts(role, options),at=list.findIndex(i=>i.id==='orders');
 const extra=['admin','sales','sales_manager'].includes(role)?[EMAILED_POS,APPROVALS,DROP_SHIP]:role==='finance'?[APPROVALS,DROP_SHIP]:[APPROVALS];
 if(at>=0)return [...list.slice(0,at+1),...extra.map(i=>({...i,group:list[at].group})),...list.slice(at+1)];
 return [list[0],...extra.map(i=>({...i,group:list[0].group})),...list.slice(1)];
}
function roleShortcuts(role, {inquiries=false,customerDirectory=false,welllink=true}={}) {
 const base=[{label:'Home',path:'/work',id:'work',group:'Your workspace'},...((((role==='admin'||role==='finance'||role?.startsWith('warehouse_'))&&welllink)||inquiries)?[{label:'WellLink',path:'/staff/welllink',id:'welllink',group:'Partner programs'}]:[]),...(['admin','finance','warehouse_operator','warehouse_manager'].includes(role)||inquiries?[{label:'Split shipments',path:'/staff/shipments',id:'shipments',group:'Daily work'}]:[])];
 if(role==='admin')return [base[0],
  {label:'Ask Beckett',path:'/admin/chat',id:'chat',group:'Your workspace'},
  {label:'Orders',path:'/admin/orders',id:'orders',group:'Store'},
  {label:'Products',path:'/admin/products',id:'products',group:'Store'},
  {label:'Inventory',path:'/admin/inventory',id:'inventory',group:'Store'},
  {label:'Customers',path:'/admin/customers',id:'customers',group:'Store'},
  {label:'Pricing schedules',path:'/admin/pricing',id:'pricing',group:'Store'},
  {label:'Quotes',path:'/admin/quotes',id:'quotes',group:'Store'},
  {label:'Inquiries',path:'/staff/inquiries',id:'inquiries',group:'Store'},
  {label:'Lead search',path:'/admin/leads',id:'leads',group:'Sales'},
  {label:'CRM',path:'/admin/crm',id:'crm',group:'Sales'},
  {label:'Warehouse app',path:'/warehouse',id:'warehouse-mobile',group:'Warehouse'},
  {label:'Pick & ship',path:'/admin/fulfillment',id:'fulfillment',group:'Warehouse'},
  {label:'Ready to ship',path:'/warehouse/labels',id:'labels',group:'Warehouse'},
  {label:'Receiving',path:'/admin/inventory/receive',id:'receiving',group:'Warehouse'},
  {label:'Split shipments',path:'/staff/shipments',id:'shipments',group:'Warehouse'},
  {label:'Advanced BI',path:'/admin/advanced-bi',id:'advanced-bi',group:'Business'},
  {label:'Finance',path:'/admin/finance',id:'finance',group:'Business'},
  {label:'Approvals',path:'/admin/decisions',id:'decisions',group:'Business'},
  {label:'WellLink',path:'/staff/welllink',id:'welllink',group:'Business'}];
 if(role==='finance')return [...base,{label:'Approvals & release',path:'/admin/decisions',id:'decisions',group:'Daily work'},{label:'Invoices & payments',path:'/admin/finance',id:'finance',group:'Daily work'},{label:'Refund reviews',path:'/admin/refund-reviews',id:'refund-reviews',group:'Daily work'}];
 if(role?.startsWith('warehouse_'))return [...base,{label:'Warehouse app',path:'/warehouse',id:'warehouse-mobile',group:'Daily work'},{label:'Ready to ship',path:'/warehouse/labels',id:'labels',group:'Daily work'},{label:'Receive a delivery',path:'/admin/inventory/receive',id:'receiving',group:'Daily work'}];
 if(['sales','sales_manager','customer_service'].includes(role))return [...base,...(['sales','sales_manager'].includes(role)?[{label:'Customer orders',path:'/sales/orders',id:'orders',group:'Daily work'},{label:'Create order',path:'/sales/orders/new',id:'new-order',group:'Daily work'},{label:'Supplier POs',path:'/sales/purchase-orders',id:'purchase-orders',group:'Daily work'}]:[]),...(customerDirectory?[{label:'Customers',path:'/rep/customers',id:'customer-directory',group:'Daily work'},{label:'Quotes',path:'/admin/quotes',id:'quotes',group:'Daily work'}]:[]),...(inquiries&&QUOTE_DESK_ROLES.includes(role)?[{label:'New quote',path:'/quote/new',id:'new-quote',group:'Daily work'}]:[]),{label:'Customer workspace',path:'/rep',id:'rep',group:'Daily work'},...(inquiries?[{label:'Inquiries',path:'/staff/inquiries',id:'inquiries',group:'Daily work'}]:[])];
 return base;
}
