import {useState} from 'react';
import {money} from '../../lib/commerceClient.js';
import {carrierQuoteIssue, carrierQuoteKey} from '../../lib/salesOrderShipping.js';

const FIELDS = [['quantity', 'Units in box', 1], ['weight_lb', 'Weight (lb)', 0.01], ['length_in', 'Length (in)', 0.01], ['width_in', 'Width (in)', 0.01], ['height_in', 'Height (in)', 0.01]];

async function post(body) {
  const r = await fetch('/api/admin/shipping-rates', {method: 'POST', credentials: 'include', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Shipping rates are unavailable.');
  return data;
}

export function CarrierRatePicker({draft, value, onChange}) {
  const [result, setQuote] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const quote = result?.key === carrierQuoteKey(draft) ? result : null;
  const selected = value.shipping_quote;
  const issue = carrierQuoteIssue({...draft, ...value, shipping_kind: 'carrier'});
  if (draft.fulfillment_mode === 'vendor_drop_ship') return <div className="co-shipping-fields co-carrier-rates"><p className="text-warn">{issue}</p></div>;
  async function getRates() {
    setBusy(true); setError('');
    try { setQuote(await post({action: 'quote', lines: draft.lines.map(l => ({product_id: l.product_id, quantity: Number(l.quantity)})), shipping_address: draft.shipping_address})); }
    catch (e) { setQuote(null); setError(e.message); }
    finally { setBusy(false); }
  }
  function choose(o) {
    if (!quote || busy) return;
    onChange({shipping: o.charge, shipping_name: o.label, shipping_quote: {carrier: o.carrier, service: o.service, label: o.label, carrier_cost: o.carrier_cost, charge: o.charge, per_box: o.per_box, package_count: quote.package_count, total_weight_lb: quote.total_weight_lb, quoted_at: quote.quoted_at, key: quote.key}});
  }
  return <div className="co-shipping-fields co-carrier-rates">
    <button type="button" onClick={getRates} disabled={busy || !draft.lines.length}>{busy ? 'Getting rates…' : quote || selected ? 'Refresh UPS rates' : 'Get UPS rates'}</button>
    {error && <p className="cw-error" role="alert">{error}</p>}
    {selected && issue && <p className="text-warn" role="alert">{issue}</p>}
    {result && !quote && !issue && <p className="text-warn" role="alert">The items or ship-to changed since the UPS quote. Get UPS rates again.</p>}
    {quote?.missing?.length > 0 && <div>
      <p className="text-warn">These items need a box size and weight before UPS can quote. Enter them once; they’re saved on the product for every future order.</p>
      {quote.missing.map(m => <PackagingForm key={m.product_id} item={m} onSaved={getRates}/>)}
    </div>}
    {quote?.ok && <>
      <table className="cw-table"><thead><tr><th/><th>Service</th><th>Our cost</th><th>Customer charge</th></tr></thead>
        <tbody>{quote.options.map(o => <tr key={o.id}><td><input type="radio" name="carrier-rate" aria-label={o.label} checked={selected?.carrier === o.carrier && selected?.service === o.service} onChange={() => choose(o)}/></td><td>{o.label}</td><td>{money(o.carrier_cost)}</td><td>{money(o.charge)}</td></tr>)}</tbody>
      </table>
      <p className="cw-muted">{quote.package_count} box{quote.package_count === 1 ? '' : 'es'}, {quote.total_weight_lb} lb, from the items on this order. Customer charge is a flat {money(quote.options[0].per_box)} per box shipped.</p>
      {quote.large && <p className="text-warn">Large shipment: LTL freight may be cheaper. You can enter a custom charge below.</p>}
    </>}
    {selected && <>
      <p><strong>Our {String(selected.carrier).toUpperCase()} cost: {money(selected.carrier_cost)}</strong> · standard charge {money(selected.charge)}</p>
      <label>Charge to customer (USD)<input type="number" min="0" step="0.01" required value={value.shipping} onChange={e => onChange({shipping: e.target.value})}/></label>
    </>}
  </div>;
}

function PackagingForm({item, onSaved}) {
  const [rows, setRows] = useState([{quantity: 1}]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const set = (i, k, v) => setRows(r => r.map((x, j) => j === i ? {...x, [k]: v} : x));
  async function save() {
    setBusy(true); setError('');
    try { await post({action: 'save_packaging', product_id: item.product_id, packages: rows.map(r => Object.fromEntries(FIELDS.map(([k]) => [k, Number(r[k])])))}); onSaved(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <fieldset className="co-packaging">
    <legend>{item.sku} · {item.name}{item.variant ? ' · ' + item.variant : ''}</legend>
    {rows.map((r, i) => <div key={i} className="co-packaging-row">{FIELDS.map(([k, label, step]) => <label key={k}>{label}<input type="number" min={step} step={step} value={r[k] ?? ''} onChange={e => set(i, k, e.target.value)}/></label>)}</div>)}
    <p className="cw-muted">Example: a full case of 150 boxes is “Units in box: 150”. Add the single box as a second size if it can ship alone.</p>
    <button type="button" className="cw-text-button" onClick={() => setRows(r => [...r, {quantity: 1}])}>Add another box size</button>
    {error && <p className="cw-error" role="alert">{error}</p>}
    <button type="button" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save box size'}</button>
  </fieldset>;
}
