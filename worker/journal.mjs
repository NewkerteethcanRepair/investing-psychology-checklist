// Store a trade together with its actions. Large documents (notably OKX history)
// span multiple rows, below D1's 2 MB row and bound-string limits.
// D1 用两张表存日志。journal_versions 为每个用户保存一个版本号，整份日志共用。
// journal_parts 保存内容。owner 区分用户，name 区分文档，part 从 0 开始编号，payload 是 JSON 片段。
const schema = [
  'CREATE TABLE IF NOT EXISTS journal_versions (owner TEXT PRIMARY KEY, version TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS journal_parts (
    owner TEXT NOT NULL, name TEXT NOT NULL, part INTEGER NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (owner, name, part)
  ) WITHOUT ROWID`
];

export async function load(db, owner) {
  // GET 的读取入口。问号是 SQL 参数占位符，bind(owner) 把后端验证过的用户 ID 传给查询。
  // 两条查询按顺序返回版本和数据，片段按文档名、序号排列，方便前端依次拼接。
  const query = [
    db.prepare('SELECT version FROM journal_versions WHERE owner = ?').bind(owner),
    db.prepare('SELECT name, part, payload FROM journal_parts WHERE owner = ? ORDER BY name, part').bind(owner)
  ];
  let result;
  try {
    result = await db.batch(query);
  } catch (error) {
    // 新数据库第一次读取时可能还没有表。只在缺表时建表并重试，其他数据库错误继续向上抛出。
    if (!/no such table: journal_(versions|parts)/.test(error.message)) throw error;
    await db.batch(schema.map(sql => db.prepare(sql)));
    result = await db.batch(query);
  }
  return { version: result[0].results[0]?.version || '', parts: result[1].results };
}

// 把一份文档序列化后分段。function* 配合 yield，每次向外层循环交出一段，无需先建完整片段数组。
function* chunks(name, value) {
  const data = JSON.stringify(value);
  let part = 0;
  for (let start = 0; start < data.length;) {
    let end = Math.min(start + 120000, data.length);
    // JS 字符串按 UTF-16 计数。遇到代理对的前半部分就退一位，避免把一个表情等字符切成两半。
    if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1])) end--;
    yield [name, part++, data.slice(start, end)];
    start = end;
  }
}

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(id);
// 校验前端提交的变更：trades 是新增或更新的记录，remove 是待删除的 ID 列表。
// 模板和 OKX 历史可单独提交。这里检查结构，账号归属由 index.mjs 检查。
export function validChange(change) {
  if (!change || typeof change.version !== 'string' || change.version.length > 64) return false;
  const {trades = [], remove = [], templates, orders, clear = false} = change;
  if (!Array.isArray(trades) || !Array.isArray(remove) || typeof clear !== 'boolean') return false;
  if (!trades.every(t => validId(t?.id) && typeof t.asset === 'string' && typeof t.date === 'string' &&
    (t.actions === undefined || Array.isArray(t.actions))) || !remove.every(validId)) return false;
  // 同一个 ID 在本次提交中只能出现一次，避免重复写入或同时要求更新和删除。
  if (new Set([...trades.map(t => t.id), ...remove]).size !== trades.length + remove.length) return false;
  if (templates !== undefined && !Array.isArray(templates)) return false;
  if (orders !== undefined && (!Array.isArray(orders?.orders) || !Array.isArray(orders.unmatchedFills) ||
    orders.schema !== 'okx-order-history-v1')) return false;
  if (clear && (trades.length || remove.length)) return false;
  return Boolean(clear || trades.length || remove.length || templates || orders);
}

// POST 的保存入口。例如保存一条决策时，前端提交 account、上次读取的 version 和 trades 数组。
// 下面先组装 SQL，直到末尾的 db.batch(batch) 才一起执行。
export async function commit(db, owner, change) {
  const {version, trades = [], remove = [], templates, orders, clear} = change;
  const next = crypto.randomUUID();
  // D1 batches are transactional. Only the writer whose version matched can
  // see its fresh random nonce in the guard on every subsequent statement.
  // 防止两台设备互相覆盖：首次写入先建立空版本，只有旧版本匹配时才能把它改为本次生成的 next。
  // 后面的删除和插入都用 guard 检查 next。若旧版本已过期，这些语句就不会修改任何日志。
  const guard = 'EXISTS (SELECT 1 FROM journal_versions WHERE owner = ? AND version = ?)';
  const batch = [
    // 绑定期间可能有已通过会话校验的在途写入，禁止给已解绑的空账号创建日志。
    db.prepare("INSERT OR IGNORE INTO journal_versions SELECT owner, '' FROM accounts WHERE owner=?").bind(owner),
    db.prepare('UPDATE journal_versions SET version = ? WHERE owner = ? AND version = ? RETURNING version')
      .bind(next, owner, version)
  ];
  // 每条记录连同它的操作流水 actions 存成一份 trade:<id> 文档。订单历史和模板各自存一整份。
  const docs = trades.map(t => ['trade:' + t.id, t]);
  if (orders) docs.push(['orders', orders]);
  if (templates) docs.push(['templates', templates]);
  // 清空只针对当前用户的 trade: 文档，保留订单历史和模板。
  if (clear) batch.push(db.prepare(`DELETE FROM journal_parts WHERE owner = ? AND name LIKE 'trade:%' AND ${guard}`)
    .bind(owner, owner, next));
  // 更新时先删掉目标文档的全部旧片段，避免新内容变短后仍残留旧片段。纯删除的 ID 不会重新插入。
  const names = [...docs.map(([key]) => key), ...remove.map(id => 'trade:' + id)];
  if (names.length) batch.push(db.prepare(`DELETE FROM journal_parts WHERE owner = ?
    AND name IN (SELECT value FROM json_each(?)) AND ${guard}`).bind(owner, JSON.stringify(names), owner, next));
  // 把多行片段作为一个 JSON 数组传入。json_each 逐行展开，三个下标依次取出文档名、序号和内容。
  const insert = db.prepare(`INSERT INTO journal_parts (owner, name, part, payload)
    SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]')
    FROM json_each(?) WHERE ${guard}`);
  let group = [], length = 0;
  // 把当前一组片段加入待执行队列。分组控制单次绑定的字符串大小，不会在这里提前写入数据库。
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
  // 整批 SQL 在同一事务中执行，任一语句失败都会回滚。
  // result[1] 对应第二条 SQL 的 UPDATE ... RETURNING。没有返回行就表示版本冲突。
  const result = await db.batch(batch);
  return result[1].results.length ? next : null;
}
