import { Link, useNavigate, useParams } from 'react-router-dom';
import { Nav } from '../components/layout/Nav.jsx';
import { Footer } from '../components/layout/Footer.jsx';
import { OrderShipmentSummary, OrderTrackingTimeline } from '../components/account/OrderTracking.jsx';
import { OrderStatusBadges } from '../components/account/OrderStatusBadges.jsx';
import { auth } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { fmt } from '../lib/format.js';
import { accountShipmentDetails } from '../lib/accountShipmentDetails.js';
import { buildReorder, addReorderLinesToCart } from '../lib/reorder.js';
import { useSEO } from '../lib/seo.js';
import { useViewport } from '../lib/viewport.js';
import '../styles/workspace.css';

function orderNumber(order) {
  const value = String(order.source_order_number || order.id);
  return value.startsWith('#') ? value : `#${value}`;
}

function amount(value) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

export function AccountOrderDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const session = auth.use();
  const { isMobile } = useViewport();
  const orgId = String(session?.org_id || '');
  const org = db.useRow('organizations', orgId) || { id: orgId };
  const candidate = db.useRow('orders', id);
  const order = orgId && candidate && String(candidate.customer_id || '') === orgId ? candidate : null;
  const scopedOrderId = order?.id || '__none__';
  const items = db.useTable('order_items', { where: { order_id: scopedOrderId } });
  const shipments = db.useTable('shipments', { where: { order_id: scopedOrderId } });
  const shipmentDetails = order ? accountShipmentDetails(order, shipments, items) : [];
  const invoices = db.useTable('invoices', { where: { order_id: scopedOrderId } });
  const address = order?.ship_to_address_id ? db.get('addresses', order.ship_to_address_id) : null;
  const shipTo = address && String(address.org_id || '') === orgId ? address : null;
  const invoice = invoices.find((row) => String(row.customer_id || orgId) === orgId);
  const quantity = items.reduce((total, item) => total + amount(item.qty), 0);
  const quantityLabel = `${quantity} ${quantity === 1 ? 'item' : 'items'}`;
  const subtotal = amount(order?.subtotal ?? items.reduce((total, item) => total + amount(item.ext_price ?? amount(item.qty) * amount(item.unit_price)), 0));
  const shipping = amount(order?.freight ?? order?.shipping_cost);
  const tax = amount(order?.tax);
  const cardFee = amount(order?.card_surcharge ?? order?.card_fee);
  const total = amount(order?.total ?? subtotal + shipping + tax + cardFee);
  useSEO({ title: order ? `Order ${orderNumber(order)}` : 'Order details', noindex: true });

  function buyAgain() {
    const skipped = addReorderLinesToCart(buildReorder(order.id, org));
    navigate('/cart', { state: { reorderSkipped: skipped } });
  }

  return (
    <>
      <Nav />
      <main id="main" className="um-workspace">
        {!order ? (
          <section className="ws-card">
            <Link to="/dashboard">← Your account</Link>
            <h1>Order unavailable</h1>
            <p>This order is not available for your account.</p>
          </section>
        ) : (
          <>
            <header className="ws-header">
              <div>
                <Link to="/dashboard">← Your account</Link>
                <div className="ws-eyebrow" style={{ marginTop: 16 }}>ORDER {orderNumber(order)}</div>
                <h1>{orderNumber(order)}</h1>
                <p>Placed {order.placed_at || order.created_at ? fmt.date(order.placed_at || order.created_at) : 'date unavailable'} · {quantityLabel}</p>
                <OrderStatusBadges order={order} />
              </div>
              <div className="ws-actions">
                <button type="button" className="ws-button primary" onClick={buyAgain}>Buy again</button>
                {invoice
                  ? <Link className="ws-button" to={`/invoices/${encodeURIComponent(invoice.id)}/print`}>View invoice</Link>
                  : <Link className="ws-button" to="/account/invoices">Invoices and receipts</Link>}
                {shipments.length > 0 && <Link className="ws-button" to={`/orders/${encodeURIComponent(order.id)}/track`}>Live tracking</Link>}
              </div>
            </header>

            <div className="ws-split" style={{ gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1.5fr) minmax(280px,1fr)' }}>
              <section className="ws-card">
                <h2>Items</h2>
                {!items.length ? <p className="ws-empty">No line items are available for this order.</p> : (
                  <div className="ws-scroll">
                    <table className="ws-table">
                      <thead><tr><th>Product</th><th>SKU</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead>
                      <tbody>
                        {items.map((item) => (
                          <tr key={item.id}>
                            <td>{item.name || item.sku}</td>
                            <td>{item.sku || '—'}</td>
                            <td>{item.qty}</td>
                            <td>{fmt.money(amount(item.unit_price))}</td>
                            <td>{fmt.money(amount(item.ext_price ?? amount(item.qty) * amount(item.unit_price)))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div style={{ display: 'grid', gap: 9, maxWidth: 360, margin: '20px 0 0 auto' }}>
                  <AmountRow label="Subtotal" value={subtotal} />
                  <AmountRow label="Shipping" value={shipping} />
                  <AmountRow label="Tax" value={tax} />
                  <AmountRow label="Card fee" value={cardFee} />
                  <AmountRow label="Total" value={total} emphasized />
                </div>
              </section>

              <section className="ws-card">
                <h2>Shipping address</h2>
                {shipTo ? (
                  <address style={{ fontStyle: 'normal', lineHeight: 1.6 }}>
                    {shipTo.recipient && <>{shipTo.recipient}<br /></>}
                    {shipTo.company && <>{shipTo.company}<br /></>}
                    {shipTo.line1}{shipTo.line2 && <><br />{shipTo.line2}</>}<br />
                    {shipTo.city}, {shipTo.state} {shipTo.zip}<br />
                    {shipTo.country}
                  </address>
                ) : <p className="ws-muted">Shipping address unavailable.</p>}
                {order.po_number && <p><strong>PO number</strong><br />{order.po_number}</p>}
              </section>
            </div>

            <section className="ws-card">
              <h2>Tracking &amp; fulfillment</h2>
              {shipmentDetails.length ? shipmentDetails.map(({ plan, shipment, items: shipmentItems, cancelled }, index) => (
                <div className="ws-details" key={shipment?.id || plan?.id || index}>
                  <OrderShipmentSummary
                    shipment={shipment}
                    plan={plan}
                    items={shipmentItems}
                    shipmentIndex={index + 1}
                    shipmentCount={shipmentDetails.length}
                    compact
                  />
                  {cancelled
                    ? <p className="ws-muted">Cancelled</p>
                    : shipment
                      ? <OrderTrackingTimeline order={order} shipment={shipment} isMobile={isMobile} compact />
                      : <p className="ws-muted">Tracking details will appear when this shipment ships.</p>}
                </div>
              )) : <p className="ws-empty">Tracking details will appear when this order ships.</p>}
            </section>
          </>
        )}
      </main>
      <Footer />
    </>
  );
}

function AmountRow({ label, value, emphasized = false }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, borderTop: emphasized ? '1px solid var(--ws-line)' : undefined, paddingTop: emphasized ? 10 : 0, fontWeight: emphasized ? 700 : 400 }}>
      <span>{label}</span><span>{fmt.money(value)}</span>
    </div>
  );
}
