import { ORDER_HISTORY_KEY } from './orderHistory.mjs';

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
  if (missing.length) throw new Error('无法识别 OKX 明细，缺少 ' + missing.join('、') + '。实际表头：' + headers.slice(0, 8).join('、'));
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
  const byOrder = new Map(), unmatchedFills = [], dates = [];
  for (const fill of fills.values()) {
    const id = fill['Order ID'];
    if (orders.has(id) && (!fill.Symbol || fill.Symbol === orders.get(id).Symbol)) {
      if (!byOrder.has(id)) byOrder.set(id, []);
      byOrder.get(id).push(fill);
    } else unmatchedFills.push(fill);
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
  const orders = mergeOrderCsv(previous, {records: incoming.orders}).data;
  const fills = incoming.orders.flatMap(order => order.fills.map(fill => ({
    Symbol: order.Symbol, 'Order ID': order['Order ID'], ...fill,
  })));
  return mergeOrderCsv(orders, {isFill: true, records: [...fills, ...incoming.unmatchedFills]}).data;
}
