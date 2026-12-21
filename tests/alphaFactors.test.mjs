import assert from 'node:assert/strict';
import {
  FACTOR_META,
  attachResidualMomentum,
  computeFactorSeries,
  computeFundingCarryAtTs,
  parseBinanceCandles,
  parseFundingHistory,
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

// 0. All 7 factors present (AF_1118 5 core + RESMOM20 + CARRY3D).
assert.deepEqual(FACTOR_META.map(m => m.key), ['brk', 'rm12', 'seq', 'cmf', 'dti', 'resmom', 'carry']);

// 1. Parse both OKX and Binance candles with confirm flags.
const parsedFull = parseOkxCandles([
  [String(BASE_TS + 2 * DAY_MS), '102', '105', '101', '104', '500', '5', '520', '0'],
  [String(BASE_TS + 1 * DAY_MS), '100', '103', '99', '102', '400', '4', '408', '1'],
]);
assert.equal(parsedFull[0].confirmed, true);
assert.equal(parsedFull[1].confirmed, false);

const nowTs = BASE_TS + 2 * DAY_MS + 3600000;
const parsedBin = parseBinanceCandles([
  [BASE_TS + 1 * DAY_MS, '100', '103', '99', '102', '400', BASE_TS + 2 * DAY_MS - 1],
  [BASE_TS + 2 * DAY_MS, '102', '105', '101', '104', '500', BASE_TS + 3 * DAY_MS - 1],
], nowTs);
assert.equal(parsedBin[0].confirmed, true);
assert.equal(parsedBin[1].confirmed, false);

// 2. Exact checks for AF_1118 5 core factors.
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
assert.ok(Math.abs(steady[12].rm12 - 0.2) < 1e-12);
assert.ok(Math.abs(steady[25].cmf - 0.5) < 1e-12);
assert.ok(Math.abs(steady[30].seq - 0.9375) < 1e-12);
assert.equal(steady[79].dti, null);
assert.equal(steady[80].dti, 0);

// 3. Dual-exchange fusion (candles + funding) computes per exchange first and averages without volume sum bias.
const okxOnly = steadyBars.slice(0, 40).map(b => ({ ...b, volume: 100 }));
const binOnly = steadyBars.slice(0, 40).map(b => ({ ...b, close: b.low, volume: 1000000 }));
const okxFunding = Array.from({ length: 12 }, (_, k) => ({
  ts: BASE_TS + (k + 1) * 8 * 3600000,
  rate: -0.0002,
}));
const binFunding = Array.from({ length: 12 }, (_, k) => ({
  ts: BASE_TS + (k + 1) * 8 * 3600000,
  rate: 0.0001,
}));
const carryOkx = computeFundingCarryAtTs(steadyBars.slice(0, 6).map(b => b.ts), parseFundingHistory(okxFunding), DAY_MS);
assert.ok(Math.abs(carryOkx.get(steadyBars[2].ts) - 0.0018) < 1e-12);

const fusedCheck = evaluateFactorUniverse([
  {
    symbol: 'SOL',
    instId: 'SOL-USDT-SWAP',
    exchanges: { okx: okxOnly, binance: binOnly },
    fundingByExchange: { okx: okxFunding, binance: binFunding },
  },
], { weightRecent: false, horizon: 1, lookback: 10 });
const solRow = fusedCheck.coins[0];
assert.equal(solRow.dualExchange, true);
assert.ok(Math.abs(solRow.cmf - (-0.25)) < 1e-12);

// 4. Residual momentum (RESMOM20): pure 2x beta coin = 0 residual, pure alpha coin > 0.
const btcBars = [];
const betaBars = [];
const alphaBars = [];
let bP = 100;
let betaP = 100;
let alphaP = 100;
for (let i = 0; i < 30; i++) {
  const r = i === 0 ? 0 : (i % 2 === 0 ? 0.03 : -0.015);
  if (i > 0) {
    bP *= Math.exp(r);
    betaP *= Math.exp(2 * r);
    alphaP *= Math.exp(1.5 * r + 0.005);
  }
  const mk = p => ({ ts: BASE_TS + i * DAY_MS, open: p, high: p * 1.01, low: p * 0.99, close: p, volume: 100, confirmed: true });
  btcBars.push(mk(bP));
  betaBars.push(mk(betaP));
  alphaBars.push(mk(alphaP));
}
const btcS = computeFactorSeries(btcBars);
const betaS = computeFactorSeries(betaBars);
const alphaS = computeFactorSeries(alphaBars);
const btcMap = new Map(btcS.filter(p => Number.isFinite(p.logRet)).map(p => [p.ts, p.logRet]));
attachResidualMomentum(betaS, btcMap, 20);
attachResidualMomentum(alphaS, btcMap, 20);
assert.ok(Math.abs(betaS[25].resmom) < 1e-12);
assert.ok(Math.abs(alphaS[25].resmom - (Math.exp(20 * 0.005) - 1)) < 1e-12);

// 5. Spearman Rank IC, Student-t p-value & Newey-West overlap deflation.
assert.ok(Math.abs(spearmanRankIC([1, 2, 3, 4, 5], [10, 20, 30, 40, 50]) - 1) < 1e-12);
assert.ok(Math.abs(studentTTwoTailedP(2.262157, 9) - 0.05) < 1e-4);
const rawShocks = Array.from({ length: 120 }, (_, i) => 0.02 + Math.sin(i * 0.4) * 0.08);
const nw1 = neweyWestTTest(rawShocks, 1);
const nw7 = neweyWestTTest(rawShocks, 7);
assert.ok(nw7.tStat < nw1.tStat && nw7.pValue > nw1.pValue);

// 6. Strict asset-class separation: crypto = Top 15 blue-chip (no meme) & 7 factors; stock = strictly 5 AF_1118 factors.
const cryptoDemo = buildDemoUniverse({ assetClass: 'crypto', exchangeMode: 'fused', instType: 'SWAP', limit: 15, bars: 300 });
assert.equal(cryptoDemo.coins.length, 15);
assert.equal(cryptoDemo.coins[0].symbol, 'BTC');
assert.equal(cryptoDemo.coins[0].mcapRank, 1);
assert.ok(!cryptoDemo.coins.some(c => ['NVDA', 'TSLA', 'AAPL', 'SHIB', 'DOGE', 'PEPE', 'WIF'].includes(c.symbol)));

const cryptoEval = evaluateFactorUniverse(cryptoDemo.coins, { assetClass: 'crypto', weightRecent: true, horizon: 7, lookback: 120, sortBy: 'tstat' });
assert.equal(cryptoEval.coinCount, 15);
assert.equal(cryptoEval.dualExchangeCount, 15);
assert.equal(cryptoEval.leaderboard.length, 7);
assert.ok(cryptoEval.leaderboard.every(f => Number.isFinite(f.meanIC) && Number.isFinite(f.tStat) && Number.isFinite(f.pValue)));

const stockDemo = buildDemoUniverse({ assetClass: 'stock', exchangeMode: 'fused', instType: 'SWAP', limit: 15, bars: 300 });
assert.equal(stockDemo.coins[0].symbol, 'NVDA');
assert.ok(!stockDemo.coins.some(c => ['BTC', 'ETH', 'SOL'].includes(c.symbol)));
const stockEval = evaluateFactorUniverse(stockDemo.coins, { assetClass: 'stock', weightRecent: true, horizon: 7, lookback: 120, sortBy: 'tstat' });
assert.equal(stockEval.coinCount, 15);
assert.equal(stockEval.leaderboard.length, 5);
assert.deepEqual(stockEval.leaderboard.map(f => f.key).sort(), ['brk', 'cmf', 'dti', 'rm12', 'seq']);
assert.ok(stockEval.coins.every(c => c.resmom === null && c.carry === null));

// 7. Unconfirmed forming bar (closedOnly=false) never leaks into historical leaderboard.
const withForming = cryptoDemo.coins.map((coin, idx) => {
  const addBar = list => {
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
  return { ...coin, exchanges: { okx: addBar(coin.exchanges.okx), binance: addBar(coin.exchanges.binance) } };
});
const closedEval = evaluateFactorUniverse(withForming, { assetClass: 'crypto', closedOnly: true, horizon: 7, lookback: 60 });
const openEval = evaluateFactorUniverse(withForming, { assetClass: 'crypto', closedOnly: false, horizon: 7, lookback: 60 });
assert.deepEqual(
  closedEval.leaderboard.map(r => [r.key, r.meanIC, r.tStat]),
  openEval.leaderboard.map(r => [r.key, r.meanIC, r.tStat])
);

// 8. Symbol normalization, pool lookup, demo isolation, snapshots & direction hints
import {
  buildFactorSnapshot,
  classifyFactorAsset,
  factorDirectionHint,
  lookupFactorInPools,
  normalizeFactorSymbol,
  shouldCaptureFactorSnapshot,
} from '../src/modules/alpha-factors/factorLookup.mjs';

assert.equal(normalizeFactorSymbol('btc'), 'BTC');
assert.equal(normalizeFactorSymbol('BTC/USDT'), 'BTC');
assert.equal(normalizeFactorSymbol('BTC-USDT-SWAP'), 'BTC');
assert.equal(normalizeFactorSymbol('ETHUSDT'), 'ETH');
assert.equal(normalizeFactorSymbol('$nvda'), 'NVDA');
assert.equal(normalizeFactorSymbol('1000PEPE-USDT-SWAP'), 'PEPE');
assert.equal(normalizeFactorSymbol('贵州茅台'), '');
assert.equal(normalizeFactorSymbol(''), '');

assert.equal(classifyFactorAsset('NVDA'), 'stock');
assert.equal(classifyFactorAsset('BTC-USDT-SWAP'), 'crypto');
assert.equal(classifyFactorAsset('茅台'), '');

const livePools = {
  crypto: { assetClass: 'crypto', source: 'okx,binance', latestTs: cryptoEval.latestTs, coins: cryptoEval.coins },
  stock: { assetClass: 'stock', source: 'okx', latestTs: stockEval.latestTs, coins: stockEval.coins },
};
const btcMatch = lookupFactorInPools(livePools, 'btc-usdt-swap');
assert.ok(btcMatch);
assert.equal(btcMatch.symbol, 'BTC');
assert.equal(btcMatch.assetClass, 'crypto');
assert.equal(btcMatch.factorMeta.length, 7);

const nvdaMatch = lookupFactorInPools(livePools, 'nvda');
assert.ok(nvdaMatch);
assert.equal(nvdaMatch.symbol, 'NVDA');
assert.equal(nvdaMatch.assetClass, 'stock');
assert.equal(nvdaMatch.factorMeta.length, 5);

assert.equal(lookupFactorInPools(livePools, 'SNDK'), null);
assert.equal(lookupFactorInPools(livePools, '贵州茅台'), null);

const demoPools = {
  crypto: { assetClass: 'crypto', source: 'demo', latestTs: cryptoEval.latestTs, coins: cryptoEval.coins },
  stock: null,
};
assert.equal(lookupFactorInPools(demoPools, 'BTC'), null);
const demoMatch = lookupFactorInPools(demoPools, 'BTC', { allowDemo: true });
assert.ok(demoMatch && demoMatch.isDemo);
assert.equal(buildFactorSnapshot(demoMatch), null);

const liveSnap = buildFactorSnapshot(btcMatch, '2026-12-21T10:00:00.000Z');
assert.ok(liveSnap);
assert.equal(liveSnap.symbol, 'BTC');
assert.equal(liveSnap.assetClass, 'crypto');
assert.ok(Number.isFinite(liveSnap.compositeScore));
assert.ok(Number.isFinite(liveSnap.values.brk));

const nowMs = Date.parse('2026-12-21T10:00:00.000Z');
assert.equal(shouldCaptureFactorSnapshot({ after: false, now: nowMs }), true);
assert.equal(shouldCaptureFactorSnapshot({ after: true, occurred: '', now: nowMs }), true);
assert.equal(shouldCaptureFactorSnapshot({ after: true, occurred: '2026-12-21T08:00:00.000Z', now: nowMs }), true);
assert.equal(shouldCaptureFactorSnapshot({ after: true, occurred: '2026-12-10T08:00:00.000Z', now: nowMs }), false);

assert.ok(factorDirectionHint({ coin: { compositeScore: 22 } }, '做多'));
assert.equal(factorDirectionHint({ coin: { compositeScore: 75 } }, '做多'), null);
assert.ok(factorDirectionHint({ coin: { compositeScore: 81 } }, '做空'));
assert.equal(factorDirectionHint({ coin: { compositeScore: 25 } }, '做空'), null);

const defaultEval = evaluateFactorUniverse(cryptoDemo.coins, { assetClass: 'crypto' });
assert.equal(defaultEval.horizon, 5);
assert.equal(defaultEval.lookback, 180);
assert.ok(defaultEval.leaderboard.every(r => ['tailwind', 'neutral', 'headwind', 'insufficient'].includes(r.recent30Status)));

const regimePools = {
  crypto: {
    assetClass: 'crypto',
    source: 'okx,binance',
    latestTs: defaultEval.latestTs,
    horizon: defaultEval.horizon,
    lookback: defaultEval.lookback,
    coins: defaultEval.coins,
    leaderboard: defaultEval.leaderboard,
  },
  stock: null,
};
const btcRegime = lookupFactorInPools(regimePools, 'BTC');
assert.ok(btcRegime.poolRegime);
assert.ok(Number.isFinite(btcRegime.poolRegime.meanIC30));
assert.ok(Number.isFinite(btcRegime.factorStats.brk.recent30IC));

console.log('Alpha factors (7-factor dual-exchange crypto/stock split) tests passed.');
