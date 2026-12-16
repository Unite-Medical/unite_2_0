// Catalog search uses relevance scores. Orderable shortage requests use
// stricter checks against the public catalog, including the exact variant.
import { isStorefrontSku, shortageCandidate } from './shortageCandidates.js';
import { REAL_PRODUCTS } from '../data/realCatalog.js';
import { db } from './db.js';
import { availability } from './wms/availability.js';

/* ------------------------------------------------------------------ */
/* Tokenizing                                                          */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'for', 'and', 'or', 'with', 'by', 'per', 'to', 'in',
  'box', 'case', 'each', 'ea', 'pack', 'pk', 'ct', 'count', 'unit', 'units',
  'need', 'needed', 'qty', 'quantity', 'backorder', 'backordered', 'b/o',
]);

// Domain synonyms — buyers write "flu test", catalog says "influenza".
const SYNONYMS = {
  flu: 'influenza',
  exam: 'examination',
  gloves: 'glove',
  braces: 'brace',
  tests: 'test',
  kits: 'kit',
  masks: 'mask',
  gowns: 'gown',
  strep: 'strep',
  covid: 'covid',
  knee: 'knee',
  ankle: 'ankle',
  wrist: 'wrist',
  back: 'back',
  nitrile: 'nitrile',
  latex: 'latex',
  xl: 'xlarge',
};

export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .map((t) => SYNONYMS[t] || t)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t) && !/^\d+$/.test(t));
}

const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* ------------------------------------------------------------------ */
/* Search index (built once per session)                               */
/* ------------------------------------------------------------------ */

let INDEX = null;

function buildIndex() {
  if (INDEX) return INDEX;
  INDEX = REAL_PRODUCTS.map((p) => ({
    product: p,
    sku: normCode(p.sku),
    hcpcs: normCode(p.hcpcs && p.hcpcs !== '—' ? p.hcpcs : ''),
    nameTokens: new Set(tokenize(p.name)),
    bodyTokens: new Set(tokenize(`${p.product_type || ''} ${(p.tags || []).join(' ')} ${p.summary || ''}`)),
    category: p.category,
  }));
  return INDEX;
}

/* ------------------------------------------------------------------ */
/* Scoring                                                             */
/* ------------------------------------------------------------------ */

function scoreEntry(entry, tokens, code) {
  let score = 0;
  if (code) {
    if (entry.sku === code) return 100;                       // exact SKU
    if (entry.hcpcs && entry.hcpcs === code) score += 40;     // HCPCS match
    else if (entry.sku.includes(code) && code.length >= 4) score += 25;
  }
  let nameHits = 0;
  let bodyHits = 0;
  for (const t of tokens) {
    if (entry.nameTokens.has(t)) nameHits += 1;
    else if (entry.bodyTokens.has(t)) bodyHits += 1;
  }
  if (tokens.length) {
    score += (nameHits / tokens.length) * 50;   // coverage of the query
    score += Math.min(bodyHits, 3) * 4;
    if (nameHits >= 2) score += 8;              // multi-token name agreement
  }
  return score;
}

/**
 * Rank the stocked catalog against a free-text query (+ optional code).
 * Returns [{ product, score }] best-first.
 */
export function rankCatalog(query, { code = '', limit = 5 } = {}) {
  const idx = buildIndex();
  const tokens = tokenize(query);
  const nCode = normCode(code);
  if (!tokens.length && !nCode) return [];
  return idx
    .map((e) => ({ product: e.product, score: scoreEntry(e, tokens, nCode) }))
    .filter((r) => r.score >= 12)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * Stocked functional equivalents for a known catalog product:
 * same category first, ranked by shared name/body tokens.
 */
export function findSubstitutes(product, limit = 4) {
  if (!product) return [];
  const idx = buildIndex();
  const tokens = new Set(tokenize(`${product.name} ${product.product_type || ''}`));
  return idx
    .filter((e) => e.product.sku !== product.sku)
    .map((e) => {
      let shared = 0;
      for (const t of tokens) if (e.nameTokens.has(t) || e.bodyTokens.has(t)) shared += 1;
      let score = shared * 10;
      if (e.category === product.category) score += 25;
      if (e.product.product_type && e.product.product_type === product.product_type) score += 20;
      return { product: e.product, score };
    })
    .filter((r) => r.score >= 35)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.product);
}

/* ------------------------------------------------------------------ */
/* Shortage-list parsing                                               */
/* ------------------------------------------------------------------ */

/**
 * Parse one pasted line into { raw, qty, code, desc }.
 * Handles common shapes:
 *   "12 x nitrile exam gloves large"
 *   "KGN-200, qty 6"
 *   "A4466  back brace  24"
 *   "Influenza A&B rapid test (25ct) — 4 boxes"
 */
function parseLine(raw) {
  let s = raw.trim().replace(/\s{2,}|\t+/g, '  ');
  let qty = null;
  // Some SKUs are numeric or end in a space and a number (e.g. APN 3003).
  if (isStorefrontSku(s)) return { raw: raw.trim(), qty: 1, code: s, desc: s };

  // Keep SKUs with embedded spaces intact while removing the quantity.
  const tokens = s.split(/[\s,;|]+/);
  let embedded = '';
  for (let width = 3; width >= 1 && !embedded; width--) {
    for (let i = 0; i <= tokens.length - width; i++) {
      const value = tokens.slice(i, i + width).join(' ');
      if (isStorefrontSku(value)) { embedded = value; break; }
    }
  }

  // "qty 12" / "x12" / "12x" / trailing bare integer
  const qtyPatterns = [
    /\b(\d{1,5})\s+(?=box(?:es)?\b|cases?\b|packs?\b)/i,
    /\bqty[.:\s]*(\d{1,5})\b/i,
    /\bx\s?(\d{1,5})\b/i,
    /^(\d{1,5})\s?x\b/i,
    /^(\d{1,5})(?=\s|,)/,
    /[,\s](\d{1,5})\s*$/,
  ];
  for (const re of qtyPatterns) {
    const m = s.match(re);
    if (!m || /\b(?:level|of)\s+\d+$/i.test(s.slice(0, m.index + m[0].length))) continue;
    if (embedded && !s.replace(m[0], ' ').replace(/[,;|\s]+/g, ' ').includes(embedded)) continue;
    qty = Number(m[1]);
    s = s.replace(m[0], ' ');
    break;
  }

  const desc = s.replace(/[,;|]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  // A count like 25ct is a pack specification, not an item number.
  const part = desc.split(/\s+/).find(t => /\d/.test(t) && normCode(t).length >= 4 &&
    !/^\d+(?:ct|ml|mm|mil|oz|pk|g|mg|in)$/i.test(t) && !/^covid-?19$/i.test(t) &&
    (isStorefrontSku(t) || /^[a-z]+[-.]?\d[\w.-]*$/i.test(t)));
  const code = isStorefrontSku(desc) ? desc : embedded || part || '';
  return { raw: raw.trim(), qty: qty || 1, code, desc };
}

export function parseShortageList(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(item|description|sku|part|qty|quantity)[\s,;|]*$/i.test(l))
    .slice(0, 200)
    .map(parseLine);
}

/* ------------------------------------------------------------------ */
/* Full pipeline: parse → match → summarize                            */
/* ------------------------------------------------------------------ */

// Never reuse machine suggestions as approvals. Customer item numbers
// are not globally unique. Anonymous requests use the catalog only.
function crossReferenceFor(line, email) {
  if (!email) return '';
  const hits = db.list('cross_references').filter(r => r.validated === true &&
    r.submitted_by?.toLowerCase() === email.toLowerCase() &&
    (line.code ? normCode(r.customer_code) === normCode(line.code)
      : r.customer_desc?.toLowerCase() === line.desc.toLowerCase()));
  const codes = new Set(hits.map(r => r.unite_sku));
  return codes.size === 1 ? hits[0].unite_sku : '';
}

export function matchShortageList(text, email = '') {
  const lines = parseShortageList(text).map(line => {
    const approved = crossReferenceFor(line, email);
    const match = shortageCandidate(line, approved);
    if (!match) {
      return { ...line, status: 'sourcing', match: null, available: 0, crossRef: false, score: 0, alternates: [] };
    }
    const available = availability.availableToPromise(match.sku);
    const crossRef = !!approved && match.sku === approved && !isStorefrontSku(line.code);
    return {
      ...line, status: available > 0 ? 'stocked' : 'source',
      match, available, crossRef,
      // Only exact codes or approved mappings receive an exact-match score.
      score: crossRef || isStorefrontSku(line.code) ? 100 : null,
      alternates: [],
    };
  });

  const summary = {
    total: lines.length,
    stocked: lines.filter((l) => l.status === 'stocked').length,
    source: lines.filter((l) => l.status === 'source').length,
    equivalent: lines.filter((l) => l.status === 'equivalent').length,
    sourcing: lines.filter((l) => l.status === 'sourcing').length,
  };
  return { lines, summary };
}

/**
 * Persist customer-item ↔ Unite-equivalent pairs from a submitted shortage
 * list into the cross-reference DB (PRD-29 §4.1.3 — the data-moat asset).
 * Matched lines are recorded as machine-proposed; pairs the customer listed
 * as acceptable substitutes (§4.1.4) are recorded as customer-validated.
 */
export function captureCrossReferences({ lines, requestId, email, approvedPairs = [] }) {
  const now = new Date().toISOString();
  let captured = 0;
  for (const l of lines) {
    if (!l.match || (!l.code && !l.desc)) continue;
    db.insert('cross_references', {
      id: `xref_${requestId}_${captured}`,
      customer_code: l.code || null,
      customer_desc: l.desc || null,
      unite_sku: l.match.sku,
      validated: !!l.crossRef,
      source: 'shortage-list',
      request_id: requestId,
      submitted_by: email,
      created_at: now,
    });
    captured += 1;
  }
  // Explicit customer-approved substitutes: "their code = our SKU" lines.
  for (const pair of approvedPairs) {
    db.insert('cross_references', {
      id: `xref_${requestId}_appr_${captured}`,
      customer_code: pair.customer_code || null,
      customer_desc: pair.customer_desc || null,
      unite_sku: pair.unite_sku,
      validated: true,
      source: 'customer-approved',
      request_id: requestId,
      submitted_by: email,
      created_at: now,
    });
    captured += 1;
  }
  return captured;
}
