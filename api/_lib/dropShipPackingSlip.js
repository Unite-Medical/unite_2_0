import PDFDocument from 'pdfkit';

// Renders a packing-slip view (see packingSlipView) as a PDF. No prices, no supplier identity.
export function renderPackingSlipPdf(view) {
  const doc = new PDFDocument({size: 'LETTER', margin: 48, info: {Title: view.title || 'Packing slip'}});
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const ink = '#1d1d1f', muted = '#6b6b70', line = '#d9d9de';
  doc.font('Helvetica-Bold').fontSize(20).fillColor(ink).text(view.title || 'Packing slip', 48, 48);
  doc.font('Helvetica').fontSize(9).fillColor(muted).text(`Date: ${view.date}`, 48, 74);
  let y = 104;
  const block = (title, lines, x) => {
    if (!lines.length) return 0;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(muted).text(title.toUpperCase(), x, y);
    doc.font('Helvetica').fontSize(10).fillColor(ink).text(lines.join('\n'), x, y + 13, {width: 240, lineGap: 2});
    return doc.heightOfString(lines.join('\n'), {width: 240, lineGap: 2}) + 13;
  };
  const height = Math.max(block('From', view.from_lines || [], 48), block('Ship to', view.ship_lines || [], 316));
  y += height + 18;
  if (view.references?.length) {
    doc.font('Helvetica').fontSize(10).fillColor(ink);
    for (const [label, value] of view.references) { doc.font('Helvetica-Bold').text(`${label}: `, 48, y, {continued: true}).font('Helvetica').text(String(value)); y = doc.y + 2; }
    y += 12;
  }
  const columns = view.show_sku ? [['SKU', 48, 110], ['Description', 166, 330], ['Qty', 504, 60]] : [['Description', 48, 448], ['Qty', 504, 60]];
  const row = (values, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 8 : 10).fillColor(bold ? muted : ink);
    const heights = columns.map(([, , width], index) => doc.heightOfString(String(values[index] ?? ''), {width}));
    const h = Math.max(...heights) + 10;
    if (y + h > 720) { doc.addPage(); y = 48; }
    columns.forEach(([, x, width], index) => doc.text(String(values[index] ?? ''), x, y + 5, {width, align: index === columns.length - 1 ? 'right' : 'left'}));
    y += h;
    doc.moveTo(48, y).lineTo(564, y).strokeColor(line).lineWidth(0.5).stroke();
  };
  row(columns.map(([label]) => label.toUpperCase()), true);
  for (const item of view.lines || []) row(view.show_sku ? [item.sku, item.description, item.qty] : [item.description, item.qty]);
  if (view.note) { y += 18; doc.font('Helvetica').fontSize(10).fillColor(ink).text(view.note, 48, y, {width: 516}); }
  doc.end();
  return done;
}
