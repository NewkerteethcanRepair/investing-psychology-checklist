import assert from 'node:assert/strict';
import { computeEntryPreview, parsePercentChange, parsePrice } from '../src/composables/entrySizing.mjs';
import { holdingRows, summarizePortfolio } from '../src/composables/portfolio.mjs';

assert.equal(parsePrice('58000.5'), 58000.5);
assert.equal(parsePrice('1h 收盘跌破'), null);
assert.equal(parsePercentChange('-5%'), 0.05);
assert.equal(parsePercentChange('+15%'), 0.15);
assert.equal(parsePercentChange('58000'), null);

// 1. Forward calculation from entryPrice + stop + takeProfit + margin + leverage.
const longCalc = computeEntryPreview({
  direction: '做多',
  investment: 200,
  leverage: 3,
  entryPrice: 180,
  stop: '171',
  takeProfit: '207',
  equity: 5000,
  singleRiskPct: 1,
});
assert.equal(longCalc.notional, 600);
assert.ok(Math.abs(longCalc.autoRisk - 30) < 1e-9);
assert.ok(Math.abs(longCalc.autoProfit - 90) < 1e-9);
assert.ok(Math.abs(longCalc.rr - 3) < 1e-9);
assert.equal(longCalc.riskBudget, 50);
assert.ok(Math.abs(longCalc.maxNotional - 1000) < 1e-9);
assert.ok(Math.abs(longCalc.maxMargin - 1000 / 3) < 1e-9);
assert.equal(longCalc.exceedsSingleRisk, false);
assert.deepEqual(longCalc.warnings, []);

// 2. Percent-based SL/TP without entryPrice.
const pctCalc = computeEntryPreview({
  direction: '做空',
  investment: 300,
  leverage: 5,
  stop: '-4%',
  takeProfit: '+10%',
  equity: 5000,
  singleRiskPct: 1,
});
assert.equal(pctCalc.notional, 1500);
assert.ok(Math.abs(pctCalc.autoRisk - 60) < 1e-9);
assert.ok(Math.abs(pctCalc.autoProfit - 150) < 1e-9);
assert.equal(pctCalc.exceedsSingleRisk, true);

// 3. Reverse stop price hint when user enters riskAtStop + entryPrice without stop price.
const revCalc = computeEntryPreview({
  direction: '做多',
  investment: 200,
  leverage: 3,
  entryPrice: 180,
  riskAtStop: '30 USDT',
});
assert.ok(Math.abs(revCalc.inferredStopPrice - 171) < 1e-9);

// 4. Inverted stop direction warning.
const badStop = computeEntryPreview({
  direction: '做多',
  investment: 200,
  leverage: 3,
  entryPrice: 180,
  stop: '190',
});
assert.equal(badStop.autoRisk, null);
assert.match(badStop.warnings[0], /低于入场价/);

// 5. Holding with riskAtStop but NO stop price counts as protected risk; partial holdings never blank out totals.
const rows = holdingRows([
  {
    id: 'sol', asset: 'SOL', direction: '做多', status: 'open', date: '2026-12-18', createdAt: '2026-12-18T00:00:00Z',
    psychology: { decisionCheck: { action: 'entry', investment: 200, leverage: 3, plan: {} } },
  },
  {
    id: 'eth', asset: 'ETH', direction: '做多', status: 'open', date: '2026-12-18', createdAt: '2026-12-18T01:00:00Z',
    psychology: { decisionCheck: { action: 'entry', plan: { riskAtStop: '45 USDT' } } },
  },
  {
    id: 'btc', asset: 'BTC', direction: '做多', status: 'open', date: '2026-12-18', createdAt: '2026-12-18T02:00:00Z',
    psychology: { decisionCheck: { action: 'entry', investment: 300, leverage: 2, entryPrice: 100000, plan: { stop: '95000' } } },
  },
]);
assert.equal(rows.find(r => r.id === 'eth').risk, 45);
assert.equal(rows.find(r => r.id === 'eth').warning, '');
assert.ok(Math.abs(rows.find(r => r.id === 'btc').risk - 30) < 1e-9);
assert.equal(rows.find(r => r.id === 'btc').autoComputed, true);

const summary = summarizePortfolio({ rows, equity: '5000', floating: '', limit: '5' });
assert.equal(summary.margin, 500);
assert.equal(summary.marginCount, 2);
assert.equal(summary.notional, 1200);
assert.ok(Math.abs(summary.risk - 75) < 1e-9);
assert.equal(summary.unprotectedCount, 1);
assert.equal(summary.unprotectedMargin, 200);
assert.equal(summary.assumedZeroFloating, true);
assert.ok(Math.abs(summary.pct - 1.5) < 1e-9);
assert.ok(Math.abs(summary.after - 4925) < 1e-9);

console.log('Entry sizing and auto risk calculation passed.');
