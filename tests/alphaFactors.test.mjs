import assert from 'node:assert/strict';
import {
  FACTOR_META,
  computeFactorSeries,
  parseBinanceCandles,
  parseOkxCandles,
} from '../src/modules/alpha-factors/factors.mjs';
import {
  evaluateFactorUniverse,
  neweyWestTTest,
  spearmanRankIC,
  studentTTwoTailedP,
} from '../src/modules/alpha-factors/evaluation.mjs';
import { buildDemoUniverse } from '../src/modules/alpha-factors/demoUniverse.mjs';

const DAY_MS = 86400000;
const BASE_TS = Date.UTC(2026, 0, 1);

// 0. Pure AF_1118 5 factors only (no unvalidated extra factors).
assert.deepEqual(FACTOR_META.map(m => m.key), ['brk', 'rm12', 'seq', 'cmf', 'dti']);

// 1. Parse both OKX (9-col / 7-col) and Binance (12-col / 7-col) candles with confirm flags.
const parsedFull = parseOkxCandles([
  [String(BASE_TS + 2 * DAY_MS), '102', '105', '101', '104', '500', '5', '520', '0'],
  [String(BASE_TS + 1 * DAY_MS), '100', '103', '99', '102', '400', '4', '408', '1'],
]);
assert.equal(parsedFull.length, 2);
assert.equal(parsedFull[0].confirmed, true);
assert.equal(parsedFull[1].confirmed, false);

const parsedCompact = parseOkxCandles([
  [String(BASE_TS + 1 * DAY_MS), '100', '103', '99', '102', '400', '1'],
  [String(BASE_TS + 2 * DAY_MS), '102', '105', '101', '104', '500', '0'],
]);
assert.equal(parsedCompact[0].confirmed, true);
assert.equal(parsedCompact[1].confirmed, false);

const nowTs = BASE_TS + 2 * DAY_MS + 3600000;
const parsedBin = parseBinanceCandles([
  [BASE_TS + 1 * DAY_MS, '100', '103', '99', '102', '400', BASE_TS + 2 * DAY_MS - 1],
  [BASE_TS + 2 * DAY_MS, '102', '105', '101', '104', '500', BASE_TS + 3 * DAY_MS - 1],
], nowTs);
assert.equal(parsedBin[0].confirmed, true);
assert.equal(parsedBin[1].confirmed, false);

// 2. Hand-verified steady uptrend bars: exact checks for BRK20, RM12, CMF20, SEQ10, DTI2060.
const steadyBars = Array.from({ length: 100 }, (_, i) => ({
  ts: BASE_TS + i * DAY_MS,
  open: 101 + i,
  high: 104 + i,
  low: 100 + i,
  close: 103 + i,
  volume: 100,
  confirmed: true,
}));

const steady = computeFactorSeries(steadyBars);
assert.equal(steady[19].brk, null);
assert.equal(steady[20].brk, 0);
assert.equal(steady[11].rm12, null);
assert.ok(Math.abs(steady[12].rm12 - 0.2) < 1e-12);
assert.ok(Math.abs(steady[25].cmf - 0.5) < 1e-12);
assert.ok(Math.abs(steady[30].seq - 0.9375) < 1e-12);
assert.equal(steady[79].dti, null);
assert.equal(steady[80].dti, 0);

// 3. Test DTI 20/60 improvement when earlier 60 bars had drawdowns and recent 20 bars calmed down.
const calmAfterCrash = [];
let price = 100;
for (let i = 0; i < 95; i++) {
  if (i > 0) {
    price *= (i >= 15 && i < 75) ? (i % 5 === 0 ? 0.92 : 1.022) : 1.005;
  }
  calmAfterCrash.push({
    ts: BASE_TS + i * DAY_MS,
    open: price * 0.995,
    high: price * 1.01,
    low: price * 0.99,
    close: price,
    volume: 500,
    confirmed: true,
  });
}
const dtiSeries = computeFactorSeries(calmAfterCrash);
const latestDti = dtiSeries[dtiSeries.length - 1].dti;
assert.ok(latestDti !== null && latestDti > 1.0);

// 4. Test exponential recent weighting (weightRecent = true).
const weightedSteady = computeFactorSeries(steadyBars, { weightRecent: true, halfLifeBars: 5 });
assert.ok(Math.abs(weightedSteady[30].seq - 0.9375) < 1e-12);
assert.ok(Math.abs(weightedSteady[30].cmf - 0.5) < 1e-12);

const cmfShiftBars = steadyBars.slice(0, 30).map((bar, idx) => (idx >= 25 ? { ...bar, close: bar.low } : bar));
const equalCmf = computeFactorSeries(cmfShiftBars, { weightRecent: false })[29].cmf;
const recentCmf = computeFactorSeries(cmfShiftBars, { weightRecent: true, halfLifeBars: 3 })[29].cmf;
assert.ok(recentCmf < equalCmf);

// 5. Dual-exchange (OKX + Binance) fusion averages factors independently per exchange (immune to volume unit mismatch).
const okxOnly = steadyBars.slice(0, 40).map(b => ({ ...b, volume: 100 }));
const binOnly = steadyBars.slice(0, 40).map(b => ({ ...b, close: b.low, volume: 1000000 })); // CMF = -1 on Binance, +0.5 on OKX
const fusedCheck = evaluateFactorUniverse([
  { symbol: 'SOL', instId: 'SOL-USDT-SWAP', exchanges: { okx: okxOnly, binance: binOnly } },
], { weightRecent: false, horizon: 1, lookback: 10 });
const solRow = fusedCheck.coins[0];
assert.equal(solRow.dualExchange, true);
assert.ok(Math.abs(solRow.byExchange.okx.cmf - 0.5) < 1e-12);
assert.ok(Math.abs(solRow.byExchange.binance.cmf + 1.0) < 1e-12);
// Mean of +0.5 and -1.0 = -0.25 despite 10,000x volume unit difference!
assert.ok(Math.abs(solRow.cmf - (-0.25)) < 1e-12);

// 6. Spearman Rank IC, Student-t p-value & Newey-West overlap deflation.
assert.ok(Math.abs(spearmanRankIC([1, 2, 3, 4, 5], [10, 20, 30, 40, 50]) - 1) < 1e-12);
assert.ok(Math.abs(spearmanRankIC([1, 2, 3, 4, 5], [50, 40, 30, 20, 10]) + 1) < 1e-12);
assert.ok(Math.abs(studentTTwoTailedP(2.262157, 9) - 0.05) < 1e-4);
assert.ok(Math.abs(studentTTwoTailedP(1.96, 10000) - 0.05) < 5e-4);

const rawShocks = Array.from({ length: 120 }, (_, i) => 0.02 + Math.sin(i * 0.4) * 0.08);
const nw1 = neweyWestTTest(rawShocks, 1);
const nw7 = neweyWestTTest(rawShocks, 7);
assert.ok(nw7.tStat < nw1.tStat && nw7.pValue > nw1.pValue);

// 7. Dual-exchange 300-day offline demo universe produces complete 5-factor regime monitor (T+7, lookback=120).
const demo = buildDemoUniverse({ exchangeMode: 'fused', instType: 'SWAP', bars: 300 });
const demoEval = evaluateFactorUniverse(demo.coins, { weightRecent: true, horizon: 7, lookback: 120, sortBy: 'ic' });
assert.equal(demoEval.coinCount, 20);
assert.equal(demoEval.dualExchangeCount, 20);
assert.equal(demoEval.leaderboard.length, 5);
assert.ok(demoEval.leaderboard.every(f => Number.isFinite(f.meanIC) && f.periods === 120 && Number.isFinite(f.currentDrawdown)));
assert.ok(demoEval.coins.every(c =>
  c.dualExchange && c.byExchange.okx && c.byExchange.binance &&
  Number.isFinite(c.brk) && Number.isFinite(c.rm12) && Number.isFinite(c.seq) && Number.isFinite(c.cmf) && Number.isFinite(c.dti)
));

// 8. Unconfirmed forming bar (closedOnly=false) must NOT enter historical IC/return evaluation.
const withFormingBar = demo.coins.map((coin, idx) => {
  const appendUnclosed = list => {
    const last = list[list.length - 1];
    return [...list, {
      ts: last.ts + DAY_MS,
      open: last.close,
      high: last.close * (idx === 0 ? 1.5 : 1.01),
      low: last.close * 0.99,
      close: last.close * (idx === 0 ? 1.5 : 0.99),
      volume: last.volume,
      confirmed: false,
    }];
  };
  return {
    ...coin,
    exchanges: {
      okx: appendUnclosed(coin.exchanges.okx),
      binance: appendUnclosed(coin.exchanges.binance),
    },
  };
});
const closedEval = evaluateFactorUniverse(withFormingBar, { closedOnly: true, horizon: 7, lookback: 60 });
const openEval = evaluateFactorUniverse(withFormingBar, { closedOnly: false, horizon: 7, lookback: 60 });
assert.deepEqual(
  closedEval.leaderboard.map(r => [r.key, r.meanIC, r.avgLsReturn]),
  openEval.leaderboard.map(r => [r.key, r.meanIC, r.avgLsReturn])
);

// 9. Tie-safe Top/Bottom buckets: all-tied DTI=0 produces 0 Long-Short spread.
const tiedCoins = Array.from({ length: 10 }, (_, idx) => {
  let p = 100;
  const candles = Array.from({ length: 100 }, (_, i) => {
    if (i > 0) p *= (1 + 0.002 + idx * 0.001);
    return { ts: BASE_TS + i * DAY_MS, open: p * 0.999, high: p * 1.002, low: p * 0.998, close: p, volume: 100, confirmed: true };
  });
  return { instId: `TIE${idx}-USDT-SWAP`, symbol: `TIE${idx}`, last: p, candles };
});
const tiedEval = evaluateFactorUniverse(tiedCoins, { horizon: 1, lookback: 10 });
const tiedDti = tiedEval.leaderboard.find(f => f.key === 'dti');
assert.ok(Math.abs(tiedDti.avgLsReturn) < 1e-12);

console.log('Alpha factors (AF_1118 dual-exchange 1D) math & regime evaluation passed.');
