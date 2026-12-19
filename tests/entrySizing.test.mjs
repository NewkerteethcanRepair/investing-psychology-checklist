import assert from 'node:assert/strict';
import { computeEntryPreview, computeStopPnl, parsePercentChange, parsePrice } from '../src/composables/entrySizing.mjs';
import { holdingRows, summarizePortfolio } from '../src/composables/portfolio.mjs';
import { readSignedStopPnl } from '../src/composables/reconciliationReturns.mjs';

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

// 6. Signed stop PnL parsing & live trailing stop in profit.
assert.equal(readSignedStopPnl('80 USDT'), -80);
assert.equal(readSignedStopPnl('-80 USDT'), -80);
assert.equal(readSignedStopPnl(45), -45);
assert.equal(readSignedStopPnl('0 USDT'), 0);
assert.equal(readSignedStopPnl('+20 USDT'), 20);
assert.equal(readSignedStopPnl('锁盈 20 USDT'), 20);
assert.equal(readSignedStopPnl('+$20'), 20);

assert.ok(Math.abs(computeStopPnl({ direction: '做多', notional: 600, entryPrice: 100, stop: '105' }) - 30) < 1e-9);
assert.equal(computeStopPnl({ direction: '做多', notional: 600, entryPrice: 100, stop: '100' }), 0);
assert.ok(Math.abs(computeStopPnl({ direction: '做多', notional: 600, entryPrice: 100, stop: '95' }) + 30) < 1e-9);
assert.ok(Math.abs(computeStopPnl({ direction: '做空', notional: 600, entryPrice: 100, stop: '95' }) - 30) < 1e-9);
assert.ok(Math.abs(computeStopPnl({ direction: '做多', notional: 600, stop: '+5%' }) - 30) < 1e-9);

// 7. Trailing stop locked profit (+20) with floating profit (+100): principal risk = 0, profit giveback = 80, after = 2439.
const lockedRows = holdingRows([
  {
    id: 'sol-lock', asset: 'SOL', direction: '做多', status: 'open', date: '2026-12-18', createdAt: '2026-12-18T00:00:00Z',
    psychology: {
      decisionCheck: { action: 'entry', investment: 200, leverage: 3, entryPrice: 150, plan: { stop: '140', riskAtStop: '40 USDT' } },
      exitAdjustments: {
        status: 'changed',
        items: [{ at: '2026-12-19T01:00:00Z', targets: ['stop'], reason: 'planned', changes: { stop: { from: '140', to: '155', amount: '+20 USDT' } } }],
      },
    },
  },
]);
assert.equal(lockedRows[0].stopStatus, 'locked');
assert.equal(lockedRows[0].stopPnl, 20);
assert.equal(lockedRows[0].risk, 0);
assert.equal(lockedRows[0].lockedProfit, 20);

const principalView = summarizePortfolio({ rows: lockedRows, equity: '2519', floating: '100', limit: '5', riskMode: 'principal' });
assert.equal(principalView.stopNetPnl, 20);
assert.equal(principalView.lockedProfit, 20);
assert.equal(principalView.principalRemaining, 0);
assert.equal(principalView.pct, 0);
assert.equal(principalView.profitGiveback, 80);
assert.equal(principalView.equityDrawdown, 80);
assert.equal(principalView.after, 2439);
assert.equal(principalView.exceeded, false);

const equityView = summarizePortfolio({ rows: lockedRows, equity: '2519', floating: '100', limit: '3', riskMode: 'equity' });
assert.equal(equityView.remaining, 80);
assert.ok(Math.abs(equityView.pct - (80 / 2519 * 100)) < 1e-9);
assert.equal(equityView.after, 2439);
assert.equal(equityView.exceeded, true);

// Floating below locked stop (+10 < +20) flags inconsistency.
const badFloating = summarizePortfolio({ rows: lockedRows, equity: '2429', floating: '10', limit: '5' });
assert.equal(badFloating.inconsistent, true);
assert.equal(badFloating.after, null);

// Missing floating with locked profit still shows 0 principal risk and asks for floating for drawdown/after.
const noFloatingLock = summarizePortfolio({ rows: lockedRows, equity: '2519', floating: '', limit: '5', riskMode: 'principal' });
assert.equal(noFloatingLock.inconsistent, false);
assert.equal(noFloatingLock.needsFloatingForDrawdown, true);
assert.equal(noFloatingLock.principalRemaining, 0);
assert.equal(noFloatingLock.pct, 0);
assert.equal(noFloatingLock.after, null);

// Auto-computed locked profit from moved stop price > entryPrice (no explicit amount).
const autoLockRows = holdingRows([
  {
    id: 'nvda-lock', asset: 'NVDA', direction: '做多', status: 'open', date: '2026-12-18', createdAt: '2026-12-18T00:00:00Z',
    psychology: {
      decisionCheck: { action: 'entry', investment: 200, leverage: 3, entryPrice: 120, plan: { stop: '114' } },
      exitAdjustments: {
        status: 'changed',
        items: [{ at: '2026-12-19T01:00:00Z', targets: ['stop'], reason: 'planned', changes: { stop: { from: '114', to: '126', amount: '' } } }],
      },
    },
  },
]);
assert.equal(autoLockRows[0].stopStatus, 'locked');
assert.ok(Math.abs(autoLockRows[0].stopPnl - 30) < 1e-9);
assert.equal(autoLockRows[0].autoComputed, true);

// Mixed portfolio: A locked +20, B loss -50, floating +100 -> conservative principal risk 50, drawdown 130, after 2389.
const mixedRows = [
  lockedRows[0],
  ...holdingRows([
    {
      id: 'btc-loss', asset: 'BTC', direction: '做多', status: 'open', date: '2026-12-19', createdAt: '2026-12-19T00:00:00Z',
      psychology: { decisionCheck: { action: 'entry', investment: 200, leverage: 2, plan: { stop: '90000', riskAtStop: '50 USDT' } } },
    },
  ]),
];
const mixed = summarizePortfolio({ rows: mixedRows, equity: '2519', floating: '100', limit: '5', riskMode: 'principal' });
assert.equal(mixed.stopNetPnl, -30);
assert.equal(mixed.lockedProfit, 20);
assert.equal(mixed.principalLoss, 50);
assert.equal(mixed.principalRemaining, 50);
assert.equal(mixed.profitGiveback, 100);
assert.equal(mixed.equityDrawdown, 130);
assert.equal(mixed.after, 2389);

console.log('Entry sizing and auto risk calculation passed.');
