export const ORDER_HISTORY_KEY = 'okx-order-history-v1';
export const ORDER_HISTORY_EVENT = 'okx-order-history-imported';
export function validateOrderHistory(data) {
  if (data?.schema !== ORDER_HISTORY_KEY || !Array.isArray(data.orders) || !Array.isArray(data.unmatchedFills)) throw new Error('请选择整理后的 OKX 委托成交 JSON');
  const ids = new Set();
  for (const order of data.orders) {
    if (!order || typeof order['Order ID'] !== 'string' || ids.has(order['Order ID']) || !order.Symbol || typeof order['Order Time'] !== 'string' || !Array.isArray(order.fills)) throw new Error('委托格式错误或订单号重复');
    ids.add(order['Order ID']);
  }
  return data;
}
export function publishOrderHistory(data) {
  window.dispatchEvent(new CustomEvent(ORDER_HISTORY_EVENT, { detail: data }));
}

export function orderHistoryFromTrades(trades) {
  const groups = trades.map(trade => trade.psychology?.orderExecution).filter(Boolean);
  if (!groups.length) return null;
  const orders = new Map(groups.flatMap(group => group.orders || []).map(order => [order['Order ID'], order]));
  const fills = new Map(groups.flatMap(group => group.unmatchedFills || []).map(fill =>
    [JSON.stringify([fill.Symbol, fill['Order ID'], fill['Trade ID']]), fill]));
  return { schema: ORDER_HISTORY_KEY, orders: [...orders.values()], unmatchedFills: [...fills.values()], period: groups[0].period || '' };
}
