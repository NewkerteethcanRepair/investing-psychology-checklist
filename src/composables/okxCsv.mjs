function csvRows(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && ch === ',') { row.push(field.trim()); field = ''; }
    else if (!quoted && ch === '\n') {
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = []; field = '';
    } else field += ch;
  }
  if (quoted) throw new Error('CSV 引号未闭合');
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export function readOkxTable(raw) {
  const text = raw.replaceAll('\uFEFF', '').replace(/\r\n?/g, '\n').trim();
  const firstLine = text.split('\n', 1)[0];
  const meta = /^UID\s*:/i.test(firstLine) ? firstLine : '';
  const [headers = [], ...rows] = csvRows(meta ? text.slice(meta.length + 1) : text);
  return { meta, headers, rows };
}
