import { Link } from 'react-router-dom';
import './design-lab.css';

const OPTIONS = [
  { id: 'a', name: 'A · Search-first', inspired: 'Grainger, McMaster-Carr, Uline', pitch: 'Fastest path to a product. Big search with live results, quick actions, categories and a buy box with clear pricing and terms.' },
  { id: 'b', name: 'B · Editorial care', inspired: 'Awwwards medical sites (Varex, Demophorius), Aesop', pitch: 'Premium brand feel. Full-bleed film photo, “I’m buying for…” chooser that routes each buyer, numbered story sections, tabbed product page.' },
  { id: 'c', name: 'C · Modern commerce', inspired: 'Shopify, Stripe, Apple Store', pitch: 'Bento grid of the main paths, logo marquee, product rail, FAQ. Product page with option chips, accordions and a sticky buy bar.' },
];

export function DesignLab() {
  return (
    <div className="dl dl-lab"><main className="dl-wrap">
      <p className="a-kicker">Unite Medical · design options</p>
      <h1>Pick a direction</h1>
      <p className="lab-lede">Each option uses the real catalog, prices and links. Open the landing page and a product page for each.</p>
      <div className="lab-grid">{OPTIONS.map((o) => (
        <article key={o.id} className="lab-card">
          <h2>{o.name}</h2><small>Inspired by {o.inspired}</small><p>{o.pitch}</p>
          <div><Link className="dl-btn dl-btn-primary" to={`/design/${o.id}`}>Landing page</Link><Link className="dl-btn" to={`/design/${o.id}/products/APN%203001`}>Product page</Link><Link className="dl-btn" to={`/design/${o.id}/products/VA1S50S`}>Brace product</Link></div>
        </article>))}
      </div>
      <p className="lab-lede"><Link to="/">Current landing page</Link> · <Link to="/products/APN%203001">Current product page</Link></p>
    </main></div>
  );
}
