import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { searchProducts, imageFor } from './designData.js';
import { categorize } from '../../lib/taxonomy.js';

export function SearchBox({ option, placeholder = 'Search gloves, braces, rapid tests, SKUs…', className = '' }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const results = searchProducts(q);
  const submit = (e) => { e.preventDefault(); navigate(`/catalog?q=${encodeURIComponent(q)}`); };
  return (
    <form className={`dl-search ${className}`} role="search" onSubmit={submit} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2"/><path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
      <input aria-label="Search products" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} />
      <button type="submit">Search</button>
      {open && results.length > 0 && (
        <ul className="dl-search-results" role="listbox">
          {results.map((p) => (
            <li key={p.sku}><Link to={`/design/${option}/products/${encodeURIComponent(p.sku)}`}>
              {imageFor(p) ? <img src={imageFor(p)} alt="" /> : <span className="dl-thumb-empty" />}
              <span><b>{p.name}</b><small>{categorize(p)} · SKU {p.sku}</small></span>
            </Link></li>
          ))}
        </ul>
      )}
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
