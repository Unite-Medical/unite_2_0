import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STOREFRONT_PRODUCTS } from '../src/lib/storefrontCatalog.js';
import { captureCrossReferences, matchShortageList } from '../src/lib/matching.js';
import { auth } from '../src/lib/auth.js';
import { cartStore } from '../src/store/cart.js';
import { db } from '../src/lib/db.js';

const one = (text, email) => matchShortageList(text, email).lines[0];
function review(line) {
  assert.equal(line.status, 'sourcing', line.raw);
  assert.equal(line.match, null);
  assert.deepEqual(line.alternates, []);
}

test('the real Try a sample preserves all quantities and never suggests an unapproved alternative', () => {
  const page = readFileSync(new URL('../src/pages/ShortageMatch.jsx', import.meta.url), 'utf8');
  const sample = page.split('const SAMPLE = `')[1].split('`')[0];
  const {lines, summary} = matchShortageList(sample);
  assert.deepEqual(lines.map(l => l.qty), [12, 4, 6, 10, 2]);
  assert.equal(summary.equivalent, 0);
  review(lines[0]); // box and case are different orderable SKUs
  assert.equal(lines[1].match.sku, 'WFLUAB-POC-25');
  assert.equal(lines[2].code, 'KGN-200');
  review(lines[2]);
  review(lines[3]);
  review(lines[4]); // no gown size
});

test('glove size and sales unit must resolve to the same catalog variant', () => {
  for (const [size, number] of [['small',1],['medium',2],['large',3],['extra-large',4],['XL',4],['L',3]]) {
    const box = one('12 boxes of nitrile exam gloves, ' + size);
    assert.equal(box.match?.sku, 'APN 300' + number, size);
    assert.equal(box.match.parentSku, 'APN 3001');
    assert.equal(box.qty, 12);
    const cases = one('nitrile examination gloves ' + size + ', 3 cases');
    assert.equal(cases.match?.sku, 'APN 300' + number + '-C', size);
    assert.equal(cases.qty, 3);
  }
  review(one('NGPF7000 large'));
  review(one('nitrile exam gloves size unknown'));
  review(one('large small nitrile exam gloves 12 boxes'));
  review(one('nitrile exam gloves 12 boxes'));
});

test('unrelated and combination tests cannot stand in for a requested test', () => {
  for (const query of ['strep a test cassettes x10','STREP A rapid test','rapid test','RSV test','COVID-19 rapid flu strep test','WFLUAB-POC-25 strep test','flu rapid test 99ct']) review(one(query));
  assert.equal(one('flu rapid test 25ct 4 boxes').match.sku, 'WFLUAB-POC-25');
});

test('machine suggestions, cross-customer references and conflicting approved attributes cannot override the request', () => {
  const buyer = 'buyer@example.test';
  db.insert('cross_references', {id:'unvalidated', customer_code:'ZZ-9901', unite_sku:'NGPF7000', validated:false, submitted_by:buyer});
  review(one('ZZ-9901', buyer));
  captureCrossReferences({lines:[], requestId:'r-test', email:buyer, approvedPairs:[{customer_code:'ZZ-8801',unite_sku:'NGPF7000'}]});
  review(one('ZZ-8801'));
  review(one('ZZ-8801', 'other@example.test'));
  review(one('ZZ-8801 large', buyer));
  assert.equal(one('ZZ-8801', buyer).match.sku, 'NGPF7000');
});

test('every public variant resolves by SKU, except ambiguous codes which require review', () => {
  const skus = STOREFRONT_PRODUCTS.flatMap(p => p.variants?.length > 1 ? p.variants.map(v => v.sku) : [p.sku]).filter(Boolean);
  const grouped = Map.groupBy(skus, sku => sku.toUpperCase().replace(/[^A-Z0-9]/g, ''));
  for (const values of grouped.values()) {
    const line = one(values[0]);
    if (values.length > 1) review(line);
    else assert.equal(line.match?.sku, values[0]);
  }
});

test('pack counts and multi-part SKUs stay separate from requested quantities', () => {
  for (const [query, qty] of [['APN 3003, 12 boxes', 12], ['APN 3003, qty 12', 12],
    ['12 boxes of 100 nitrile exam gloves large', 12], ['nitrile exam gloves large, box of 100', 1]]) {
    const line = one(query);
    assert.equal(line.match?.sku, 'APN 3003', query);
    assert.equal(line.qty, qty, query);
  }
  review(one('APN 3003 small'));
  review(one('APN 3003, 12 cases'));
  review(one('nitrile exam gloves large, box of 250'));
});

test('an approved test account keeps the matched variant and quantity in the cart', t => {
  t.mock.method(auth, 'current', () => ({user_id:'test-buyer', role:'customer', approval_status:'approved'}));
  db.insert('account_prices', {id:'test-price', sku:'APN 3003', quantity:1, unit_price:2});
  const {match, qty} = one('12 boxes of nitrile exam gloves large');
  assert.equal(cartStore.add(match.parentSku, qty, {sku:match.sku, title:match.variantTitle}).ok, true);
  const [line] = cartStore.items;
  assert.equal(line.sku, 'APN 3003');
  assert.equal(line.qty, 12);
  assert.equal(line.variant_title, 'Large / Box of 100');
});
