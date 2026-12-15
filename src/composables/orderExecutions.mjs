// IDs remain stable across reimports and are compatible with cloud UUID columns.
export function executionId(text) {
  const parts = [1, 2, 3, 4].map(seed => {
    let hash = 2166136261 ^ seed;
    for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }).join('');
  return `${parts.slice(0,8)}-${parts.slice(8,12)}-4${parts.slice(13,16)}-8${parts.slice(17,20)}-${parts.slice(20)}`;
}
const numeric = value => value != null && String(value).trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
export function buildOrderExecutions(data) {
  const sessions = [], active = new Map();
  const rows = [...(data?.orders || [])].sort((a,b) => a['Order Time'].localeCompare(b['Order Time']) || a['Order ID'].localeCompare(b['Order ID']));
  for (const order of rows) {
    const quantity = numeric(order['Filled Amount']);
    if (!(quantity > 0)) continue;
    const match = /^(Open|Close) (long|short)$/i.exec(order.Side || '');
    // Unknown sides and spot orders need separate accounting; retain as incomplete.
    const opening = match?.[1].toLowerCase() === 'open';
    const direction = match?.[2].toLowerCase() || 'unknown';
    const key = `${order.Symbol}:${direction}:${order['Amount Unit']}`;
    let session = active.get(key);
    if (!session || (opening && session.startMissing)) {
      session = { orders: [], balance: 0, startMissing: !opening, endKnown: false, direction, symbol: order.Symbol, unit: order['Amount Unit'], issue: !match };
      sessions.push(session); active.set(key,session);
    }
    session.orders.push(order);
    if (!session.startMissing) {
      session.balance += opening ? quantity : -quantity;
      if (session.balance < -1e-8) { session.issue = true; session.balance = 0; }
      if (Math.abs(session.balance) < 1e-8) { session.balance = 0; session.endKnown = true; active.delete(key); }
    }
  }
  return sessions.map((session, sessionIndex) => {
    const first = session.orders[0], last = session.orders.at(-1);
    const currency = first['PNL Unit'] || first['Price Unit'];
    let gross = 0, fees = 0, moneyKnown = true;
    for (const order of session.orders) {
      const pnl = numeric(order.PNL), fee = numeric(order.Fee);
      if (pnl === null || fee === null || (order['PNL Unit'] || order['Price Unit']) !== currency || order['Fee Unit'] !== currency) moneyKnown = false;
      gross += pnl ?? 0; fees += fee ?? 0;
    }
    const complete = !session.startMissing && session.endKnown && !session.issue && moneyKnown;
    const actions = session.orders.map((order,index) => ({
      id: executionId(`order:${order['Order ID']}`), at: order['Order Time'],
      type: /^Open/i.test(order.Side) ? (index ? 'add' : 'entry') : (complete && index === session.orders.length-1 ? 'exit' : 'reduce'),
      note: `OKX ${order.Side} · 订单 ${order['Order ID']}`,
      size: `${order['Filled Amount']} ${order['Amount Unit']}`, price: order['Avg. Filled Price'],
      pnl: null,
    }));
    return {
      id: executionId(`session:${first['Order ID']}`), asset: session.symbol, direction: session.direction === 'long' ? '做多' : session.direction === 'short' ? '做空' : '待核对方向',
      date: first['Order Time'].slice(0,10), createdAt: first['Order Time'], updatedAt: last['Order Time'],
      status: complete ? 'closed' : 'open', size: `${session.balance} ${session.unit}`, actions, review: '',
      psychology: { recordType: 'execution', stage: 'after',
        orderExecution: { period: data.period || "", unmatchedFills: sessionIndex === 0 ? (data.unmatchedFills || []) : [], orders: session.orders, actions, gross, fees, currency, moneyKnown, complete, startMissing: session.startMissing, issue: session.issue, balance: session.balance, lastAt: last['Order Time'] },
        ...(complete ? { result: { netPnl: gross + fees, currency, discipline: 'unknown', source: 'okx-orders' } } : {}),
      },
    };
  });
}
// The first order (and therefore the session id) can change on backfill.
// Match the underlying orders before replacing any derived records.
export function overlappingExecutions(records) {
  const seen = new Set();
  for (const t of records) {
    for (const order of t.psychology?.orderExecution?.orders || []) {
      const id = order['Order ID'];
      if (seen.has(id)) return true;
      seen.add(id);
    }
  }
  return false;
}

export function reconcileExecutions(existing, incoming) {
  const byOrder = new Map();
  const byId = new Map();
  for (const t of incoming) {
    byId.set(t.id, t);
    for (const order of t.psychology.orderExecution.orders) byOrder.set(order['Order ID'], t);
  }
  const sources = new Map(), redirects = new Map();
  for (const old of existing) {
    const orders = old.psychology?.orderExecution?.orders;
    if (!orders && byId.has(old.id)) throw new Error('执行编号与已有日志冲突，未写入。');
    if (!orders) continue;
    const matches = orders.map(o => byOrder.get(o['Order ID']));
    if (!matches.some(Boolean) && !byId.has(old.id)) continue;
    if (matches.some(t => !t)) throw new Error('新明细只包含部分原委托，请合并完整历史后再导入。');
    const target = byId.get(old.id) || matches[0];
    if (!sources.has(target.id)) sources.set(target.id, []);
    sources.get(target.id).push(old);
    if (old.id !== target.id) redirects.set(old.id, target.id);
  }
  const replacements = incoming.map(t => {
    const from = sources.get(t.id) || [];
    if (!from.length) return t;
    const primary = from.find(o => o.id === t.id) || from[0];
    const psychology = {...primary.psychology, ...t.psychology};
    if (!t.psychology.result) delete psychology.result;
    const notes = new Set();
    for (const old of [primary, ...from]) {
      if (old.review) notes.add(old.review);
      for (const key of ['decisionBasis', 'quickDiscipline']) {
        if (!psychology[key] || psychology[key] === 'unknown') psychology[key] = old.psychology[key];
      }
    }
    if (psychology.result) {
      const discipline = from.map(o => o.psychology.result?.discipline).find(d => d && d !== 'unknown');
      psychology.result = {...psychology.result, discipline: psychology.quickDiscipline || discipline || 'unknown'};
    }
    return {...t, review: [...notes].join(' / '), psychology};
  });
  const kept = existing.filter(t => !byId.has(t.id) && !redirects.has(t.id)).map(t => {
    const check = t.psychology?.decisionCheck;
    const parentTradeId = redirects.get(check?.parentTradeId);
    return parentTradeId ? {...t, psychology: {...t.psychology, decisionCheck: {...check, parentTradeId}}} : t;
  });
  const records = [...kept, ...replacements];
  if (overlappingExecutions(records)) throw new Error('原始委托不足以重建交易，请先补齐明细。');
  const previous = new Map(existing.map(t => [t.id, t]));
  const trades = records.filter(t => previous.get(t.id) !== t);
  return {records, trades, remove: [...redirects.keys()]};
}

export function mergeOrderExecutions(existing, incoming) {
  return reconcileExecutions(existing, incoming).records;
}
