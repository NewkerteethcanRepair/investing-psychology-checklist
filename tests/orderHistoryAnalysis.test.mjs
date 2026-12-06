import assert from 'node:assert/strict';
import { filterOrderHistory, summarizeOrderHistory } from '../src/composables/orderHistoryAnalysis.mjs';
const order = (pnl, fee, currency = 'USDT') => ({ PNL: pnl, Fee: fee, 'Price Unit': currency, 'Fee Unit': currency, fills: [{ Fee: '-999', PNL: '999' }] });
const orphan = { Symbol: 'BTC', 'Order ID': 'orphan', 'Trade ID': 'fill', Fee: '-0.5', 'Fee Unit': 'USDT' };
const result = summarizeOrderHistory({ orders: [order('10', '-1'), order('-4', '0.2'), order('1', '-0.01', 'BTC')], unmatchedFills: [orphan, orphan] });
assert.equal(result.currencies[0].pnl, 6);
assert.equal(result.currencies[0].fees, -1.3);
assert.equal(result.currencies[0].net, 4.7);
assert.equal(result.currencies[1].net, 0.99);
assert.equal(result.unmatched, 2);
assert.equal(summarizeOrderHistory({ orders: [order('', 'invalid')] }).missing, 2);
assert.equal(summarizeOrderHistory({ orders: [order('0', '0')] }).missing, 0);
assert.deepEqual(summarizeOrderHistory(null).currencies, []);
const history = {
  orders: [
    { ...order('8', '-1'), Symbol: 'BTC', Side: 'Open long', Status: 'COMPLETE', 'Order Time': '2026-11-02 23:59:59' },
    { ...order('4', '-1'), Symbol: 'ETH', Side: 'Buy', Status: 'COMPLETE', 'Order Time': '2026-11-03 00:00:00' },
  ],
  unmatchedFills: [{ ...orphan, 'Trade Time': '2026-11-02 00:00:00' }],
};
const day = filterOrderHistory(history, '2026-11-02', '2026-11-02');
assert.equal(day.orders.length, 1);
assert.equal(day.unmatchedFills.length, 1);
assert.equal(summarizeOrderHistory(day).currencies[0].net, 6.5);
assert.equal(filterOrderHistory(history, '', '2026-11-02', '开多', 'COMPLETE').orders.length, 1);
assert.equal(filterOrderHistory(history, '2026-11-03', '').unmatchedFills.length, 0);
assert.equal(filterOrderHistory(history, '2026-11-04', '2026-11-01').orders.length, 0);
assert.equal(filterOrderHistory(history, '', '').orders.length, 2);
console.log('Order summaries: currency separation, signed fees, unmatched fills, missing data and no double counting passed.');
