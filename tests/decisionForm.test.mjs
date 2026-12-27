import assert from 'node:assert/strict';
import {
  buildDecisionSubmission,
  createEmptyFormValues,
  detectOccurredPreset,
  duplicateValuesFromTrade,
  findLatestEntryTrade,
  hasDraftContent,
  parseSymbolList,
  shiftOccurredDay,
  updateOccurredDate,
  updateOccurredTime,
  valuesFromTrade,
} from '../src/composables/decisionForm.mjs';

// 1. Symbol parsing normalizes lowercase & deduplicates case-insensitively.
assert.deepEqual(parseSymbolList('btc eth, BTC sol', true), ['BTC', 'ETH', 'SOL']);
assert.deepEqual(parseSymbolList('btc', false), ['BTC']);
assert.deepEqual(parseSymbolList('贵州茅台', false), ['贵州茅台']);

// 2. Latest entry discovery & duplicate values (clears price/time, preserves sizing & mindset).
const entry1 = {
  id: 'e1',
  date: '2026-12-20',
  asset: 'btc',
  direction: '做多',
  status: 'open',
  createdAt: '2026-12-20T08:00:00.000Z',
  psychology: {
    stage: 'after',
    recordedAt: '2026-12-20T08:00:00.000Z',
    decisionCheck: {
      action: 'entry',
      investment: 300,
      leverage: 2,
      entryPrice: 95000,
      judgment: '突破回踩',
      thought: '按计划进',
      plan: { stop: '92000', invalidation: '跌破4H结构' },
      mindset: { motives: ['符合预设策略'], primary: '符合预设策略', emotions: ['平静'], intentions: [] },
    },
  },
};
const childAdd = {
  id: 'a1',
  date: '2026-12-21',
  asset: 'BTC',
  psychology: { recordedAt: '2026-12-21T08:00:00.000Z', decisionCheck: { action: 'add', parentTradeId: 'e1' } },
};
assert.equal(findLatestEntryTrade([childAdd, entry1]).id, 'e1');

const dup = duplicateValuesFromTrade(entry1);
assert.equal(dup.asset, 'BTC');
assert.equal(dup.direction, '做多');
assert.equal(dup.investment, 300);
assert.equal(dup.leverage, 2);
assert.equal(dup.entryPrice, '');
assert.equal(dup.occurred, '');
assert.equal(dup.plan.stop, '');
assert.equal(dup.plan.invalidation, '跌破4H结构');
assert.equal(hasDraftContent(dup), true);

// 3. Single & batch entry submissions + per-symbol snapshots + validation.
const base = createEmptyFormValues('entry');
const missingAsset = buildDecisionSubmission({ values: base, at: '2026-12-22T10:00:00.000Z', today: '2026-12-22' });
assert.equal(missingAsset.ok, false);
assert.equal(missingAsset.focus, 'asset');

const futureVals = { ...createEmptyFormValues('entry'), asset: 'sol', timing: 'after', occurred: '2099-01-01T00:00' };
const futureRes = buildDecisionSubmission({ values: futureVals, at: '2026-12-22T10:00:00.000Z', today: '2026-12-22' });
assert.equal(futureRes.ok, false);
assert.equal(futureRes.focus, 'occurred');

let seq = 0;
const batchVals = { ...createEmptyFormValues('entry'), asset: 'btc eth', direction: '做多', investment: 200, leverage: 2 };
const batchRes = buildDecisionSubmission({
  values: batchVals,
  batchEnabled: true,
  at: '2026-12-22T10:00:00.000Z',
  today: '2026-12-22',
  id: () => `b_${++seq}`,
  captureSnapshot: sym => ({ symbol: sym, compositeScore: sym === 'BTC' ? 80 : 65 }),
});
assert.equal(batchRes.ok, true);
assert.equal(batchRes.kind, 'batch');
assert.equal(batchRes.batch.length, 2);
assert.equal(batchRes.batch[0].asset, 'BTC');
assert.equal(batchRes.batch[1].asset, 'ETH');
assert.equal(batchRes.batch[1].psychology.decisionCheck.factorSnapshot.symbol, 'ETH');

// 4. Add position submission validates parent & leverage and builds child trade.
const addVals = { ...createEmptyFormValues('add'), parentTradeId: 'e1', changeSize: '100 USDT', positionReason: '顺势加仓' };
const addRes = buildDecisionSubmission({
  values: addVals,
  addState: { parent: 'e1', leverage: '2', before: '600', size: '100 USDT', plan: {}, edits: {}, planned: false },
  trades: [entry1],
  at: '2026-12-22T10:00:00.000Z',
  today: '2026-12-22',
  id: () => 'add_new',
});
assert.equal(addRes.ok, true);
assert.equal(addRes.kind, 'position');
assert.equal(addRes.trade.psychology.decisionCheck.parentTradeId, 'e1');
assert.equal(addRes.trade.psychology.decisionCheck.actualSize, '100 USDT');
assert.equal(addRes.trade.psychology.decisionCheck.positionExit, undefined);

// 5. Reduce position submission records locked loss / breakeven / locked profit.
const reduceLossVals = {
  ...createEmptyFormValues('reduce'),
  parentTradeId: 'e1',
  changeSize: '50%',
  realizedMode: 'loss',
  realizedPnl: '50',
  positionReason: '止损一半降低敞口',
};
const reduceLossRes = buildDecisionSubmission({
  values: reduceLossVals,
  trades: [entry1],
  at: '2026-12-22T11:00:00.000Z',
  today: '2026-12-22',
  id: () => 'reduce_loss',
});
assert.equal(reduceLossRes.ok, true);
assert.equal(reduceLossRes.trade.psychology.decisionCheck.realizedPnl, -50);
const hydratedReduce = valuesFromTrade(reduceLossRes.trade);
assert.equal(hydratedReduce.values.realizedMode, 'loss');
assert.equal(hydratedReduce.values.realizedPnl, '50');

const reduceProfitRes = buildDecisionSubmission({
  values: { ...reduceLossVals, realizedMode: 'profit', realizedPnl: '40' },
  trades: [entry1],
  at: '2026-12-22T11:05:00.000Z',
  today: '2026-12-22',
  id: () => 'reduce_profit',
});
assert.equal(reduceProfitRes.ok, true);
assert.equal(reduceProfitRes.trade.psychology.decisionCheck.realizedPnl, 40);

const reduceBreakevenRes = buildDecisionSubmission({
  values: { ...reduceLossVals, realizedMode: 'breakeven', realizedPnl: '' },
  trades: [entry1],
  at: '2026-12-22T11:10:00.000Z',
  today: '2026-12-22',
  id: () => 'reduce_be',
});
assert.equal(reduceBreakevenRes.ok, true);
assert.equal(reduceBreakevenRes.trade.psychology.decisionCheck.realizedPnl, 0);

// 6. valuesFromTrade hydrates existing entry cleanly.
const hydrated = valuesFromTrade(entry1);
assert.equal(hydrated.values.asset, 'btc');
assert.equal(hydrated.values.plan.stop, '92000');

// 7. Quick occurred date/time helpers (now / yesterday / two days ago, preserve time, clamp future time on today).
const fixedNow = new Date(2026, 11, 24, 13, 30, 0);
assert.equal(detectOccurredPreset('', fixedNow), 'now');
const yest = shiftOccurredDay('', 1, fixedNow);
assert.equal(yest, '2026-12-23T13:30');
assert.equal(detectOccurredPreset(yest, fixedNow), 'yesterday');
const yestEvening = updateOccurredTime(yest, '21:45', fixedNow);
assert.equal(yestEvening, '2026-12-23T21:45');
const twoDays = shiftOccurredDay(yestEvening, 2, fixedNow);
assert.equal(twoDays, '2026-12-22T21:45');
assert.equal(detectOccurredPreset(twoDays, fixedNow), 'twoDaysAgo');
// Switching back to today clamps a later evening time to current minute so submit never fails future validation.
assert.equal(updateOccurredDate(yestEvening, '2026-12-24', fixedNow), '2026-12-24T13:30');
assert.equal(detectOccurredPreset('2026-12-24T13:30', fixedNow), '');
assert.equal(updateOccurredDate(yestEvening, '', fixedNow), '');
assert.equal(shiftOccurredDay(yestEvening, null, fixedNow), '');

console.log('Decision form (deep in-process state machine, batch, duplicate & position add/reduce) tests passed.');
