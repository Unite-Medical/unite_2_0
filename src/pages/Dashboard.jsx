import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Nav } from '../components/layout/Nav.jsx';
import { OrderStatusBadges } from '../components/account/OrderStatusBadges.jsx';
import { auth } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { fmt } from '../lib/format.js';
import { addReorderLinesToCart, buildReorder } from '../lib/reorder.js';
import { useSEO } from '../lib/seo.js';
import { workspaceRequest } from '../lib/workspaceRequest.js';
import '../styles/workspace.css';
export function Dashboard() {
  const navigate = useNavigate();
  const session = auth.use();
  const orgId = session?.org_id;
  const org = db.get('organizations', orgId) || { id: orgId };
  const orders = db.useTable('orders', { where: { customer_id: orgId }, orderBy: 'placed_at', dir: 'desc' });
  const orderIds = new Set(orders.map((order) => order.id));
  const itemCounts = new Map();
  for (const item of db.useTable('order_items')) {
    if (orderIds.has(item.order_id)) itemCounts.set(item.order_id, (itemCounts.get(item.order_id) || 0) + Number(item.qty || 0));
  }
  const [search, setSearch] = useState('');
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  useSEO({ title: 'Your account', noindex: true });

  useEffect(() => {
    if (!showHistory) return undefined;
    let active = true;
    workspaceRequest('/api/account/legacy-orders')
      .then((result) => {
        if (active) { setHistory(result.orders); setError(''); }
      })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [showHistory]);

  const visible = orders.filter((order) => (
    `${order.id} ${order.source_order_number || ''}`.toLowerCase().includes(search.toLowerCase())
  ));
  const displayed = visible.slice(0, 5);

  function buyAgain(order) {
    const skipped = addReorderLinesToCart(buildReorder(order.id, org));
    navigate('/cart', { state: { reorderSkipped: skipped } });
  }

  const accountCards = [
    ['Invoices and receipts', 'View your payment records.', '/account/invoices'],
    ['Tax documents', 'Upload an exemption certificate.', '/account/documents'],
    ['Account details', 'Manage your team and company details.', '/account/settings'],
    ['Payment methods', 'View or manage cards saved for checkout.', '/account/settings#payment'],
    ['Addresses', 'Manage saved delivery addresses.', '/account/settings#addresses'],
  ];

  return (
    <>
      <Nav />
      <main id="main" className="um-workspace">
        <header className="ws-header">
          <div>
            <div className="ws-eyebrow">{org?.name || 'Unite Medical'}</div>
            <h1>Your account</h1>
            <p>Orders, invoices and account details in one place.</p>
          </div>
          <div className="ws-actions">
            <Link className="ws-button primary" to="/catalog">Browse products</Link>
            <Link className="ws-button" to="/portal/quote">Request a quote</Link>
          </div>
        </header>

        <div className="ws-grid">
          {accountCards.map(([title, detail, path]) => (
            <section className="ws-card" key={path}>
              <h2>{title}</h2>
              <p>{detail}</p>
              <Link to={path}>Open →</Link>
            </section>
          ))}
        </div>

        <section className="ws-card">
          <h2>Your orders</h2>
          <label>Find an order<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Order number" /></label>
          {!visible.length ? (
            <p className="ws-empty">{search ? 'No matching orders.' : 'No orders are loaded for this account yet.'}</p>
          ) : (
            <ul className="ws-list">
              {displayed.map((order) => {
                const count = itemCounts.get(order.id) || 0;
                return (
                  <li className="ws-row" key={order.id} style={{ alignItems: 'flex-start' }}>
                    <div style={{ display: 'grid', gap: 8, minWidth: 0, flex: 1 }}>
                      <Link to={`/account/orders/${encodeURIComponent(order.id)}`}>{order.source_order_number || order.id}</Link>
                      <p style={{ margin: 0 }}>{fmt.date(order.placed_at || order.created_at)} · {count} {count === 1 ? 'item' : 'items'} · {fmt.money(order.total)}</p>
                      <OrderStatusBadges order={order} />
                    </div>
                    <button type="button" className="ws-button" onClick={() => buyAgain(order)}>Buy again</button>
                  </li>
                );
              })}
            </ul>
          )}
          {visible.length > displayed.length && (
            <div className="ws-actions" style={{ marginTop: 16 }}>
              <Link className="ws-button" to="/account/reorder?tab=reorder">View all →</Link>
            </div>
          )}
        </section>

        <section className="ws-card">
          <button className="ws-button" aria-expanded={showHistory} onClick={() => setShowHistory((value) => !value)}>
            {showHistory ? 'Hide earlier Shopify orders' : 'View earlier Shopify orders'}
          </button>
          {showHistory && (
            <>
              <p style={{ marginTop: 16 }}>Historical orders are read-only. Contact Unite for help with an outstanding order.</p>
              {error ? <p role="alert" className="ws-error">{error}</p>
                : history === null ? <p role="status">Loading history…</p>
                  : !history.length ? <p>No historical orders are available for this account.</p>
                    : history.map((order) => (
                      <details className="ws-details" key={order.order_number}>
                        <summary>{order.order_number} · {order.created_at ? fmt.date(order.created_at) : 'Date unavailable'}</summary>
                        <p>{order.fulfillment_status || 'Status unavailable'}</p>
                        <ul>{order.lines.map((line, index) => <li key={index}>{line.quantity} × {line.name || line.sku}</li>)}</ul>
                      </details>
                    ))}
            </>
          )}
        </section>

        <section className="ws-card">
          <h2>Need help?</h2>
          <p>{org?.account_rep ? `Your account contact is ${org.account_rep}.` : 'Our team can help with pricing, delivery or account access.'}</p>
          <div className="ws-actions">
            <Link className="ws-button" to="/contact">Contact Unite</Link>
            <Link to="/account/quotes">Your quotes</Link>
            <Link to="/account/team">Team access</Link>
          </div>
        </section>
      </main>
    </>
  );
}
