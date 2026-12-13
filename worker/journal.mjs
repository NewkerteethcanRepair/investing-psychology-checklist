// Store a trade together with its actions. Large documents (notably OKX history)
// span multiple rows, below D1's 2 MB row and bound-string limits.
const schema = [
  'CREATE TABLE IF NOT EXISTS journal_versions (owner TEXT PRIMARY KEY, version TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS journal_parts (
    owner TEXT NOT NULL, name TEXT NOT NULL, part INTEGER NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (owner, name, part)
  ) WITHOUT ROWID`
];

export async function load(db, owner) {
  const query = [
    db.prepare('SELECT version FROM journal_versions WHERE owner = ?').bind(owner),
    db.prepare('SELECT name, part, payload FROM journal_parts WHERE owner = ? ORDER BY name, part').bind(owner)
  ];
  let result;
  try {
    result = await db.batch(query);
  } catch (error) {
    if (!/no such table: journal_(versions|parts)/.test(error.message)) throw error;
    await db.batch(schema.map(sql => db.prepare(sql)));
    result = await db.batch(query);
  }
  return { version: result[0].results[0]?.version || '', parts: result[1].results };
}

function* chunks(name, value) {
  const data = JSON.stringify(value);
  let part = 0;
  for (let start = 0; start < data.length;) {
    let end = Math.min(start + 120000, data.length);
    if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1])) end--;
    yield [name, part++, data.slice(start, end)];
    start = end;
  }
}

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(id);
export function validChange(change) {
  if (!change || typeof change.version !== 'string' || change.version.length > 64) return false;
  const {trades = [], remove = [], templates, orders, clear = false} = change;
  if (!Array.isArray(trades) || !Array.isArray(remove) || typeof clear !== 'boolean') return false;
  if (!trades.every(t => validId(t?.id) && typeof t.asset === 'string' && typeof t.date === 'string' &&
    (t.actions === undefined || Array.isArray(t.actions))) || !remove.every(validId)) return false;
  if (new Set([...trades.map(t => t.id), ...remove]).size !== trades.length + remove.length) return false;
  if (templates !== undefined && !Array.isArray(templates)) return false;
  if (orders !== undefined && (!Array.isArray(orders?.orders) || !Array.isArray(orders.unmatchedFills) ||
    orders.schema !== 'okx-order-history-v1')) return false;
  if (clear && (trades.length || remove.length)) return false;
  return Boolean(clear || trades.length || remove.length || templates || orders);
}

export async function commit(db, owner, change) {
  const {version, trades = [], remove = [], templates, orders, clear} = change;
  const next = crypto.randomUUID();
  // D1 batches are transactional. Only the writer whose version matched can
  // see its fresh random nonce in the guard on every subsequent statement.
  const guard = 'EXISTS (SELECT 1 FROM journal_versions WHERE owner = ? AND version = ?)';
  const batch = [
    db.prepare("INSERT OR IGNORE INTO journal_versions VALUES (?, '')").bind(owner),
    db.prepare('UPDATE journal_versions SET version = ? WHERE owner = ? AND version = ? RETURNING version')
      .bind(next, owner, version)
  ];
  const docs = trades.map(t => ['trade:' + t.id, t]);
  if (orders) docs.push(['orders', orders]);
  if (templates) docs.push(['templates', templates]);
  if (clear) batch.push(db.prepare(`DELETE FROM journal_parts WHERE owner = ? AND name LIKE 'trade:%' AND ${guard}`)
    .bind(owner, owner, next));
  const names = [...docs.map(([key]) => key), ...remove.map(id => 'trade:' + id)];
  if (names.length) batch.push(db.prepare(`DELETE FROM journal_parts WHERE owner = ?
    AND name IN (SELECT value FROM json_each(?)) AND ${guard}`).bind(owner, JSON.stringify(names), owner, next));
  const insert = db.prepare(`INSERT INTO journal_parts (owner, name, part, payload)
    SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]')
    FROM json_each(?) WHERE ${guard}`);
  let group = [], length = 0;
  function flush() {
    batch.push(insert.bind(owner, '[' + group.join(',') + ']', owner, next));
    group = [];
    length = 0;
  }
  for (const [key, value] of docs) {
    for (const chunk of chunks(key, value)) {
      const row = JSON.stringify(chunk);
      if (length + row.length > 450000 && group.length) flush();
      group.push(row);
      length += row.length + 1;
    }
  }
  if (group.length) flush();
  if (batch.length > 50) throw new RangeError('Import too large');
  const result = await db.batch(batch);
  return result[1].results.length ? next : null;
}
