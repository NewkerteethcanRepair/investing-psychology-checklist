import assert from 'node:assert/strict';
import {
  ORDER_HISTORY_KEY,
  backupSchema,
  journalBackup,
  journalSchema,
  mergeOrderCsv,
  mergeOrderHistory,
  parseOrderTable,
  planFileImport,
  prepareCloudBaseImport,
  prepareJournalRestore,
  prepareLegacyTradesImport,
  readOkxTable,
  validateOrderHistory,
} from '../src/composables/journalIngestion.mjs';
import { createJournalSession } from '../src/composables/journalSession.mjs';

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

// Unified 6-format file import detection, legacy actions merge, and Journal Session restoreSnapshot seam.
const posCsvRaw = [
  'UID:123,Account Type:Main,Time Zone:{"userDownloadTimeZone":"8","userTimeZone":"8"}',
  'Position Create Time,Position Update Time,Business Line,Instrument Name,Margin Mode,Direction,Margin Currency,Type,Pnl,Fee,Funding Fee,Liquidation Clearance Fee',
  '2026-11-12 10:00:00,2026-11-13 15:00:00,SWAP,BTC-USDT-SWAP,isolated,long,USDT,Close all,10,-2,1,0',
].join('\n');
assert.equal(planFileImport({ fileName: 'okx-pos.csv', text: posCsvRaw }).kind, 'position-csv');
assert.equal(planFileImport({ fileName: 'okx-ord.csv', text: 'Order ID,Symbol,Side,Order Time\n1,BTC-USDT,Buy,2026-11-01 12:00:00' }).kind, 'order-csv');

const fullSnap = journalBackup({
  trades: [{ id: 't1', asset: 'BTC', date: '2026-12-01', actions: [] }],
  templates: [{ id: 'tpl1' }],
  orders: null,
  drafts: [{ key: 'entry', draft: { values: { asset: 'BTC' } } }],
});
assert.equal(planFileImport({ fileName: 'snap.json', text: '\uFEFF' + JSON.stringify(fullSnap) }).kind, 'journal-backup');
assert.equal(prepareJournalRestore(fullSnap, { trades: [], templates: [], orders: null, drafts: [] }).change.trades.length, 1);

const cbBackup = {
  schema: backupSchema,
  trades: [{ id: 'cb1', asset: 'ETH', date: '2026-12-01', actions: [], psychology: { decisionCheck: { action: 'entry' } } }],
  templates: [{ id: 'tpl1' }],
  orders: null,
};
assert.equal(planFileImport({ fileName: 'cb.json', text: JSON.stringify(cbBackup) }).kind, 'cloudbase-backup');
assert.equal(prepareCloudBaseImport(cbBackup, { trades: [], templates: [], orders: null }).trades.length, 1);
assert.throws(() => planFileImport({ fileName: 'future.json', text: JSON.stringify({ schema: 'trading-journal-backup-v99' }) }), /暂不支持/);
assert.equal(planFileImport({ fileName: 'orders.json', text: JSON.stringify({ schema: ORDER_HISTORY_KEY, orders: [], unmatchedFills: [] }) }).kind, 'order-history-json');
assert.equal(journalSchema, 'trading-journal-backup-v1');

const existingTrade = { id: 'legacy-1', asset: 'BTC', date: '2026-11-01', review: 'keep-me', actions: [{ id: 'a1', pnl: 10 }] };
const legacyIncoming = [
  { id: 'legacy-1', asset: 'BTC', date: '2026-11-01', review: 'overwrite-attempt', actions: [{ id: 'a1', pnl: 10 }, { id: 'a2', pnl: 20 }] },
  { id: 'legacy-2', asset: 'SOL', date: '2026-11-02', actions: [{ id: 'a3', pnl: -5 }] },
];
const legacyPlan = planFileImport({ fileName: 'old.json', text: JSON.stringify(legacyIncoming), current: { trades: [existingTrade] } });
assert.equal(legacyPlan.kind, 'legacy-trades-json');
const mergedLegacy = prepareLegacyTradesImport(legacyIncoming, [existingTrade]);
assert.equal(mergedLegacy.added, 1);
assert.equal(mergedLegacy.actionCount, 2);
assert.equal(mergedLegacy.change.trades.find(t => t.id === 'legacy-1').review, 'keep-me');
assert.equal(mergedLegacy.change.trades.find(t => t.id === 'legacy-1').actions.length, 2);

// Restore routes cleanly through Journal Session persistence seam.
let storedTrades = [existingTrade];
const savedPayloads = [];
const fakeJournal = {
  async load() {
    return { user: { id: 'u1' }, trades: storedTrades, templates: [], orders: null };
  },
  async save(patch) {
    savedPayloads.push(patch);
    if (Array.isArray(patch.trades)) {
      const byId = new Map(storedTrades.map(t => [t.id, t]));
      for (const t of patch.trades) byId.set(t.id, t);
      storedTrades = [...byId.values()];
    }
  },
};
const session = createJournalSession();
session.setPersistence(fakeJournal);
await session.load();
await session.restoreSnapshot(mergedLegacy.change, { expectedUserId: 'u1' });
assert.equal(savedPayloads.length, 1);
assert.equal(session.state.trades.length, 2);
assert.equal(session.state.trades.find(t => t.id === 'legacy-1').actions.length, 2);

console.log('Order CSV, unified 6-format ingestion & Journal Session restore passed.');
