// Deep Journal Transfer & Execution Record Ingestion module:
// owns OKX CSV parsing (positions, orders, fills), order-history validation/merging,
// full/legacy/CloudBase backup planning, and unified 6-format file import detection.

import { executionId } from './orderExecutions.mjs';

export const ORDER_HISTORY_KEY = 'okx-order-history-v1';
export const ORDER_HISTORY_EVENT = 'okx-order-history-imported';
export const journalSchema = 'trading-journal-backup-v1';
export const backupSchema = 'cloudbase-journal-v1';

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(id);
const isPlainObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const hasUniqueIds = (rows, key) => Array.isArray(rows)
  && rows.every(row => validId(row?.[key]))
  && new Set(rows.map(row => row[key])).size === rows.length;

// ---------------------------------------------------------------------------
// 1. Low-level OKX CSV table reader
// ---------------------------------------------------------------------------
function csvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (!quoted && ch === '\n') {
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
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

// ---------------------------------------------------------------------------
// 2. OKX Order History validation & reconstruction
// ---------------------------------------------------------------------------
export function validateOrderHistory(data) {
  if (data?.schema !== ORDER_HISTORY_KEY || !Array.isArray(data.orders) || !Array.isArray(data.unmatchedFills)) {
    throw new Error('请选择整理后的 OKX 委托成交 JSON');
  }
  const ids = new Set();
  for (const order of data.orders) {
    if (!order || typeof order['Order ID'] !== 'string' || ids.has(order['Order ID']) || !order.Symbol ||
        typeof order['Order Time'] !== 'string' || !Array.isArray(order.fills)) {
      throw new Error('委托格式错误或订单号重复');
    }
    ids.add(order['Order ID']);
  }
  return data;
}

export function orderHistoryFromTrades(trades) {
  const groups = trades.map(trade => trade.psychology?.orderExecution).filter(Boolean);
  if (!groups.length) return null;
  const orders = new Map(groups.flatMap(group => group.orders || []).map(order => [order['Order ID'], order]));
  const fills = new Map(groups.flatMap(group => group.unmatchedFills || []).map(fill =>
    [JSON.stringify([fill.Symbol, fill['Order ID'], fill['Trade ID']]), fill]));
  return {
    schema: ORDER_HISTORY_KEY,
    orders: [...orders.values()],
    unmatchedFills: [...fills.values()],
    period: groups[0].period || '',
  };
}

// ---------------------------------------------------------------------------
// 3. OKX Position History CSV parsing & merging
// ---------------------------------------------------------------------------
function utcTime(value, offset) {
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) throw new Error('日期格式不符');
  const time = Date.parse(value.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(time)) throw new Error('日期无效');
  return new Date(time - offset * 3600000).toISOString();
}

export function parsePositionCsv(raw) {
  return parsePositionTable(readOkxTable(raw));
}

export function parsePositionTable({ meta, headers, rows }) {
  const uid = /(?:^|,)UID:\s*(\d+)/i.exec(meta)?.[1];
  const offset = /"userDownloadTimeZone"\s*:\s*"?([+-]?\d+(?:\.\d+)?)(?=["},])/.exec(meta)?.[1];
  if (!uid || offset == null || Math.abs(Number(offset)) > 14) {
    throw new Error('请选择含 UID 和下载时区的原始 OKX Position History CSV');
  }
  const required = ['Position Create Time', 'Position Update Time', 'Business Line', 'Instrument Name', 'Margin Mode', 'Direction', 'Margin Currency', 'Type', 'Pnl'];
  if (required.some(h => !headers.includes(h))) {
    throw new Error('缺少仓位历史字段，请选 OKX 仓位历史原文件');
  }
  return rows.map((cells, i) => {
    if (cells.length !== headers.length) throw new Error(`第 ${i + 3} 行的列数不符`);
    const row = Object.fromEntries(headers.map((key, index) => [key, cells[index]]));
    const readNumber = key => {
      const value = row[key];
      if (!value || value === '--') return null;
      if (!Number.isFinite(Number(value))) throw new Error(`第 ${i + 3} 行的 ${key} 不是数字`);
      return Number(value);
    };
    const asset = row['Instrument Name'];
    const side = row.Direction;
    const mode = row['Margin Mode'];
    const currency = row['Margin Currency'];
    const market = row['Business Line'];
    const type = row.Type;
    if (!asset || !currency || !side || !type || !mode) throw new Error(`第 ${i + 3} 行缺少仓位标识或币种`);
    const openedAt = utcTime(row['Position Create Time'], Number(offset));
    const updated = utcTime(row['Position Update Time'], Number(offset));
    if (updated < openedAt) throw new Error(`第 ${i + 3} 行的更新时间早于开仓时间`);
    const gross = readNumber('Pnl');
    const fee = readNumber('Fee');
    const funding = readNumber('Funding Fee');
    const liquidation = readNumber('Liquidation Clearance Fee');
    const reported = readNumber('Realized Pnl');
    const components = [gross, fee, funding, liquidation];
    if (market === 'FUTURES' && mode.toLowerCase() === 'cross') components.push(readNumber('Settled Pnl'));
    const net = reported ?? (['SWAP', 'FUTURES'].includes(market) && components.every(n => n != null)
      ? components.reduce((a, b) => a + b, 0) : null);
    const closed = /^close all$/i.test(type);
    const position = { openedAt, updated, market, type, mode, currency, gross, fee, funding, liquidation, net, closed };
    return {
      id: executionId(JSON.stringify(['position-csv', uid, asset, market, side, mode, currency, openedAt])),
      asset,
      direction: ({ long: '做多', short: '做空' })[side.toLowerCase()] || side,
      date: row['Position Create Time'].slice(0, 10),
      createdAt: openedAt,
      updatedAt: updated,
      status: closed ? 'closed' : 'open',
      actions: [],
      maxRisk: null,
      review: '',
      psychology: {
        stage: 'after',
        recordType: 'execution',
        positionHistory: position,
        ...(closed && net != null ? { result: { source: 'okx-position-csv', netPnl: net, currency, discipline: 'unknown' } } : {}),
      },
    };
  });
}

export function mergePositionCsv(existing, incoming) {
  const all = new Map(existing.map(t => [t.id, t]));
  for (const trade of incoming) {
    const prior = all.get(trade.id);
    const p = trade.psychology.positionHistory;
    const old = prior?.psychology?.positionHistory;
    if (old && (old.updated > p.updated || (old.updated === p.updated && (old.closed || !p.closed)))) continue;
    all.set(trade.id, trade);
  }
  return [...all.values()];
}

// ---------------------------------------------------------------------------
// 4. OKX Order & Fill CSV parsing & merging
// ---------------------------------------------------------------------------
const orderFields = ['Order ID', 'Order Time', 'Symbol', 'Side', 'Status', 'Filled Amount',
  'Amount Unit', 'Order Type', 'Lvg', 'Order Amount', 'Order Price', 'Avg. Filled Price',
  'Price Unit', 'PNL', 'PNL Unit', 'Fee', 'Fee Unit'];
const fillFields = ['Order ID', 'Trade ID', 'Trade Time', 'Symbol', 'Filled Amount',
  'Filled Amount Unit', 'Filled Price', 'Fill Price Unit', 'Trading Volume', 'Trading Volume Unit',
  'Fee', 'Fee Unit', 'taker/maker'];

export function parseOrderTable({ headers, rows, meta }) {
  const names = headers.map(name => name.toLowerCase());
  const isFill = names.includes('trade id');
  const fields = isFill ? fillFields : orderFields;
  const required = isFill ? ['Order ID', 'Trade ID', 'Trade Time', 'Symbol'] : ['Order ID', 'Order Time', 'Symbol', 'Side'];
  const missing = required.filter(name => !names.includes(name.toLowerCase()));
  if (missing.length) {
    throw new Error('无法识别 OKX 明细，缺少 ' + missing.join('、') + '。实际表头：' + headers.slice(0, 8).join('、'));
  }
  const columns = fields.map(name => [name, names.indexOf(name.toLowerCase())]).filter(([, index]) => index >= 0);
  const records = rows.map((cells, i) => {
    const line = i + (meta ? 3 : 2);
    if (cells.length !== headers.length) throw new Error(`第 ${line} 行的列数与表头不符`);
    const row = Object.fromEntries(columns.map(([name, index]) => [name, cells[index]]));
    if (required.some(name => !row[name])) throw new Error(`第 ${line} 行缺少订单号、品种或其他必要字段`);
    return row;
  });
  return { isFill, records };
}

const fillKey = row => JSON.stringify([row.Symbol, row['Order ID'], row['Trade ID']]);

export function mergeOrderCsv(previous, { isFill, records }) {
  const orders = new Map((previous?.orders || []).map(order => [order['Order ID'], order]));
  const fills = new Map();
  for (const order of orders.values()) {
    for (const fill of order.fills) {
      const row = { Symbol: order.Symbol, 'Order ID': order['Order ID'], ...fill };
      fills.set(fillKey(row), row);
    }
  }
  for (const fill of previous?.unmatchedFills || []) fills.set(fillKey(fill), fill);
  const map = isFill ? fills : orders;
  const previousRows = new Map(map);
  for (const row of records) {
    const key = isFill ? fillKey(row) : row['Order ID'];
    const old = map.get(key);
    if (old) {
      if (!isFill && Number(old['Filled Amount']) > Number(row['Filled Amount'])) continue;
      if (!isFill && /^(COMPLETE|FILLED|CANCELED|CANCELLED)$/i.test(old.Status) &&
        /^(LIVE|OPEN|PENDING|PARTIALLY_FILLED)$/i.test(row.Status)) continue;
      if (Object.entries(row).every(([field, value]) => old[field] === value)) continue;
    }
    map.set(key, { ...old, ...row });
  }
  const added = map.size - previousRows.size;
  let updated = 0;
  for (const [key, old] of previousRows) {
    if (map.get(key) !== old) updated++;
  }
  const byOrder = new Map();
  const unmatchedFills = [];
  const dates = [];
  for (const fill of fills.values()) {
    const id = fill['Order ID'];
    if (orders.has(id) && (!fill.Symbol || fill.Symbol === orders.get(id).Symbol)) {
      if (!byOrder.has(id)) byOrder.set(id, []);
      byOrder.get(id).push(fill);
    } else {
      unmatchedFills.push(fill);
    }
    if (fill['Trade Time']) dates.push(fill['Trade Time'].slice(0, 10));
  }
  const combined = [...orders.values()].map(order => {
    dates.push(order['Order Time'].slice(0, 10));
    return { ...order, fills: byOrder.get(order['Order ID']) || [] };
  });
  dates.sort();
  const period = dates.length ? [dates[0], dates.at(-1)].join(' 至 ') : '';
  return { added, updated, data: { ...previous, schema: ORDER_HISTORY_KEY, period, orders: combined, unmatchedFills } };
}

// A JSON import may cover only a subset of the account's existing history.
export function mergeOrderHistory(previous, incoming) {
  if (!previous) return incoming;
  const orders = mergeOrderCsv(previous, { records: incoming.orders }).data;
  const fills = incoming.orders.flatMap(order => order.fills.map(fill => ({
    Symbol: order.Symbol, 'Order ID': order['Order ID'], ...fill,
  })));
  return mergeOrderCsv(orders, { isFill: true, records: [...fills, ...incoming.unmatchedFills] }).data;
}

// ---------------------------------------------------------------------------
// 5. Full backup, CloudBase legacy backup & legacy trade-array JSON planners
// ---------------------------------------------------------------------------
export function journalBackup({ trades, templates, orders, drafts }) {
  // Explicit allowlist: do not serialize the journal user, version, session or other accounts.
  return { schema: journalSchema, exportedAt: new Date().toISOString(), trades, templates, orders, drafts };
}

export function prepareJournalRestore(data, current) {
  const { trades, templates, orders, drafts } = data;
  if (data.schema !== journalSchema || !hasUniqueIds(trades, 'id') || !hasUniqueIds(templates, 'id') ||
      !Array.isArray(drafts) || new Set(drafts.map(d => d?.key)).size !== drafts.length ||
      drafts.some(d => typeof d?.key !== 'string' || !/^(entry|backfill|(edit|reentry|add|reduce|review|adjustment):[a-zA-Z0-9_.:-]{1,160})$/.test(d.key) ||
        !isPlainObject(d.draft) || (d.draft.queued != null && !Array.isArray(d.draft.queued))) ||
      trades.some(t => typeof t.asset !== 'string' || typeof t.date !== 'string' || (t.psychology != null && !isPlainObject(t.psychology)) ||
        !Array.isArray(t.actions) || !t.actions.every(isPlainObject) ||
        (t.psychology?.orderExecution && !Array.isArray(t.psychology.orderExecution.orders)) ||
        (t.psychology?.exitAdjustments?.items && !Array.isArray(t.psychology.exitAdjustments.items)))) {
    throw new Error('备份格式不完整或编号重复，未写入。');
  }
  if (orders !== null) validateOrderHistory(orders);
  // Clear keeps raw orders and templates. Allow restoration into that state, never replace different history.
  if (orders && current.orders && JSON.stringify(orders) !== JSON.stringify(current.orders)) {
    throw new Error('已有不同的委托历史。请在空日志中恢复，以免覆盖已有成交。');
  }
  const existing = new Set(current.trades.map(t => t.id));
  const templateIds = new Set(current.templates.map(t => t.id));
  const draftKeys = new Set(current.drafts.map(d => d.key));
  const added = trades.filter(t => !existing.has(t.id));
  const rules = templates.filter(t => !templateIds.has(t.id));
  const local = drafts.filter(d => !draftKeys.has(d.key));
  const change = {};
  if (added.length) change.trades = added;
  if (rules.length) change.templates = [...current.templates, ...rules];
  if (orders && !current.orders) change.orders = orders;
  return {
    change,
    local,
    rules: rules.length,
    skipped: trades.length + templates.length + drafts.length - added.length - rules.length - local.length,
  };
}

export function prepareCloudBaseImport(data, current) {
  if (current.trades.length || current.templates.length || current.orders) {
    throw new Error('当前日志已有记录、模板或委托，未导入或覆盖任何数据。请切换到空日志后再恢复。');
  }
  const { trades, templates, orders } = data;
  if (data.schema !== backupSchema || !Array.isArray(trades) || !trades.length ||
      !Array.isArray(templates) || templates.some(t => !t?.id) ||
      trades.some(t => !validId(t?.id) || typeof t.asset !== 'string' || typeof t.date !== 'string' ||
        !Array.isArray(t.actions) || !t.psychology) ||
      new Set(trades.map(t => t.id)).size !== trades.length) {
    throw new Error('旧站日志备份不完整或记录编号重复，未写入。');
  }
  return { trades, templates, ...(orders === null ? {} : { orders: validateOrderHistory(orders) }) };
}

export function prepareLegacyTradesImport(data, existingTrades = []) {
  const incoming = Array.isArray(data) ? data : data?.trades;
  if (!Array.isArray(incoming)) throw new Error('备份格式不正确');
  const existing = new Map(existingTrades.map(t => [t.id, t]));
  const changed = [];
  let added = 0;
  let actionCount = 0;
  for (const trade of new Map(incoming.filter(t => t?.id).map(t => [t.id, t])).values()) {
    if (!trade.asset || !trade.date) continue;
    const known = existing.get(trade.id);
    const actions = [...(known?.actions || [])];
    const ids = new Set(actions.map(a => a.id));
    for (const action of Array.isArray(trade.actions) ? trade.actions : []) {
      if (!action?.id || ids.has(action.id)) continue;
      ids.add(action.id);
      actions.push(action);
      actionCount++;
    }
    if (!known) added++;
    if (!known || actions.length !== known.actions.length) changed.push({ ...(known || trade), actions });
  }
  return {
    change: changed.length ? { trades: changed } : null,
    added,
    actionCount,
  };
}

/**
 * Pure, DOM-free 6-format import detector & planner for journalTransfer.js.
 */
export function planFileImport({ fileName = '', text = '', fromOrders = false, current = {} } = {}) {
  if (/\.csv$/i.test(fileName)) {
    const table = readOkxTable(text);
    if (table.headers.includes('Position Create Time')) {
      return { kind: 'position-csv', table, positions: parsePositionTable(table) };
    }
    const batch = parseOrderTable(table);
    return { kind: 'order-csv', batch };
  }

  const data = JSON.parse(String(text || '').replace(/^\uFEFF/, ''));
  if (data?.schema === journalSchema) {
    return { kind: 'journal-backup', data };
  }
  if (data?.schema === backupSchema) {
    return { kind: 'cloudbase-backup', data };
  }
  if (typeof data?.schema === 'string' && data.schema.startsWith('trading-journal-backup-')) {
    throw new Error('暂不支持这个备份版本。');
  }
  if (fromOrders || data?.schema === ORDER_HISTORY_KEY) {
    return { kind: 'order-history-json', data: validateOrderHistory(data) };
  }
  if (!Array.isArray(data) && !Array.isArray(data?.trades)) {
    throw new Error('备份格式不正确');
  }
  return {
    kind: 'legacy-trades-json',
    data,
    preview: prepareLegacyTradesImport(data, current.trades || []),
  };
}
