import { useState } from 'react';
import { Link } from 'react-router-dom';
import { STOREFRONT_PRODUCTS } from '../../lib/storefrontCatalog.js';
import { auth } from '../../lib/auth.js';
import { db } from '../../lib/db.js';
import { commerceAccessFor } from '../../lib/accessPolicy.js';
import { cartStore } from '../../store/cart.js';
import { Arrow, Check } from './shared.jsx';

export function useBuyer() {
  const session = auth.use();
  const organization = db.useRow('organizations', session?.org_id || '__anonymous__');
  const commerce = commerceAccessFor(session, organization);
  return { session, canCart: Boolean(commerce.can_use_cart && commerce.can_view_prices) };
}

const norm = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, ' ');
function findSku(code) {
  const c = norm(code);
  for (const p of STOREFRONT_PRODUCTS) {
    if (norm(p.sku) === c) return { product: p };
    const v = (p.variants || []).find((x) => norm(x.sku) === c);
    if (v) return { product: p, variant: v };
  }
  return null;
}
export function parseLines(text) {
  return text.split(/\n|;/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^(.+?)[\s,\t]+x?(\d+)$/i);
    const code = m ? m[1].replace(/,$/, '') : line; const qty = m ? Number(m[2]) : 1;
    return { line, code, qty, hit: findSku(code) || findSku(line) };
  });
}

export function QuickOrder({ option, className = '' }) {
  const { session, canCart } = useBuyer();
  const [text, setText] = useState('');
  const [done, setDone] = useState(0);
  const rows = parseLines(text);
  const hits = rows.filter((r) => r.hit); const misses = rows.filter((r) => !r.hit);
  const add = () => { hits.forEach(({ hit, qty }) => cartStore.add(hit.product.sku, qty, hit.variant ? { sku: hit.variant.sku, title: hit.variant.title } : undefined)); setDone(hits.length); setText(''); };
  return (
    <div className={`dl-qo ${className}`}>
      <div className="dl-qo-copy">
        <p className="dl-eyebrow">Quick order</p>
        <h2>Know your SKUs? Paste the whole order.</h2>
        <p>One line per item, like <code>APN 3001, 20</code>. We match every SKU and size, and anything we don’t stock goes straight to sourcing.</p>
        <ul className="dl-qo-points"><li><Check />Your contract pricing applies</li><li><Check />PO number and Net-30 at checkout</li><li><Check />Save it as a list for next month</li></ul>
      </div>
      <div className="dl-qo-box">
        <label htmlFor={`qo-${option}`} className="dl-sr">SKUs and quantities</label>
        <textarea spellCheck={false} autoCorrect="off" autoCapitalize="characters" id={`qo-${option}`} value={text} onChange={(e) => { setText(e.target.value); setDone(0); }} rows={5} placeholder={'APN 3001, 20\nVA1S50S-M 6\nWFLUAB-POC-25 x4'} />
        {rows.length > 0 && (
          <ul className="dl-qo-rows" aria-live="polite">
            {rows.slice(0, 6).map((r) => <li key={r.line} className={r.hit ? 'ok' : 'miss'}><span>{r.hit ? (r.hit.variant?.title ? `${r.hit.product.name} · ${r.hit.variant.title}` : r.hit.product.name) : r.code}</span><b>{r.hit ? `× ${r.qty}` : 'Not stocked, we’ll source it'}</b></li>)}
            {rows.length > 6 && <li className="more">+ {rows.length - 6} more</li>}
          </ul>
        )}
        <div className="dl-qo-actions">
          {canCart
            ? <button type="button" className="dl-btn dl-btn-primary" disabled={!hits.length} onClick={add}>Add {hits.length || ''} item{hits.length === 1 ? '' : 's'} to cart</button>
            : <Link className="dl-btn dl-btn-primary" to={session ? '/account/order' : `/login?next=${encodeURIComponent('/account/order')}`}>{session ? 'Open quick order' : 'Sign in to order'} <Arrow /></Link>}
          {misses.length > 0 && <Link className="dl-btn dl-btn-ghost" to="/quote?path=source">Source {misses.length} item{misses.length === 1 ? '' : 's'}</Link>}
          {done > 0 && <Link className="dl-qo-done" to="/cart">{done} added · View cart <Arrow /></Link>}
        </div>
        <p className="dl-qo-foot">Or upload your usage report and we’ll build it: <Link to="/quote?path=source">send a list</Link></p>
      </div>
    </div>
  );
}

const WAYS = [
  ['Contract pricing', 'Your agreed price on every product and every size, with volume breaks shown before you add to cart.'],
  ['Pay your way', 'Card, ACH or Net-30 terms for approved accounts. Add your PO number to every order.'],
  ['Your whole team', 'Invite buyers and viewers. Owners control who can order, and every order is logged.'],
  ['Reorder in seconds', 'Buy again from any past order, keep saved lists and order by SKU.'],
  ['Invoices and documents', 'Invoices, packing slips, spec sheets and compliance paperwork in your account.'],
  ['Government and VA', 'VA MSPV BPA 36C24123A0077, TAA-ready products and GSA buyers supported.'],
];
export function WaysToBuy({ className = '' }) {
  return (
    <div className={`dl-ways ${className}`}>
      <div className="dl-ways-head"><p className="dl-eyebrow">Built for business buying</p><h2>Everything procurement asks for, already in your account.</h2><Link className="dl-btn dl-btn-primary" to="/register">Open a business account <Arrow /></Link></div>
      <ol className="dl-ways-grid" data-reveal-group>{WAYS.map(([t, b], i) => <li key={t}><span>{String(i + 1).padStart(2, '0')}</span><h3>{t}</h3><p>{b}</p></li>)}</ol>
    </div>
  );
}

export function ProductB2B({ d, className = '' }) {
  const p = d.product;
  const facts = [
    ['Sold as', p.pack_size && p.pack_size !== '1 ea' ? p.pack_size : 'Each, case quantities on quote'],
    ['Minimum order', p.moq > 1 ? `${p.moq} units` : 'No minimum'],
    p.hcpcs && p.hcpcs !== '—' ? ['HCPCS', p.hcpcs] : null,
    ['Origin', p.country_of_origin === 'US' ? 'Made in USA' : (p.country_of_origin || 'See spec sheet')],
    ['Ships from', 'Lithia Springs, GA · by 2pm ET'],
  ].filter(Boolean);
  return (
    <section className={`dl-pb2b ${className}`} data-reveal>
      <div className="dl-pb2b-facts"><p className="dl-eyebrow">Buying details</p><dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></div>
      <div className="dl-pb2b-actions">
        <Link to={d.quotePath}><b>Volume or standing order</b><span>Cases, pallets or a monthly delivery at a set price.</span><Arrow /></Link>
        <Link to={d.session ? '/account/reorder' : '/register'}><b>{d.session ? 'Add to a saved list' : 'Save to a reorder list'}</b><span>{d.session ? 'Keep it with the items you order every month.' : 'Free business account, approved within one business day.'}</span><Arrow /></Link>
        <Link to="/contact"><b>Spec sheet, IFU or SDS</b><span>Product paperwork for your formulary or value committee.</span><Arrow /></Link>
        <div className="dl-pb2b-pay"><span>Card</span><span>ACH</span><span>Net-30</span><span>PO number</span></div>
      </div>
    </section>
  );
}
