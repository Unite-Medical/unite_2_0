import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { searchProducts, imageFor } from './designData.js';
import { categorize } from '../../lib/taxonomy.js';

export function SearchBox({ option, placeholder = 'Search gloves, braces, rapid tests, SKUs…', className = '' }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const navigate = useNavigate();
  const results = searchProducts(q);
  const href = (p) => `/design/${option}/products/${encodeURIComponent(p.sku)}`;
  const listId = `dl-sr-${option}`;
  const submit = (e) => { e.preventDefault(); if (active >= 0 && results[active]) navigate(href(results[active])); else navigate(`/catalog?q=${encodeURIComponent(q)}`); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); setOpen(true); setActive((a) => (a + 1) % results.length); }
    else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); setActive((a) => (a <= 0 ? results.length - 1 : a - 1)); }
    else if (e.key === 'Escape') { setOpen(false); setActive(-1); }
  };
  const searching = q.trim().length >= 2;
  return (
    <form className={`dl-search ${className}`} role="search" onSubmit={submit} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2"/><path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
      <input aria-label="Search products" role="combobox" aria-autocomplete="list" aria-expanded={open && searching} aria-controls={listId} aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined} value={q} onChange={(e) => { setQ(e.target.value); setActive(-1); setOpen(true); }} onKeyDown={onKey} placeholder={placeholder} autoComplete="off" spellCheck={false} />
      <button type="submit">Search</button>
      {open && searching && (results.length > 0 ? (
        <div className="dl-search-results">
          <ul id={listId} role="listbox" aria-label="Matching products">
            {results.map((p, i) => (
              <li key={p.sku} id={`${listId}-${i}`} role="option" aria-selected={active === i}><Link to={href(p)} className={active === i ? 'is-active' : ''} onMouseEnter={() => setActive(i)}>
                {imageFor(p) ? <img src={imageFor(p)} alt="" /> : <span className="dl-thumb-empty" />}
                <span><b>{p.name}</b><small>{categorize(p)} · SKU {p.sku}</small></span>
              </Link></li>
            ))}
          </ul>
          <Link className="dl-search-all" to={`/catalog?q=${encodeURIComponent(q)}`}>See all results for “{q.trim()}” <Arrow /></Link>
        </div>
      ) : (
        <div className="dl-search-results dl-search-empty"><p>No exact match for “{q.trim()}”.</p><Link to="/quote?path=source">We can source it for you <Arrow /></Link></div>
      ))}
    </form>
  );
}

export function Arrow() {
  return <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16"><path d="M4 10h11m-4-4 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}

export function Check() {
  return <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16"><path d="m5 10.5 3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}

export function ProductCard({ product, option, className = 'dl-card' }) {
  const img = imageFor(product);
  return (
    <Link className={className} to={`/design/${option}/products/${encodeURIComponent(product.sku)}`}>
      <div className="dl-card-media">{img ? <img src={img} alt="" /> : <span>Image coming soon</span>}</div>
      <div className="dl-card-body">
        <small>{categorize(product)}</small>
        <h3>{product.name}</h3>
        <span className="dl-card-cta">View details <Arrow /></span>
      </div>
    </Link>
  );
}

export function QtyStepper({ qty, setQty }) {
  const set = (n) => setQty(Math.max(1, Math.min(100000, Number(n) || 1)));
  return (
    <div className="dl-qty">
      <button type="button" aria-label="Decrease quantity" onClick={() => set(qty - 1)}>−</button>
      <input aria-label="Quantity" inputMode="numeric" value={qty} onChange={(e) => set(e.target.value)} />
      <button type="button" aria-label="Increase quantity" onClick={() => set(qty + 1)}>+</button>
    </div>
  );
}

export function TierTable({ d }) {
  if (!d.hasPrice || d.tiers.length < 2) return null;
  return (
    <table className="dl-tiers"><caption>Volume pricing</caption><tbody>
      {d.tiers.map((t) => <tr key={t.quantity} className={Number(t.quantity || 1) <= d.qty ? 'is-hit' : ''}><th>{Number(t.quantity || 1)}+ units</th><td>${Number(t.unit_price).toFixed(2)}</td></tr>)}
    </tbody></table>
  );
}

export function useCutoff() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  const et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const day = et.getDay(); const mins = et.getHours() * 60 + et.getMinutes(); const left = 14 * 60 - mins;
  if (day > 0 && day < 6 && left > 0) return { open: true, label: `Order in ${Math.floor(left / 60)}h ${left % 60}m to ship today` };
  const next = day === 5 || day === 6 ? 'Monday' : day === 0 ? 'Monday' : 'tomorrow';
  return { open: false, label: `Order now, ships ${next} morning` };
}

export function Cutoff({ className = '' }) {
  const c = useCutoff();
  return <span className={`dl-cutoff ${c.open ? 'is-open' : ''} ${className}`}><span className="a-dot" />{c.label}</span>;
}
