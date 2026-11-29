import { Link } from 'react-router-dom';
import './design-lab.css';

const OPTIONS = [
  { id: 'a', name: 'A · Search-first', inspired: 'Grainger, McMaster-Carr, Uline', pitch: 'Fastest path to a product: big search with live results, a quick-actions card over a studio product shot, category tiles, a same-day fulfillment band, and a product page with specs, a clear price box and a “Why Unite” panel.' },
  { id: 'b', name: 'B · Editorial care', inspired: 'Awwwards medical sites (Varex, Demophorius), Aesop', pitch: 'Premium brand feel: cinematic clinician hero, an “I’m buying for…” picker that routes each buyer, full-bleed category cards, sourcing and veteran stories, and a gallery-led product page with tabs.' },
  { id: 'c', name: 'C · Modern commerce', inspired: 'Shopify, Stripe, Apple Store', pitch: 'Shopify-style: a tile grid for every main path, customer logo strip, catalog tiles, product carousel, FAQ, and a product page with size buttons, collapsible details and a buy bar that follows you.' },
  { id: 'd', name: 'D · Best of all three', inspired: 'A + B + C', pitch: 'The Unite film hero with search and an “I’m buying for…” card, the trust bar, logo strip, full-height category cards, product rail, quick order, path tiles, the shipping globe, sourcing story and FAQ. Product page: A’s gallery and specs, a sticky buy box with size buttons and a specialist card, B’s tabs and C’s follow-along buy bar.' },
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
