import assert from 'node:assert/strict';
import { readOkxTable } from '../src/composables/okxCsv.mjs';
import { parseOrderTable, mergeOrderCsv, mergeOrderHistory } from '../src/composables/okxOrderCsv.mjs';
import { validateOrderHistory } from '../src/composables/orderHistory.mjs';

const parse = raw => parseOrderTable(readOkxTable(raw));
const orderId = '12345678901234567890';
const order = parse('Order ID,Symbol,Side,Order Time,Status,Filled Amount\n' +
  orderId + ',BTC-USDT,Buy,2026-11-01 12:00:00,COMPLETE,2');
const fill = parse('\uFEFFUID:123,Time Zone:{"userDownloadTimeZone":"8"}\r\n' +
  'Trade ID,Order ID,Trade Time,Symbol,Fee,Fee Unit\r\n' +
  '23456789012345678901,' + orderId + ',2026-11-01 12:00:01,BTC-USDT,-0.01,USDT');

const first = mergeOrderCsv(null, fill);
assert.equal(first.data.unmatchedFills.length, 1);
const matched = mergeOrderCsv(first.data, order);
assert.equal(validateOrderHistory(matched.data).orders[0]['Order ID'], orderId);
assert.equal(matched.data.unmatchedFills.length, 0);
assert.deepEqual(matched.data.orders[0].fills, fill.records);
assert.deepEqual(mergeOrderCsv(mergeOrderCsv(null, order).data, fill).data, matched.data);
for (const batch of [order, fill]) {
  const repeat = mergeOrderCsv(matched.data, batch);
  assert.equal(repeat.added, 0);
  assert.equal(repeat.updated, 0);
  assert.deepEqual(repeat.data, matched.data);
}
const partial = { ...order, records: [{ ...order.records[0], 'Filled Amount': '1', Status: 'PARTIALLY_FILLED' }] };
assert.equal(mergeOrderCsv(mergeOrderCsv(null, partial).data, order).updated, 1);
assert.equal(mergeOrderCsv(matched.data, partial).updated, 0);
assert.throws(() => parse('Time,Symbol\n12:00,BTC'), /Order ID/);
assert.throws(() => parse('Order ID,Symbol,Side,Order Time\n1,BTC,Buy'), /列数/);
const earlier = {...matched.data, orders:[{...matched.data.orders[0], 'Order ID':'earlier', fills:[]}]};
const joined = mergeOrderHistory(earlier, matched.data);
assert.equal(joined.orders.length,2);
assert.deepEqual(joined.orders[1].fills,fill.records);
assert.deepEqual(mergeOrderHistory(joined,matched.data),joined);
console.log('Order CSV: overlapping orders, fill matching in either order, IDs and invalid rows passed.');
