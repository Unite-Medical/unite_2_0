const API = '/api/admin/po-intake';
const money = n => (n == null ? '' : Number(n).toLocaleString('en-US', {style: 'currency', currency: 'USD'}));

// Evidence for one emailed PO: review flags, original attachments and each PO line next to its Unite match.
export function IntakeDetail({row: r, onMatch, draftProductIds}) {
  return <div className="mt-3 flex flex-col gap-3 rounded-lg border border-line bg-paper p-3">
    {r.duplicate_of && <p>Already on {r.duplicate_of.draft ? 'draft' : 'order'} <strong>{r.duplicate_of.number}</strong>.</p>}
    {r.reason && <p className="text-warn">{r.reason}</p>}
    {r.error && <p className="text-warn">Unite couldn’t read this email ({r.error}). It retries automatically up to 3 times.</p>}
    {r.flags?.length > 0 && <ul className="m-0 list-disc pl-5 text-warn">{r.flags.map(f => <li key={f.code}>{f.text}</li>)}</ul>}
    {r.attachments?.length > 0 && <div><strong>Attachments</strong><ul className="m-0 list-none p-0">{r.attachments.map((a, i) => <li key={i}>{a.stored ? <a href={`${API}?id=${encodeURIComponent(r.id)}&attachment=${i}`}>{a.filename}</a> : <span>{a.filename}</span>} <span className="text-xs text-ink-2">{a.stored ? '' : a.supported ? (a.skipped ? '(' + a.skipped.replace(/_/g, ' ') + ')' : '(not saved)') : '(open it in Gmail)'}</span></li>)}</ul></div>}
    {r.lines?.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr><th>PO item</th><th>Description</th><th>Qty</th><th>PO price</th><th>Unite price</th><th>Unite product</th></tr></thead><tbody>{r.lines.map((l, i) => <tr key={i} className="border-t border-line">
      <td className="py-1 font-mono">{l.sku || l.manufacturer_part_number || '—'}</td><td>{l.description}</td><td>{l.quantity ?? <span className="text-warn">{l.raw_quantity || '?'}</span>} {l.unit_of_measure}</td>
      <td className={l.price_status === 'differs' ? 'text-warn' : ''}>{money(l.unit_price) || '—'}</td><td>{money(l.catalog_unit_price)}</td>
      <td>{l.product_id && (!draftProductIds || draftProductIds.includes(l.product_id)) ? l.match_method === 'suggested' ? <span className="text-warn">{l.product_sku} (suggested, check it){onMatch && <> <button className="cw-text-button" onClick={() => onMatch(i, l, true)}>Confirm</button> <button className="cw-text-button" onClick={() => onMatch(i, l)}>Change</button></>}</span> : <span>{l.product_sku}{l.match_method === 'staff' ? ' (matched by staff)' : ''}</span> : onMatch ? <button className="cw-text-button" onClick={() => onMatch(i, l)}>Match product</button> : <span className="text-warn">Not matched</span>}</td>
    </tr>)}</tbody></table></div>}
  </div>;
}
