import { Link } from 'react-router-dom';
import { Nav } from '../components/layout/Nav.jsx';
import { HomepageFooter } from '../components/layout/HomepageFooter.jsx';
import { useSEO } from '../lib/seo.js';
import './case-study-tjs.css';

export function CaseStudyTJS() {
  useSEO({ canonical: '/case-studies/tjs' });
  return (
    <div className="tjs-page">
      <Nav overlay heroSelector=".tjs-hero" />
      <main id="main">
        <header className="tjs-hero">
          <p className="tjs-kicker">Unite Medical &nbsp; / &nbsp; Total Joint Specialists</p>
          <h1>Give patients one place to find what you recommend.</h1>
          <p>A patient preparing for knee replacement can find their surgeon’s recommendations in the TJS store,
            choose a kit or just the items they need, and have them delivered at home.</p>
          <a href="#tjs-story">See how we built it for TJS <span aria-hidden="true">↓</span></a>
        </header>
        <section id="tjs-story" aria-labelledby="tjs-results-title">
          <div className="tjs-period">
            <h2 className="tjs-kicker" id="tjs-results-title">The first eight months</h2>
            <span>April – November 2026</span>
          </div>
          <div className="tjs-stat-grid">
            <div><strong>71%</strong>of paid orders included <b>a recovery kit or two or more different products.</b></div>
            <div><strong>+73%</strong><b>Growth in paid orders</b> from the first four months to the next four.</div>
            <div><strong>13</strong><b>Recovery kits</b> tailored to hip, knee and specialty recovery needs.</div>
            <div><strong>4</strong><b>Consecutive months</b> with orders more than 50% above the initial monthly average.</div>
          </div>
          <p className="tjs-note">Based on TJS paid orders. Each month from August through November is compared with the April through July monthly average.</p>
        </section>
        <section className="tjs-program">
          <img src="/images/program-films/tjs-poster.jpg" alt="Illustration of recovery supplies prepared for packing" loading="lazy" />
          <div>
            <p className="tjs-kicker">Behind the TJS store</p>
            <h2>TJS chose the products. Unite built the program.</h2>
            <p>Our in-house team designed and built the TJS store from scratch. We developed and manufactured a private-label line of recovery products with TJS branding on the products and packaging.</p>
            <p>Unite owns and runs the site. We warehouse inventory, pick and pack orders, and ship directly to patients. The practice can recommend a kit without asking clinic staff to stock shelves or ship boxes.</p>
            <a href="https://tjs.unitemedical.net/bundles" target="_blank" rel="noopener noreferrer">Explore the TJS recovery kits <span aria-hidden="true">↗</span></a>
          </div>
        </section>
        <section className="tjs-closing">
          <div>
            <p className="tjs-kicker">For practices and hospital teams</p>
            <h2>Start with one procedure.</h2>
            <p>Bring the list you give patients before surgery. We’ll show you how it could become a branded store, which products to group into kits and what it would take to launch.</p>
          </div>
          <Link to="/contact?reason=New%20account">Plan my recovery store <span aria-hidden="true">↗</span></Link>
        </section>
      </main>
      <HomepageFooter />
    </div>
  );
}
