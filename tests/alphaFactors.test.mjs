import assert from 'node:assert/strict';
import {
  attachFundingCarry,
  attachResidualMomentum,
  computeFactorSeries,
  parseOkxCandles,
  parseOkxFundingHistory,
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

// 1. Parse both full 9-column OKX rows and compact 7-column Worker tuples, respecting confirm flag.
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

// 2. Hand-verified steady uptrend bars: exact checks for BRK20, RM12, CMF20, SEQ10, DTI2060.
// Every bar i has: low = 100 + i, high = 104 + i, open = 101 + i, close = 103 + i, volume = 100.
// Check properties:
// - prevHigh at i=20 is max(high[0..19]) = 123, close[20] = 123 -> brk = 0; at i=21 prevHigh = 124, close = 124 -> brk = 0.
// - highChange = +1, lowChange = +1, unionWidth = (104+i) - (100+i-1) = 5 -> migrationBar = 1/5 = 0.2 -> rm12 = 0.2 exactly!
// - CMF20: (2*close - high - low) / (high - low) = (2*(103+i) - (104+i) - (100+i)) / 4 = 2/4 = 0.5 -> cmf = 0.5 exactly!
// - SEQ10: width = 4, tr = max(4, |104+i - (102+i)|, |100+i - (102+i)|) = 4 -> atrSimple = 4 -> strength = 1;
//   ibs = (close - low)/4 = 3/4 = 0.75; lower = (open - low)/4 = 1/4 = 0.25; upper = 0.25;
//   bullRej = 0.25 * 0.75 * 1 = 0.1875; bearRej = 0.25 * 0.25 * 1 = 0.0625;
//   bullBody = 1 * (2/4) = 0.5; bearBody = 0;
//   bullSeqBar = 0.1875 * 0.5 = 0.09375; bearSeqBar = 0 -> seq = 10 * 0.09375 = 0.9375 exactly!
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
// All returns are strictly positive, so worst-20% mean loss is clamped to 0 for both windows -> dti = 0.
assert.equal(steady[80].dti, 0);

// 3. Test DTI 20/60 improvement when earlier 60 bars had sharp drawdowns and recent 20 bars calmed down.
const calmAfterCrash = [];
let price = 100;
for (let i = 0; i < 95; i++) {
  if (i > 0) {
    if (i >= 15 && i < 75) {
      // Alternate -8% crash and +9% bounce during earlier 60-bar window.
      price *= (i % 5 === 0) ? 0.92 : 1.022;
    } else {
      // Calm +0.5% drift in recent 20 bars.
      price *= 1.005;
    }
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
assert.ok(latestDti !== null && latestDti > 1.0, `Expected positive DTI improvement, got ${latestDti}`);

// 4. Test exponential recent weighting (weightRecent = true) keeps constant-series scale identical and emphasizes recent bars.
const weightedSteady = computeFactorSeries(steadyBars, { weightRecent: true, halfLifeBars: 5 });
assert.ok(Math.abs(weightedSteady[30].seq - 0.9375) < 1e-12);
assert.ok(Math.abs(weightedSteady[30].cmf - 0.5) < 1e-12);

const cmfShiftBars = steadyBars.slice(0, 30).map((bar, idx) => (idx >= 25
  ? { ...bar, close: bar.low } // strong negative flow on last 5 bars
  : bar));
const equalCmf = computeFactorSeries(cmfShiftBars, { weightRecent: false })[29].cmf;
const recentCmf = computeFactorSeries(cmfShiftBars, { weightRecent: true, halfLifeBars: 3 })[29].cmf;
assert.ok(recentCmf < equalCmf, 'Recent negative flow should pull weighted CMF20 lower than equal-weight CMF20');

// 5. Spearman Rank IC checks (perfect positive, perfect negative, ties).
assert.ok(Math.abs(spearmanRankIC([1, 2, 3, 4, 5], [10, 20, 30, 40, 50]) - 1) < 1e-12);
assert.ok(Math.abs(spearmanRankIC([1, 2, 3, 4, 5], [50, 40, 30, 20, 10]) + 1) < 1e-12);
assert.ok(Math.abs(spearmanRankIC([1, 1, 3, 4], [10, 20, 30, 40]) - 0.9486832980505138) < 1e-9);

// 6. Cross-sectional universe evaluation across 10 synthetic coins with differentiated momentum trends.
const universe = Array.from({ length: 10 }, (_, idx) => {
  const drift = (idx - 4.5) * 0.004; // from -1.8%/day to +1.8%/day
  let p = 100;
  const candles = Array.from({ length: 120 }, (_, i) => {
    if (i > 0) p *= Math.exp(drift + ((i % 3 === 0 ? 1 : -0.5) * 0.002));
    const bullish = drift >= 0;
    return {
      ts: BASE_TS + i * DAY_MS,
      open: bullish ? p * 0.992 : p * 1.008,
      high: p * 1.015,
      low: p * 0.985,
      close: p,
      volume: 1000 + idx * 100,
      confirmed: true,
    };
  });
  return {
    instId: `COIN${idx}-USDT-SWAP`,
    symbol: `COIN${idx}`,
    last: p,
    volCcy24h: (idx + 1) * 1e7,
    candles,
  };
});

const evalResult = evaluateFactorUniverse(universe, { horizon: 1, lookback: 25, sortBy: 'ic' });
assert.equal(evalResult.coinCount, 10);
assert.equal(evalResult.leaderboard.length, 7);
const brkRow = evalResult.leaderboard.find(f => f.key === 'brk');
assert.ok(brkRow.meanIC > 0.5, `Expected strong positive momentum IC, got ${brkRow.meanIC}`);
assert.ok(brkRow.avgLsReturn > 0, `Expected positive Long-Short return, got ${brkRow.avgLsReturn}`);
assert.equal(brkRow.status, 'strong');
assert.equal(evalResult.coins.find(c => c.symbol === 'COIN9').ranks.brk, 1);

// 7. Residual momentum vs BTC (RESMOM20): pure 2x beta coin should have ~0 residual; coin with true alpha should be positive.
const btcBars = [];
const pureBetaBars = [];
const alphaBars = [];
let bPrice = 100;
let betaPrice = 100;
let alphaPrice = 100;
for (let i = 0; i < 30; i++) {
  const btcRet = i === 0 ? 0 : (i % 2 === 0 ? 0.03 : -0.015);
  if (i > 0) {
    bPrice *= Math.exp(btcRet);
    betaPrice *= Math.exp(2 * btcRet);
    alphaPrice *= Math.exp(1.5 * btcRet + 0.005);
  }
  const makeBar = (p) => ({ ts: BASE_TS + i * DAY_MS, open: p, high: p * 1.01, low: p * 0.99, close: p, volume: 100, confirmed: true });
  btcBars.push(makeBar(bPrice));
  pureBetaBars.push(makeBar(betaPrice));
  alphaBars.push(makeBar(alphaPrice));
}
const btcSeries = computeFactorSeries(btcBars);
const betaSeries = computeFactorSeries(pureBetaBars);
const alphaSeries = computeFactorSeries(alphaBars);
const btcRetMap = new Map(btcSeries.filter(p => Number.isFinite(p.logRet)).map(p => [p.ts, p.logRet]));
attachResidualMomentum(btcSeries, btcRetMap, 20);
attachResidualMomentum(betaSeries, btcRetMap, 20);
attachResidualMomentum(alphaSeries, btcRetMap, 20);
assert.ok(Math.abs(btcSeries[25].resmom) < 1e-12);
assert.ok(Math.abs(betaSeries[25].resmom) < 1e-12);
assert.ok(Math.abs(alphaSeries[25].resmom - (Math.exp(20 * 0.005) - 1)) < 1e-12);

// 8. Contrarian funding carry (CARRY3D): 72h sum negated, strictly causal (ignores future settlements).
const fundingRows = parseOkxFundingHistory(Array.from({ length: 15 }, (_, k) => ({
  fundingTime: String(BASE_TS + (k + 1) * 8 * 3600000),
  realizedRate: '-0.0002', // shorts paying longs -> positive carry!
})));
const shortSeries = computeFactorSeries(btcBars.slice(0, 6));
attachFundingCarry(shortSeries, fundingRows, DAY_MS);
// Bar 2 closes at BASE_TS + 3 * DAY_MS = 9 settlements of -0.0002 -> sum = -0.0018 -> carry = +0.0018.
assert.ok(Math.abs(shortSeries[2].carry - 0.0018) < 1e-12);

// 9. Offline demo universe (300 bars) produces complete 7-factor leaderboard with T+7 and lookback=120.
const demo = buildDemoUniverse({ instType: 'SWAP', bar: '1Dutc', bars: 300 });
const demoEval = evaluateFactorUniverse(demo.coins, { horizon: 7, lookback: 120, sortBy: 'tstat' });
assert.equal(demoEval.coinCount, 20);
assert.equal(demoEval.leaderboard.length, 7);
assert.ok(demoEval.leaderboard.every(f => Number.isFinite(f.meanIC) && f.periods > 0));
assert.equal(demoEval.leaderboard.find(f => f.key === 'dti').periods, 120);
assert.ok(demoEval.coins.every(c =>
  Number.isFinite(c.brk) && Number.isFinite(c.rm12) && Number.isFinite(c.seq) &&
  Number.isFinite(c.cmf) && Number.isFinite(c.dti) && Number.isFinite(c.resmom) && Number.isFinite(c.carry)
));

// 10. Exact Student-t p-value & Newey-West overlap deflation tests.
assert.ok(Math.abs(studentTTwoTailedP(2.262157, 9) - 0.05) < 1e-4);
assert.ok(Math.abs(studentTTwoTailedP(1.96, 10000) - 0.05) < 5e-4);
assert.equal(studentTTwoTailedP(0, 30), 1);

// Positively autocorrelated overlapping series (7-bar moving average of alternating shocks).
const rawShocks = Array.from({ length: 120 }, (_, i) => 0.02 + Math.sin(i * 0.4) * 0.08);
const nw1 = neweyWestTTest(rawShocks, 1);
const nw7 = neweyWestTTest(rawShocks, 7);
assert.ok(nw1.tStat > 0 && nw7.tStat > 0);
assert.ok(nw7.tStat < nw1.tStat, `Expected Newey-West lag-6 t-stat (${nw7.tStat}) < naive t-stat (${nw1.tStat})`);
assert.ok(nw7.pValue > nw1.pValue);

// 11. Unconfirmed forming bar (closedOnly=false) must NOT enter historical IC/return evaluation.
const withFormingBar = demo.coins.map((coin, idx) => {
  const last = coin.candles[coin.candles.length - 1];
  return {
    ...coin,
    candles: [
      ...coin.candles,
      {
        ts: last.ts + DAY_MS,
        open: last.close,
        high: last.close * (idx === 0 ? 1.5 : 1.01),
        low: last.close * 0.99,
        close: last.close * (idx === 0 ? 1.5 : 0.99),
        volume: last.volume,
        confirmed: false,
      },
    ],
  };
});
const closedEval = evaluateFactorUniverse(withFormingBar, { closedOnly: true, horizon: 1, lookback: 20 });
const openEval = evaluateFactorUniverse(withFormingBar, { closedOnly: false, horizon: 1, lookback: 20 });
assert.deepEqual(
  closedEval.leaderboard.map(r => [r.key, r.meanIC, r.avgLsReturn]),
  openEval.leaderboard.map(r => [r.key, r.meanIC, r.avgLsReturn])
);

// 11. Tie-safe Top/Bottom buckets: when every coin ties at DTI=0, Long-Short spread must be exactly 0.
const tiedCoins = Array.from({ length: 10 }, (_, idx) => {
  let p = 100;
  const candles = Array.from({ length: 100 }, (_, i) => {
    // Strictly positive returns so DTI=0 for every coin on every bar >= 80, while forward returns differ by idx!
    if (i > 0) p *= (1 + 0.002 + idx * 0.001);
    return { ts: BASE_TS + i * DAY_MS, open: p * 0.999, high: p * 1.002, low: p * 0.998, close: p, volume: 100, confirmed: true };
  });
  return { instId: `TIE${idx}-USDT-SWAP`, symbol: `TIE${idx}`, last: p, candles };
});
const tiedEval = evaluateFactorUniverse(tiedCoins, { horizon: 1, lookback: 10 });
const tiedDti = tiedEval.leaderboard.find(f => f.key === 'dti');
assert.ok(Math.abs(tiedDti.avgLsReturn) < 1e-12, `Expected 0 LS spread on all-tied DTI, got ${tiedDti.avgLsReturn}`);

console.log('Alpha factors (AF_1118+) math & cross-sectional evaluation passed.');
