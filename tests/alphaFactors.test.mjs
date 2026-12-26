import assert from 'node:assert/strict';
import {
  FACTOR_META,
  attachResidualMomentum,
  computeFactorSeries,
  computeFundingCarryAtTs,
  computeOiDivergenceAtTs,
  computeSmartMoneyAtTs,
  parseBinanceCandles,
  parseFundingHistory,
  parseOkxCandles,
  parseTimeValueSeries,
} from '../src/modules/alpha-factors/factors.mjs';
import {
  REGIME_RAW_WEIGHTS,
  computeFactorCorrelation,
  evaluateFactorUniverse,
  neweyWestTTest,
  resolveFactorWeights,
  spearmanRankIC,
  studentTTwoTailedP,
} from '../src/modules/alpha-factors/evaluation.mjs';
import { buildDemoUniverse } from '../src/modules/alpha-factors/demoUniverse.mjs';
import {
  buildDemoTiming,
  computeEntryTiming,
  evaluateEntryTiming,
  summarizeTimingHint,
} from '../src/modules/alpha-factors/entryTiming.mjs';

const DAY_MS = 86400000;
const BASE_TS = Date.UTC(2026, 0, 1);

// 0. All 10 factors present (AF_1118 5 core + RESMOM20 + CARRY3D + OIDIV5 + SMARTLS + VOLC).
assert.deepEqual(FACTOR_META.map(m => m.key), ['brk', 'rm12', 'seq', 'cmf', 'dti', 'resmom', 'carry', 'oidiv', 'smartls', 'volc']);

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
assert.equal(cryptoEval.leaderboard.length, 10);
assert.ok(cryptoEval.leaderboard.every(f => Number.isFinite(f.meanIC) && Number.isFinite(f.tStat) && Number.isFinite(f.pValue)));

const stockDemo = buildDemoUniverse({ assetClass: 'stock', exchangeMode: 'fused', instType: 'SWAP', limit: 15, bars: 300 });
assert.equal(stockDemo.coins[0].symbol, 'NVDA');
assert.ok(!stockDemo.coins.some(c => ['BTC', 'ETH', 'SOL'].includes(c.symbol)));
const stockEval = evaluateFactorUniverse(stockDemo.coins, { assetClass: 'stock', weightRecent: true, horizon: 7, lookback: 120, sortBy: 'tstat' });
assert.equal(stockEval.coinCount, 15);
assert.equal(stockEval.leaderboard.length, 5);
assert.deepEqual(stockEval.leaderboard.map(f => f.key).sort(), ['brk', 'cmf', 'dti', 'rm12', 'seq']);
assert.ok(stockEval.coins.every(c => c.resmom === null && c.carry === null && c.oidiv === null && c.smartls === null && c.volc === null));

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
  DEFAULT_FACTOR_EVAL_OPTS,
  atrStopPrice,
  buildFactorSnapshot,
  captureSymbolSnapshot,
  classifyFactorAsset,
  factorDirectionHint,
  lookupFactorInPools,
  normalizeFactorSymbol,
  shouldCaptureFactorSnapshot,
} from '../src/modules/alpha-factors/factorLookup.mjs';

assert.equal(DEFAULT_FACTOR_EVAL_OPTS.closedOnly, false);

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
assert.equal(btcMatch.factorMeta.length, 10);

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

// 8. 1D & 4D ATR% and Top-5 intraday drawdown (MAE) metrics in evaluation report.
assert.ok(defaultEval.coins.every(c => Number.isFinite(c.atr14Pct) && c.atr14Pct > 0));
assert.ok(defaultEval.coins.every(c => Number.isFinite(c.atr4dPct) && c.atr4dPct > c.atr14Pct));
for (const row of defaultEval.leaderboard) {
  assert.ok(row.avgTop5Mae === null || row.avgTop5Mae <= 0);
  assert.ok(row.top5Hit4Rate === null || (row.top5Hit4Rate >= 0 && row.top5Hit4Rate <= 1));
}

// 9. 4H position + 1H trigger + leverage/stop volatility guards.
const HOUR_MS = 3600000;
const makeBars = (prices, stepMs, rangePct = 0.025) => prices.map((close, idx) => {
  const open = idx > 0 ? prices[idx - 1] : close;
  const high = Math.max(open, close) * (1 + rangePct / 2);
  const low = Math.min(open, close) * (1 - rangePct / 2);
  return { ts: BASE_TS + idx * stepMs, open, high, low, close, volume: 500, confirmed: true };
});

// Overheated 4H spike + 3x leverage => must flag 'avoid' (anti-chase & leverage risk).
const spikePrices4h = [
  ...Array.from({ length: 50 }, (_, i) => 100 + i * 0.1),
  106, 108, 111, 115, 119, 123,
];
const spikePrices1h = [
  ...Array.from({ length: 50 }, (_, i) => 105 + i * 0.2),
  116, 118, 119, 121, 122, 123,
];
const hotTiming = computeEntryTiming({
  symbol: 'HYPE',
  instId: 'HYPE-USDT-SWAP',
  candles4h: makeBars(spikePrices4h, 4 * HOUR_MS, 0.03),
  candles1h: makeBars(spikePrices1h, HOUR_MS, 0.015),
});
assert.ok(hotTiming.stretch4hAtr >= 2.0);
const hotEval = evaluateEntryTiming(hotTiming, { direction: '做多', leverage: 3, score1d: 88 });
assert.equal(hotEval.verdict, 'avoid');
assert.equal(hotEval.tagType, 'danger');

// Pullback still falling below 1H EMA20 => wait for stabilization.
const pullback4h = [
  ...Array.from({ length: 52 }, (_, i) => 100 + i * 0.3),
  115.5, 114.8, 114.2, 113.8,
];
const falling1h = [
  ...Array.from({ length: 50 }, (_, i) => 112 + i * 0.08),
  115.5, 115.0, 114.5, 114.0, 113.6, 113.2,
];
const pullTiming = computeEntryTiming({
  symbol: 'ETH',
  instId: 'ETH-USDT-SWAP',
  candles4h: makeBars(pullback4h, 4 * HOUR_MS, 0.025),
  candles1h: makeBars(falling1h, HOUR_MS, 0.012),
});
assert.equal(pullTiming.trigger1hLong, 'pulling_back');
const pullEval = evaluateEntryTiming(pullTiming, { direction: '做多', leverage: 1 });
assert.equal(pullEval.verdict, 'wait');

// Reclaimed 1H EMA20 in comfortable 4H zone => ready on 1x, but flagged if stop < 1x 4H ATR.
const reclaimed1h = [
  ...Array.from({ length: 50 }, (_, i) => 112 + i * 0.05),
  114.3, 113.8, 113.5, 114.0, 114.6, 115.1,
];
const readyTiming = computeEntryTiming({
  symbol: 'ETH',
  instId: 'ETH-USDT-SWAP',
  candles4h: makeBars(pullback4h, 4 * HOUR_MS, 0.025),
  candles1h: makeBars(reclaimed1h, HOUR_MS, 0.012),
});
assert.equal(readyTiming.trigger1hLong, 'reclaimed');
const readyEval = evaluateEntryTiming(readyTiming, { direction: '做多', leverage: 1, score1d: 82 });
assert.equal(readyEval.verdict, 'ready');
const tightStopEval = evaluateEntryTiming(readyTiming, {
  direction: '做多',
  leverage: 3,
  entryPrice: 115.1,
  stopPrice: 114.2, // ~0.78% stop < 4H ATR (~2.5%)
});
assert.equal(tightStopEval.verdict, 'avoid');
assert.ok(tightStopEval.items.some(item => item.key === 'vol' && item.level === 'danger'));

// Snapshot attaches compact timing state cleanly.
const snapWithTiming = buildFactorSnapshot(btcMatch, '2026-12-22T08:00:00.000Z', hotTiming, hotEval);
assert.equal(snapWithTiming.timing.verdict, 'avoid');
assert.equal(snapWithTiming.timing.instId, 'HYPE-USDT-SWAP');
assert.ok(buildDemoTiming('SOL', 180).price > 0);

// Compact table hint badges for ranking table.
const hotHint = summarizeTimingHint(hotTiming, { direction: '做多', score1d: 88 });
assert.equal(hotHint.badge, '过热别追');
assert.equal(hotHint.tagType, 'danger');
assert.match(hotHint.subText, /回踩看/);

const pullHint = summarizeTimingHint(pullTiming, { direction: '做多' });
assert.equal(pullHint.badge, '等1H企稳');
assert.equal(pullHint.tagType, 'warning');
assert.match(pullHint.subText, /站回/);

const readyHint = summarizeTimingHint(readyTiming, { direction: '做多', score1d: 82 });
assert.equal(readyHint.badge, '可关注');
assert.equal(readyHint.tagType, 'success');
assert.match(readyHint.subText, /参考损/);
assert.ok(readyHint.pullbackZone.includes('~'));
assert.ok(readyHint.safeLev >= 1 && readyHint.safeLev <= 5);

// Unified symbol snapshot capture helper & ATR stop price helper.
const unifiedSnap = captureSymbolSnapshot(livePools, { BTC: readyTiming }, 'btc-usdt-swap', {
  direction: '做多',
  leverage: 1,
  after: false,
  at: '2026-12-22T08:00:00.000Z',
  now: Date.parse('2026-12-22T08:00:00.000Z'),
});
assert.ok(unifiedSnap && unifiedSnap.symbol === 'BTC' && unifiedSnap.timing?.verdict === 'ready');
assert.equal(
  captureSymbolSnapshot(livePools, { BTC: readyTiming }, 'btc', {
    after: true,
    occurred: '2026-12-01T00:00:00.000Z',
    now: Date.parse('2026-12-22T08:00:00.000Z'),
  }),
  null,
);
assert.equal(atrStopPrice({ close: 100, atr14Pct: 0.05 }), 95);

// 10. Plan A static core weights & observation-only demotion (core / damped / equal).
const stockCore = evaluateFactorUniverse(stockDemo.coins, { assetClass: 'stock', scoreMode: 'core', horizon: 5, lookback: 60 });
assert.equal(stockCore.scoreMode, 'core');
assert.equal(stockCore.factorWeights.cmf, 0);
assert.equal(stockCore.factorWeights.dti, 0);
assert.ok(Math.abs(stockCore.factorWeights.brk - 1 / 3) < 1e-12);
assert.equal(stockCore.leaderboard.find(r => r.key === 'cmf').observationOnly, true);
assert.equal(stockCore.leaderboard.find(r => r.key === 'dti').observationOnly, true);
assert.equal(stockCore.leaderboard.find(r => r.key === 'brk').observationOnly, false);
for (const c of stockCore.coins) {
  const expectedCore = (c.percentiles.brk + c.percentiles.rm12 + c.percentiles.seq) / 3;
  assert.ok(Math.abs(c.compositeScore - expectedCore) < 1e-9);
  assert.ok(Math.abs(c.af1118Score - expectedCore) < 1e-9);
}

const stockDamped = evaluateFactorUniverse(stockDemo.coins, { assetClass: 'stock', scoreMode: 'damped', horizon: 5, lookback: 60 });
assert.equal(stockDamped.scoreMode, 'damped');
assert.ok(Math.abs(stockDamped.factorWeights.cmf - 0.25 / 3.5) < 1e-12);
assert.ok(Math.abs(stockDamped.factorWeights.dti - 0.25 / 3.5) < 1e-12);
assert.ok(Math.abs(stockDamped.factorWeights.brk - 1 / 3.5) < 1e-12);

const stockEqual = evaluateFactorUniverse(stockDemo.coins, { assetClass: 'stock', scoreMode: 'equal', horizon: 5, lookback: 60 });
assert.equal(stockEqual.scoreMode, 'equal');
assert.ok(Math.abs(stockEqual.factorWeights.cmf - 0.2) < 1e-12);
for (const c of stockEqual.coins) {
  assert.ok(Math.abs(c.compositeScore - c.equalScore) < 1e-9);
}

const cryptoCore = evaluateFactorUniverse(cryptoDemo.coins, { assetClass: 'crypto', scoreMode: 'core', horizon: 5, lookback: 60 });
assert.equal(cryptoCore.factorWeights.cmf, 0);
assert.equal(cryptoCore.factorWeights.dti, 0);
assert.ok(Math.abs(cryptoCore.factorWeights.brk - 1 / 8) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.resmom - 1 / 8) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.carry - 1 / 8) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.oidiv - 1 / 8) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.smartls - 1 / 8) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.volc - 1 / 8) < 1e-12);
assert.equal(liveSnap.scoreMode, 'adaptive');

// 11. Real-time market weather weighting ('regime'): zero-lag trend vs defensive switch.
const makeTrendCoins = (dailyDrift, rangePct) => ['BTC', 'ETH', 'SOL', 'BNB', 'XRP'].map((sym, idx) => {
  let p = 100 * (idx + 1);
  const bars = [];
  for (let i = 0; i < 100; i++) {
    p *= Math.exp(dailyDrift + (idx % 2 === 0 ? 0.0005 : -0.0003));
    bars.push({
      ts: BASE_TS + i * DAY_MS,
      open: p * (1 - rangePct * 0.2),
      high: p * (1 + rangePct * 0.5),
      low: p * (1 - rangePct * 0.5),
      close: p,
      volume: 1000,
      confirmed: true,
    });
  }
  return { symbol: sym, instId: `${sym}-USDT-SWAP`, exchanges: { binance: bars } };
});

const bullEval = evaluateFactorUniverse(makeTrendCoins(0.006, 0.025), { assetClass: 'crypto', scoreMode: 'regime', horizon: 5, lookback: 30 });
assert.equal(bullEval.scoreMode, 'regime');
assert.equal(bullEval.marketWeather.state, 'trend');
assert.ok(bullEval.factorWeights.brk > bullEval.factorWeights.dti);
assert.ok(bullEval.factorWeights.dti > 0);
const trendSum = Object.values(REGIME_RAW_WEIGHTS.trend).reduce((a, b) => a + b, 0);
assert.ok(Math.abs(bullEval.factorWeights.brk - REGIME_RAW_WEIGHTS.trend.brk / trendSum) < 1e-12);

const bearEval = evaluateFactorUniverse(makeTrendCoins(-0.006, 0.03), { assetClass: 'crypto', scoreMode: 'regime', horizon: 5, lookback: 30 });
assert.equal(bearEval.marketWeather.state, 'defensive');
assert.ok(bearEval.factorWeights.dti > bearEval.factorWeights.brk);
assert.ok(bearEval.factorWeights.carry > bearEval.factorWeights.brk);
const defSum = Object.values(REGIME_RAW_WEIGHTS.defensive).reduce((a, b) => a + b, 0);
assert.ok(Math.abs(bearEval.factorWeights.dti - REGIME_RAW_WEIGHTS.defensive.dti / defSum) < 1e-12);

// Volatility spike alone forces defensive mode even during an uptrend.
const highVolBull = evaluateFactorUniverse(makeTrendCoins(0.005, 0.08), { assetClass: 'crypto', scoreMode: 'regime', horizon: 5, lookback: 30 });
assert.equal(highVolBull.marketWeather.state, 'defensive');
assert.equal(highVolBull.marketWeather.highVol, true);

// Stock pool also supports regime mode without crypto extensions.
const stockRegime = evaluateFactorUniverse(stockDemo.coins, { assetClass: 'stock', scoreMode: 'regime', horizon: 5, lookback: 60 });
assert.equal(stockRegime.scoreMode, 'regime');
assert.ok(['trend', 'balanced', 'defensive'].includes(stockRegime.marketWeather.state));
assert.ok(stockRegime.factorWeights.dti > 0 && stockRegime.factorWeights.cmf > 0);

// 12. New orthogonal crypto factors: OIDIV5 (4-quadrant OI-price), SMARTLS (whale vs retail Z), VOLC (compression).
const makeOiTest = (priceEnd, oiEnd) => {
  const s = Array.from({ length: 10 }, (_, i) => ({
    ts: BASE_TS + i * DAY_MS,
    close: i < 5 ? 100 : 100 + ((priceEnd - 100) * (i - 4)) / 5,
    atr14Pct: 0.03,
  }));
  const oi = parseTimeValueSeries(
    Array.from({ length: 10 }, (_, i) => [BASE_TS + i * DAY_MS, i < 5 ? 1000 : 1000 + ((oiEnd - 1000) * (i - 4)) / 5]),
  );
  return computeOiDivergenceAtTs(s, oi, DAY_MS, 5).get(s[9].ts);
};
assert.ok(makeOiTest(115, 1250) > 0, 'price up + OI up => real inflow (+)');
assert.ok(makeOiTest(115, 780) < 0, 'price up + OI down => short-covering exhaustion (-)');
assert.ok(makeOiTest(85, 780) > 0, 'price down + OI down => leverage washout (+)');
assert.ok(makeOiTest(85, 1250) < 0, 'price down + OI up => fresh short buildup (-)');

const lsTs = Array.from({ length: 25 }, (_, i) => BASE_TS + i * DAY_MS);
const topPosBull = parseTimeValueSeries(lsTs.map((ts, i) => [ts, i < 20 ? 1.1 + (i % 2) * 0.02 : 1.75]));
const allAcctBear = parseTimeValueSeries(lsTs.map((ts, i) => [ts, i < 20 ? 1.2 + (i % 2) * 0.02 : 0.85]));
const smartMap = computeSmartMoneyAtTs(lsTs, topPosBull, allAcctBear, DAY_MS, 20);
assert.ok(smartMap.get(lsTs[24]) > 1.5, 'whales accumulating vs retail fearful => strong positive SMARTLS');

const quietBars = Array.from({ length: 40 }, (_, i) => {
  const spread = i < 30 ? 8 : 2;
  return { ts: BASE_TS + i * DAY_MS, open: 100, high: 100 + spread, low: 100 - spread, close: 100, volume: 100, confirmed: true };
});
const quietSeries = computeFactorSeries(quietBars);
assert.ok(quietSeries[39].volc > 0.5, 'contracted 7D ATR vs 30D ATR => positive VOLC');

const noisyBars = Array.from({ length: 40 }, (_, i) => {
  const spread = i < 30 ? 2 : 9;
  return { ts: BASE_TS + i * DAY_MS, open: 100, high: 100 + spread, low: 100 - spread, close: 100, volume: 100, confirmed: true };
});
const noisySeries = computeFactorSeries(noisyBars);
assert.ok(noisySeries[39].volc < -0.5, 'expanded 7D ATR vs 30D ATR => negative VOLC');

// 13. Cross-sectional Spearman correlation matrix, PCA effective independent factors & redundancy clustering.
const synDates = Array.from({ length: 10 }, (_, d) => BASE_TS + d * DAY_MS);
// 8 coins: f1 = [1..8], f2 = identical rank, f3 = reversed rank, f4 = symmetric U-shape (exact 0 Spearman with linear [1..8]).
const uShape = [4, 3, 2, 1, 1, 2, 3, 4];
const synPrepared = Array.from({ length: 8 }, (_, c) => {
  const byTs = new Map();
  for (const ts of synDates) {
    byTs.set(ts, {
      ts,
      confirmed: true,
      f1: c + 1,
      f2: (c + 1) * 3 + 7,
      f3: -(c + 1),
      f4: uShape[c],
    });
  }
  return { symbol: `C${c}`, byTs };
});
const synMeta = [
  { key: 'f1', code: 'F1', name: 'Factor 1', category: '动量' },
  { key: 'f2', code: 'F2', name: 'Factor 2', category: '趋势' },
  { key: 'f3', code: 'F3', name: 'Factor 3', category: '反转' },
  { key: 'f4', code: 'F4', name: 'Factor 4', category: '正交' },
];
const synCorr = computeFactorCorrelation(synPrepared, synDates, synMeta, {
  lookback: 10,
  leaderboard: [
    { key: 'f1', tStat: 1.2, meanIC: 0.04 },
    { key: 'f2', tStat: 2.5, meanIC: 0.08 },
  ],
});
assert.ok(Math.abs(synCorr.matrix[0][1].corr - 1) < 1e-12);
assert.ok(Math.abs(synCorr.matrix[0][2].corr - (-1)) < 1e-12);
assert.ok(Math.abs(synCorr.matrix[0][3].corr) < 1e-12);
assert.equal(synCorr.matrix[0][1].days, 10);
assert.equal(synCorr.severeCount, 1);
assert.equal(synCorr.highPairs.length, 1);
assert.equal(synCorr.highPairs[0].severity, 'danger');
assert.equal(synCorr.negativePairs.length, 2);
assert.equal(synCorr.clusters.length, 1);
assert.equal(synCorr.clusters[0].bestKeep.key, 'f2');

// Two identical factors => effectiveN = 1, pc1Share = 1; two orthogonal factors => effectiveN = 2.
const dupOnly = computeFactorCorrelation(synPrepared, synDates, synMeta.slice(0, 2), { lookback: 10 });
assert.ok(Math.abs(dupOnly.effectiveN - 1) < 1e-9);
assert.ok(Math.abs(dupOnly.pc1Share - 1) < 1e-9);
const orthoOnly = computeFactorCorrelation(synPrepared, synDates, [synMeta[0], synMeta[3]], { lookback: 10 });
assert.ok(Math.abs(orthoOnly.effectiveN - 2) < 1e-9);
assert.ok(Math.abs(orthoOnly.pc1Share - 0.5) < 1e-9);

// Integrated into evaluateFactorUniverse for both crypto (10 factors) and stock (5 factors), ignoring forming bars.
assert.ok(cryptoEval.correlation && cryptoEval.correlation.factors.length === 10);
assert.equal(cryptoEval.correlation.matrix.length, 10);
assert.ok(cryptoEval.correlation.effectiveN >= 1 && cryptoEval.correlation.effectiveN <= 10);
assert.ok(cryptoEval.correlation.pc1Share > 0 && cryptoEval.correlation.pc1Share <= 1);
for (let i = 0; i < 10; i++) {
  for (let j = 0; j < 10; j++) {
    assert.equal(cryptoEval.correlation.matrix[i][j].corr, cryptoEval.correlation.matrix[j][i].corr);
  }
}
assert.ok(stockEval.correlation && stockEval.correlation.factors.length === 5);
assert.ok(stockEval.correlation.effectiveN >= 1 && stockEval.correlation.effectiveN <= 5);
assert.deepEqual(closedEval.correlation.matrix, openEval.correlation.matrix);

// 14. Empirical NW t-stat adaptive weighting ('adaptive' default): 40% cap, negative zeroing & weather fallback.
assert.equal(defaultEval.scoreMode, 'adaptive');
assert.deepEqual(closedEval.factorWeights, openEval.factorWeights);
const mockKeys = ['smartls', 'brk', 'oidiv', 'seq', 'cmf', 'dti'];
const adaptiveCase = resolveFactorWeights(mockKeys, 'adaptive', { state: 'balanced' }, [
  { key: 'smartls', periods: 180, meanIC: 0.1102, tStat: 2.39, recent30IC: 0.128 },
  { key: 'brk', periods: 180, meanIC: 0.0489, tStat: 0.92, recent30IC: -0.008 },
  { key: 'oidiv', periods: 180, meanIC: 0.0238, tStat: 0.60, recent30IC: 0.109 },
  { key: 'seq', periods: 180, meanIC: 0.015, tStat: 0.30, recent30IC: -0.08 },
  { key: 'cmf', periods: 180, meanIC: -0.02, tStat: -0.55, recent30IC: -0.04 },
  { key: 'dti', periods: 5, meanIC: 0.05, tStat: 1.5, recent30IC: 0.05 }, // insufficient periods
], { horizon: 5 });
assert.equal(adaptiveCase.adaptiveFallback, false);
assert.ok(Math.abs(adaptiveCase.normalizedWeights.smartls - 0.40) < 1e-12, 'dominant factor capped at 40%');
assert.equal(adaptiveCase.normalizedWeights.cmf, 0, 'negative t-stat zeroed out');
assert.equal(adaptiveCase.normalizedWeights.dti, 0, 'insufficient sample factor zeroed out');
assert.ok(adaptiveCase.normalizedWeights.brk > adaptiveCase.normalizedWeights.oidiv);
assert.ok(adaptiveCase.normalizedWeights.oidiv > adaptiveCase.normalizedWeights.seq);
const adaptiveWeightSum = Object.values(adaptiveCase.normalizedWeights).reduce((a, b) => a + b, 0);
assert.ok(Math.abs(adaptiveWeightSum - 1) < 1e-12);

// Two positive factors => max cap relaxes to 65% / 35%.
const twoPos = resolveFactorWeights(['smartls', 'brk', 'cmf'], 'adaptive', { state: 'balanced' }, [
  { key: 'smartls', periods: 120, meanIC: 0.12, tStat: 3.0, recent30IC: 0.10 },
  { key: 'brk', periods: 120, meanIC: 0.02, tStat: 0.4, recent30IC: 0.0 },
  { key: 'cmf', periods: 120, meanIC: -0.03, tStat: -1.0, recent30IC: -0.05 },
], { horizon: 5 });
assert.ok(Math.abs(twoPos.normalizedWeights.smartls - 0.65) < 1e-12);
assert.ok(Math.abs(twoPos.normalizedWeights.brk - 0.35) < 1e-12);
assert.equal(twoPos.normalizedWeights.cmf, 0);

// Zero positive factors => safe fallback to regime weather weights.
const allNeg = resolveFactorWeights(['brk', 'dti'], 'adaptive', { state: 'defensive' }, [
  { key: 'brk', periods: 120, meanIC: -0.02, tStat: -0.5, recent30IC: -0.03 },
  { key: 'dti', periods: 120, meanIC: -0.01, tStat: -0.2, recent30IC: -0.01 },
], { horizon: 5 });
assert.equal(allNeg.adaptiveFallback, true);
assert.ok(allNeg.normalizedWeights.dti > allNeg.normalizedWeights.brk);

console.log('Alpha factors (10-factor crypto / 5-factor stock split + OI/SMARTLS/VOLC + correlation diagnostics + adaptive NW-t weighting + regime weather + MAE + 4H/1H entry timing) tests passed.');
