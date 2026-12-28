import assert from 'node:assert/strict';
import {
  DISABLED_FACTOR_KEYS,
  FACTOR_META,
  attachResidualMomentum,
  computeFactorSeries,
  computeFundingCarryAtTs,
  computeOiDivergenceAtTs,
  computeSmartMoneyAtTs,
  computeTakerImbalanceAtTs,
  parseBinanceCandles,
  parseFundingHistory,
  parseOkxCandles,
  parseTakerVolumeSeries,
  parseTimeValueSeries,
} from '../src/modules/alpha-factors/factors.mjs';
import {
  REGIME_RAW_WEIGHTS,
  evaluateFactorUniverse,
  neweyWestTTest,
  resolveFactorWeights,
  sortLeaderboard,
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

// 0. All 11 factors remain defined in metadata; BRK20 & TAKERIMB45 are temporarily disabled (not computed).
assert.deepEqual(FACTOR_META.map(m => m.key), ['brk', 'rm12', 'seq', 'cmf', 'dti', 'resmom', 'oidiv', 'smartls', 'volc', 'takerimb', 'carry']);
assert.deepEqual(DISABLED_FACTOR_KEYS, ['brk', 'takerimb']);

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

// 7-day contrarian funding carry (funding_carry__w7, direction +1): 21 x 8h settlements of -0.0002 => +0.0042.
const okxFunding7d = Array.from({ length: 30 }, (_, k) => ({
  ts: BASE_TS + (k + 1) * 8 * 3600000,
  rate: -0.0002,
}));
const binFunding7d = Array.from({ length: 30 }, (_, k) => ({
  ts: BASE_TS + (k + 1) * 8 * 3600000,
  rate: 0.0001,
}));
const carry7dOkx = computeFundingCarryAtTs(steadyBars.slice(0, 10).map(b => b.ts), parseFundingHistory(okxFunding7d), DAY_MS, 7 * DAY_MS, 15);
assert.equal(carry7dOkx.get(steadyBars[2].ts), null); // < 15 settlements
assert.ok(Math.abs(carry7dOkx.get(steadyBars[6].ts) - 0.0042) < 1e-12); // 21 * -(-0.0002)

const fusedCheck = evaluateFactorUniverse([
  {
    symbol: 'SOL',
    instId: 'SOL-USDT-SWAP',
    exchanges: { okx: okxOnly, binance: binOnly },
    fundingByExchange: { okx: okxFunding7d, binance: binFunding7d },
  },
], { weightRecent: false, horizon: 1, lookback: 10 });
const solRow = fusedCheck.coins[0];
assert.equal(solRow.dualExchange, true);
assert.ok(Math.abs(solRow.cmf - (-0.25)) < 1e-12);
// Fused 7D carry averages OKX (+0.0042) and Binance (-0.0021) => +0.00105 on day 7 (or latest day with funding).
assert.ok(Number.isFinite(solRow.latestFundingRate));
assert.ok(Math.abs(solRow.latestFundingRate - (-0.00005)) < 1e-12);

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
assert.equal(cryptoEval.leaderboard.length, 9);
assert.ok(!cryptoEval.leaderboard.some(f => f.key === 'brk' || f.key === 'takerimb'));
assert.ok(cryptoEval.coins.every(c => c.brk === null && c.takerimb === null));
assert.ok(cryptoEval.leaderboard.every(f => Number.isFinite(f.meanIC) && Number.isFinite(f.stdIC) && f.stdIC > 0 && Number.isFinite(f.icir) && Math.abs(f.icir - f.meanIC / f.stdIC) < 1e-12 && Number.isFinite(f.tStat) && Number.isFinite(f.pValue)));

const customRows = [
  { key: 'a', meanIC: 0.05, stdIC: 0.1, icir: 0.5, tStat: 1.2, avgLsReturn: 0.01, avgTop5Return: 0.03 },
  { key: 'b', meanIC: 0.08, stdIC: 0.4, icir: 0.2, tStat: 2.1, avgLsReturn: 0.04, avgTop5Return: 0.01 },
  { key: 'c', meanIC: 0.06, stdIC: 0.2, icir: 0.3, tStat: 1.8, avgLsReturn: 0.02, avgTop5Return: 0.05 },
];
assert.deepEqual(sortLeaderboard(customRows, 'tstat').map(r => [r.key, r.rank]), [['b', 1], ['c', 2], ['a', 3]]);
assert.deepEqual(sortLeaderboard(customRows, 'ic').map(r => r.key), ['b', 'c', 'a']);
assert.deepEqual(sortLeaderboard(customRows, 'icir').map(r => r.key), ['a', 'c', 'b']);
assert.deepEqual(sortLeaderboard(customRows, 'ls').map(r => r.key), ['b', 'c', 'a']);
assert.deepEqual(sortLeaderboard(customRows, 'top5').map(r => r.key), ['c', 'a', 'b']);
assert.deepEqual(customRows.map(r => r.key), ['a', 'b', 'c']);

const stockDemo = buildDemoUniverse({ assetClass: 'stock', exchangeMode: 'fused', instType: 'SWAP', limit: 15, bars: 300 });
assert.equal(stockDemo.coins[0].symbol, 'NVDA');
assert.ok(!stockDemo.coins.some(c => ['BTC', 'ETH', 'SOL'].includes(c.symbol)));
const stockEval = evaluateFactorUniverse(stockDemo.coins, { assetClass: 'stock', weightRecent: true, horizon: 7, lookback: 120, sortBy: 'tstat' });
assert.equal(stockEval.coinCount, 15);
assert.equal(stockEval.leaderboard.length, 4);
assert.deepEqual(stockEval.leaderboard.map(f => f.key).sort(), ['cmf', 'dti', 'rm12', 'seq']);
assert.ok(stockEval.coins.every(c => c.brk === null && c.resmom === null && c.oidiv === null && c.smartls === null && c.volc === null && c.takerimb === null && c.carry === null));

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
  buildAtrSummary,
  buildFactorSnapshot,
  buildTimingRowSummary,
  captureSymbolSnapshot,
  classifyFactorAsset,
  createFactorWorkspace,
  factorDirectionHint,
  lookupFactorInPools,
  normalizeFactorSymbol,
  quickFactorKeysFor,
  shouldCaptureFactorSnapshot,
  sortAndFilterCoins,
} from '../src/modules/alpha-factors/factorStore.mjs';
import { createBrowserMarketAdapter, mergeTupleSeries } from '../src/modules/alpha-factors/okxMarket.mjs';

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
assert.equal(btcMatch.factorMeta.length, 9);

const nvdaMatch = lookupFactorInPools(livePools, 'nvda');
assert.ok(nvdaMatch);
assert.equal(nvdaMatch.symbol, 'NVDA');
assert.equal(nvdaMatch.assetClass, 'stock');
assert.equal(nvdaMatch.factorMeta.length, 4);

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
assert.ok(Number.isFinite(liveSnap.values.rm12));
assert.equal(liveSnap.values.brk, undefined);
assert.equal(liveSnap.values.takerimb, undefined);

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
assert.ok(Number.isFinite(btcRegime.factorStats.rm12.recent30IC));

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
assert.ok(Math.abs(stockCore.factorWeights.rm12 - 1 / 2) < 1e-12);
assert.equal(stockCore.leaderboard.find(r => r.key === 'cmf').observationOnly, true);
assert.equal(stockCore.leaderboard.find(r => r.key === 'dti').observationOnly, true);
assert.equal(stockCore.leaderboard.find(r => r.key === 'rm12').observationOnly, false);
for (const c of stockCore.coins) {
  const expectedCore = (c.percentiles.rm12 + c.percentiles.seq) / 2;
  assert.ok(Math.abs(c.compositeScore - expectedCore) < 1e-9);
  assert.ok(Math.abs(c.af1118Score - expectedCore) < 1e-9);
}

const stockDamped = evaluateFactorUniverse(stockDemo.coins, { assetClass: 'stock', scoreMode: 'damped', horizon: 5, lookback: 60 });
assert.equal(stockDamped.scoreMode, 'damped');
assert.ok(Math.abs(stockDamped.factorWeights.cmf - 0.25 / 2.5) < 1e-12);
assert.ok(Math.abs(stockDamped.factorWeights.dti - 0.25 / 2.5) < 1e-12);
assert.ok(Math.abs(stockDamped.factorWeights.rm12 - 1 / 2.5) < 1e-12);

const stockEqual = evaluateFactorUniverse(stockDemo.coins, { assetClass: 'stock', scoreMode: 'equal', horizon: 5, lookback: 60 });
assert.equal(stockEqual.scoreMode, 'equal');
assert.ok(Math.abs(stockEqual.factorWeights.cmf - 0.25) < 1e-12);
for (const c of stockEqual.coins) {
  assert.ok(Math.abs(c.compositeScore - c.equalScore) < 1e-9);
}

const cryptoCore = evaluateFactorUniverse(cryptoDemo.coins, { assetClass: 'crypto', scoreMode: 'core', horizon: 5, lookback: 60 });
assert.equal(cryptoCore.factorWeights.cmf, 0);
assert.equal(cryptoCore.factorWeights.dti, 0);
assert.equal(cryptoCore.factorWeights.brk, undefined);
assert.equal(cryptoCore.factorWeights.takerimb, undefined);
assert.ok(Math.abs(cryptoCore.factorWeights.rm12 - 1 / 7) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.resmom - 1 / 7) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.oidiv - 1 / 7) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.smartls - 1 / 7) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.volc - 1 / 7) < 1e-12);
assert.ok(Math.abs(cryptoCore.factorWeights.carry - 1 / 7) < 1e-12);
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

const activeCryptoKeys = FACTOR_META.filter(m => !m.disabled).map(m => m.key);
const bullEval = evaluateFactorUniverse(makeTrendCoins(0.006, 0.025), { assetClass: 'crypto', scoreMode: 'regime', horizon: 5, lookback: 30 });
assert.equal(bullEval.scoreMode, 'regime');
assert.equal(bullEval.marketWeather.state, 'trend');
assert.ok(bullEval.factorWeights.rm12 > bullEval.factorWeights.dti);
assert.ok(bullEval.factorWeights.dti > 0);
const trendSum = activeCryptoKeys.reduce((a, k) => a + REGIME_RAW_WEIGHTS.trend[k], 0);
assert.ok(Math.abs(bullEval.factorWeights.rm12 - REGIME_RAW_WEIGHTS.trend.rm12 / trendSum) < 1e-12);

const bearEval = evaluateFactorUniverse(makeTrendCoins(-0.006, 0.03), { assetClass: 'crypto', scoreMode: 'regime', horizon: 5, lookback: 30 });
assert.equal(bearEval.marketWeather.state, 'defensive');
assert.ok(bearEval.factorWeights.dti > bearEval.factorWeights.rm12);
assert.ok(bearEval.factorWeights.smartls > bearEval.factorWeights.rm12);
const defSum = activeCryptoKeys.reduce((a, k) => a + REGIME_RAW_WEIGHTS.defensive[k], 0);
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

// 12b. TAKERIMB45: exact MA_45(2 * TakerBuyQuoteVolume / QuoteVolume - 1) on Binance klines & OKX rubik [ts, sellVol, buyVol].
const bnTakerKlines = Array.from({ length: 50 }, (_, i) => [
  BASE_TS + i * DAY_MS, '100', '102', '99', '101', '1000',
  BASE_TS + (i + 1) * DAY_MS - 1,
  '100000', // quoteAssetVolume
  500,
  '600',
  i < 45 ? '60000' : '40000', // takerBuyQuoteAssetVolume (60% -> +0.20, then 40% -> -0.20)
  '0',
]);
const parsedBnTaker = parseBinanceCandles(bnTakerKlines, BASE_TS + 60 * DAY_MS);
const bnTakerSeries = computeFactorSeries(parsedBnTaker);
const bnTakerMap = computeTakerImbalanceAtTs(bnTakerSeries, [], DAY_MS, 45);
assert.equal(bnTakerMap.get(bnTakerSeries[43].ts), null, 'fewer than 45 bars => null');
assert.ok(Math.abs(bnTakerMap.get(bnTakerSeries[44].ts) - 0.2) < 1e-12, '45 bars at 60% buy => +0.20');
// Bar 45 has 44 bars at +0.20 and 1 bar at -0.20 => (44*0.2 - 0.2)/45 = 8.6/45.
assert.ok(Math.abs(bnTakerMap.get(bnTakerSeries[45].ts) - (8.6 / 45)) < 1e-12);

// OKX taker-volume-contract rows are [ts, sellVol, buyVol] and parseTakerVolumeSeries is idempotent.
const okxTakerRows = Array.from({ length: 50 }, (_, i) => [String(BASE_TS + i * DAY_MS), '350', '650']);
const parsedOkxTaker = parseTakerVolumeSeries(okxTakerRows);
assert.equal(parsedOkxTaker.length, 50);
assert.ok(Math.abs(parsedOkxTaker[0].value - 0.3) < 1e-12, 'sell=350, buy=650 => 2*650/1000 - 1 = +0.30');
const reparsedOkxTaker = parseTakerVolumeSeries(parsedOkxTaker);
assert.equal(reparsedOkxTaker.length, 50);
assert.ok(Math.abs(reparsedOkxTaker[0].value - 0.3) < 1e-12, 'idempotent re-parse after cache hydration');
const okxTakerSeries = computeFactorSeries(steadyBars.slice(0, 50));
const okxTakerMap = computeTakerImbalanceAtTs(okxTakerSeries, reparsedOkxTaker, DAY_MS, 45);
assert.equal(okxTakerMap.get(okxTakerSeries[43].ts), null);
assert.ok(Math.abs(okxTakerMap.get(okxTakerSeries[44].ts) - 0.3) < 1e-12);

// 13. Empirical NW t-stat adaptive weighting ('adaptive' default): 40% cap, negative zeroing & weather fallback.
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

// 14. Short-side 4H/1H anti-chase timing & closed-trade factor snapshot attribution.
const shortOverheatedHint = summarizeTimingHint(
  { ...hotTiming, stretch4hAtr: -2.4, trigger1hShort: 'extended', ema20_4h: 112 },
  { direction: '做空', score1d: 18 },
);
assert.equal(shortOverheatedHint.badge, '过热别追');
assert.equal(shortOverheatedHint.tagType, 'danger');

import { buildFactorAttribution } from '../src/composables/factorAttribution.mjs';

const attrReport = buildFactorAttribution([
  {
    id: 'a1',
    date: '2026-12-20',
    direction: '做多',
    status: 'closed',
    psychology: {
      decisionCheck: {
        action: 'entry',
        plan: { riskAtStop: '100 USD' },
        factorSnapshot: { compositeScore: 82, weatherState: 'trend', timing: { verdict: 'ready' } },
      },
      processReview: { archivedAt: '2026-12-21T00:00:00Z', outcome: 'followed', actualPnl: 250 },
    },
  },
  {
    id: 'a2',
    date: '2026-12-21',
    direction: '做空',
    status: 'closed',
    psychology: {
      decisionCheck: {
        action: 'entry',
        plan: { riskAtStop: '100 USD' },
        factorSnapshot: { compositeScore: 18, weatherState: 'defensive', timing: { verdict: 'avoid' } },
      },
      processReview: { archivedAt: '2026-12-22T00:00:00Z', outcome: 'followed', actualPnl: -120 },
    },
  },
  {
    id: 'a3',
    date: '2026-12-22',
    direction: '做多',
    status: 'closed',
    psychology: {
      decisionCheck: {
        action: 'entry',
        plan: { riskAtStop: '100 USD' },
        factorSnapshot: { compositeScore: 22, weatherState: 'defensive', timing: { verdict: 'avoid' } },
      },
      processReview: { archivedAt: '2026-12-23T00:00:00Z', outcome: 'deviated', actualPnl: -80 },
    },
  },
  {
    id: 'a4',
    date: '2026-12-22',
    direction: '做多',
    status: 'closed',
    psychology: {
      decisionCheck: { action: 'entry', plan: { riskAtStop: '100 USD' } },
      processReview: { archivedAt: '2026-12-23T00:00:00Z', outcome: 'followed', actualPnl: 50 },
    },
  },
]);
assert.equal(attrReport.settledCount, 4);
assert.equal(attrReport.withSnapshotCount, 3);
assert.equal(attrReport.byTiming.find(r => r.key === 'ready').net, 250);
assert.equal(attrReport.byTiming.find(r => r.key === 'avoid').net, -200);
assert.equal(attrReport.byAlignment.find(r => r.key === 'aligned').count, 2); // a1 long >=65 & a2 short <=35
assert.equal(attrReport.byAlignment.find(r => r.key === 'counter').net, -80);
assert.equal(attrReport.byWeather.find(r => r.key === 'trend').net, 250);
assert.equal(attrReport.byWeather.find(r => r.key === 'defensive').net, -200);
assert.match(attrReport.headline, /过热别追/);

// 15. Deep Factor Workspace lifecycle, Symbol Assessment projection & injectable Browser Market Adapter.
function makeMemoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(idx) { return [...map.keys()][idx] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
  };
}

let clockMs = Date.parse('2026-12-27T10:00:00.000Z');
let universeCalls = 0;
let timingCalls = 0;
let liveFlag = false;
let previewFlag = false;
const focusEvents = [];

const stubAdapter = {
  readLatestCachedUniverse: () => null,
  loadUniverse: async query => {
    universeCalls++;
    const demo = buildDemoUniverse({
      assetClass: query.assetClass || 'crypto',
      exchangeMode: 'okx',
      instType: 'SWAP',
      limit: 8,
      bars: 150,
    });
    return {
      ...demo,
      sources: ['okx-worker'],
      activeExchanges: ['okx'],
      mcapSource: 'coingecko',
      warning: '',
      fetchedAt: new Date(clockMs).toISOString(),
    };
  },
  loadTiming: async symbol => {
    timingCalls++;
    return { ...readyTiming, symbol, instId: `${symbol}-USDT-SWAP`, fetchedAt: new Date(clockMs).toISOString() };
  },
};

const workspace = createFactorWorkspace({
  marketAdapter: stubAdapter,
  isLiveAllowed: () => liveFlag,
  isPreviewDemo: () => previewFlag,
  readScoreMode: () => 'adaptive',
  onFocusPanel: req => focusEvents.push(req),
  now: () => clockMs,
});

// Guest mode falls back to demo cleanly without calling live adapter.
await workspace.loadPanelUniverse({ assetClass: 'crypto', limit: 8 }, { scoreMode: 'adaptive' });
assert.equal(universeCalls, 0);
assert.equal(workspace.state.panel.guestDemoOnly, true);
assert.equal(workspace.state.panel.meta.source, 'demo');
assert.equal(workspace.state.crypto.source, 'demo');
assert.equal(workspace.assessSymbols({ mode: 'entry', symbols: ['BTC'], allowDemo: false }).length, 0);
assert.equal(workspace.assessSymbols({ mode: 'entry', symbols: ['BTC'], allowDemo: true }).length, 1);

// Authenticated mode loads live universe, populates pool, evaluates, and caches 4H/1H timing.
liveFlag = true;
const liveRep = await workspace.loadPanelUniverse({ assetClass: 'crypto', limit: 8 }, { scoreMode: 'regime' });
assert.equal(universeCalls, 1);
assert.ok(liveRep && liveRep.coins.length === 8);
assert.equal(workspace.state.panel.meta.source, 'okx-worker');
assert.equal(workspace.state.crypto.scoreMode, 'regime');

await workspace.ensureEntryTiming('btc-usdt-swap');
await workspace.ensureEntryTiming('BTC'); // served from 2-min freshness cache
assert.equal(timingCalls, 1);
clockMs += 3 * 60 * 1000;
await workspace.ensureEntryTiming('BTC'); // expired => refetches
assert.equal(timingCalls, 2);

// Symbol Assessment projection covers entry (live + timing), holding (live + delta), timing-only, and snapshot-only.
const entryAssess = workspace.assessSymbols({
  mode: 'entry',
  symbols: ['btc', 'BTC-USDT-SWAP', 'UNKNOWN'],
  direction: '做多',
  leverage: 1,
});
assert.equal(entryAssess.length, 1);
assert.equal(entryAssess[0].symbol, 'BTC');
assert.equal(entryAssess[0].live, true);
assert.equal(entryAssess[0].timingEval.verdict, 'ready');
assert.ok(entryAssess[0].quickFactors.length > 0);

const holdAssess = workspace.assessSymbols({
  mode: 'holding',
  asset: 'BTC-USDT-SWAP',
  direction: '做多',
  entrySnapshot: { symbol: 'BTC', assetClass: 'crypto', compositeScore: 40 },
});
assert.equal(holdAssess.length, 1);
assert.ok(Number.isFinite(holdAssess[0].delta));
assert.equal(holdAssess[0].entryScore, 40);

const snapOnlyAssess = workspace.assessSymbols({
  mode: 'holding',
  asset: 'SNDK',
  entrySnapshot: {
    symbol: 'SNDK',
    assetClass: 'stock',
    scoreMode: 'core',
    compositeScore: 66.5,
    values: { brk: 0.05, rm12: 0.2, seq: 0.4, cmf: 0.1, dti: 0.2 },
    ranks: { brk: 2 },
    percentiles: { brk: 90 },
    poolSize: 15,
    capturedAt: '2026-12-27T09:00:00.000Z',
  },
});
assert.equal(snapOnlyAssess.length, 1);
assert.equal(snapOnlyAssess[0].live, false);
assert.equal(snapOnlyAssess[0].score, 66.5);
assert.equal(snapOnlyAssess[0].allFactors.find(f => f.key === 'cmf').observationOnly, true);

// Sorting/filtering, timing row summary, ATR summary & panel focus request.
const longSorted = sortAndFilterCoins(liveRep.coins, { sortBy: 'composite', tradeSide: 'long' });
const shortSorted = sortAndFilterCoins(liveRep.coins, { sortBy: 'composite', tradeSide: 'short' });
assert.ok(longSorted[0].compositeScore >= longSorted[longSorted.length - 1].compositeScore);
assert.ok(shortSorted[0].compositeScore <= shortSorted[shortSorted.length - 1].compositeScore);
assert.equal(sortAndFilterCoins(liveRep.coins, { keyword: 'btc' }).length, 1);

const rowSummary = buildTimingRowSummary(longSorted[0], readyTiming, '做多');
assert.equal(rowSummary.badge, '可关注');
assert.match(rowSummary.fullTooltip, /回踩参考区/);
const atrSummary = buildAtrSummary({ close: 100, atr14Pct: 0.085, atr4dPct: 0.16 });
assert.equal(atrSummary.tone, 'val-neg');
assert.match(atrSummary.tooltip, /1日 ATR\(14\) 8\.5%/);
assert.deepEqual(quickFactorKeysFor('stock', 'core'), ['rm12', 'seq']);

workspace.openInPanel('sol-usdt-swap', 'crypto');
assert.equal(focusEvents.length, 1);
assert.equal(focusEvents[0].symbol, 'SOL');

// Injectable Browser Market Adapter: Worker -> direct fallback + topUp + localStorage cache round-trip.
const memStore = makeMemoryStorage();
let workerHits = 0;
let directHits = 0;
const sampleCandleRows = makeTrendCoins(0.004, 0.02)[0].exchanges.binance.slice(0, 30).map(b => [
  String(b.ts), String(b.open), String(b.high), String(b.low), String(b.close), String(b.volume), '1',
]);
const browserAdapter = createBrowserMarketAdapter({
  getStorage: () => memStore,
  now: () => clockMs,
  sleep: () => Promise.resolve(),
  fetchImpl: async url => {
    const s = String(url);
    if (s.includes('/api/factors/okx/derivatives')) {
      return { ok: true, status: 200, json: async () => ({ derivatives: {} }) };
    }
    if (s.includes('/api/factors/okx/funding')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          funding: {
            'BTC-USDT-SWAP': okxFunding7d.map(r => [String(r.ts), String(r.rate)]),
          },
        }),
      };
    }
    if (s.includes('/api/factors/okx/timing')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          symbol: 'BTC',
          instId: 'BTC-USDT-SWAP',
          candles4h: makeBars(pullback4h, 4 * HOUR_MS, 0.025).map(b => [String(b.ts), String(b.open), String(b.high), String(b.low), String(b.close), '100', '1']),
          candles1h: makeBars(reclaimed1h, HOUR_MS, 0.012).map(b => [String(b.ts), String(b.open), String(b.high), String(b.low), String(b.close), '100', '1']),
          btcCandles4h: [],
          fetchedAt: new Date(clockMs).toISOString(),
        }),
      };
    }
    if (s.includes('/api/factors/okx?')) {
      workerHits++;
      return { ok: false, status: 503, json: async () => ({ error: 'worker offline' }) };
    }
    return { ok: false, status: 500, json: async () => ({}) };
  },
  exchange: {
    fetchOkxUniverse: async params => {
      directHits++;
      if (params.customSymbols.includes('ETH') && directHits === 1) {
        return {
          coins: [{ symbol: 'BTC', instId: 'BTC-USDT-SWAP', last: 100, change24h: 0.02, volCcy24h: 1e9, candles: sampleCandleRows }],
          missingSymbols: ['ETH'],
          requestedCount: 2,
          partial: true,
        };
      }
      return {
        coins: [{ symbol: 'ETH', instId: 'ETH-USDT-SWAP', last: 200, change24h: 0.01, volCcy24h: 5e8, candles: sampleCandleRows }],
        missingSymbols: [],
        requestedCount: 1,
        partial: false,
      };
    },
    fetchOkxDerivatives: async () => ({}),
    fetchOkxFunding: async () => ({}),
    fetchEntryTiming: async () => { throw new Error('should not hit direct timing'); },
  },
});

const loaded = await browserAdapter.loadUniverse({
  assetClass: 'crypto',
  exchangeMode: 'okx',
  instType: 'SWAP',
  limit: 5,
  symbols: 'BTC,ETH',
});
assert.equal(workerHits, 2); // initial + topUpMissingSymbols
assert.equal(directHits, 2);
assert.deepEqual(loaded.coins.map(c => c.symbol).sort(), ['BTC', 'ETH']);
assert.equal(loaded.coins.find(c => c.symbol === 'BTC').fundingByExchange.okx.length, 30);
assert.equal(loaded.fromLocalCache, false);

// Second call hits in-memory localStorage cache with zero new network requests.
const fromCache = await browserAdapter.loadUniverse({
  assetClass: 'crypto',
  exchangeMode: 'okx',
  instType: 'SWAP',
  limit: 5,
  symbols: 'BTC,ETH',
});
assert.equal(fromCache.fromLocalCache, true);
assert.equal(workerHits, 2);
assert.equal(browserAdapter.readLatestCachedUniverse('crypto', 'okx').coins.length, 2);

const timingLoaded = await browserAdapter.loadTiming('BTC');
assert.ok(timingLoaded && timingLoaded.trigger1hLong === 'reclaimed');

// 16. Per-symbol persistent history cache & incremental delta refreshes (candles, derivatives, funding).
const mergedSeries = mergeTupleSeries(
  [['1000', '10', '0'], ['2000', '20', '0']],
  [['2000', '25', '1'], ['3000', '30', '0']],
  3,
);
assert.deepEqual(mergedSeries, [['1000', '10', '0'], ['2000', '25', '1'], ['3000', '30', '0']]);
assert.deepEqual(
  mergeTupleSeries(mergedSeries, [['4000', '40', '1']], 3),
  [['2000', '25', '1'], ['3000', '30', '0'], ['4000', '40', '1']],
);

const incStore = makeMemoryStorage();
incStore.setItem('alpha-factors:bluechip:v15:legacy-key', '{"stale":true}');
let incNow = Date.UTC(2026, 11, 20, 12, 0, 0);
const incRequests = [];

const makeDayRows = (count, endTs, includeForming = false, closeOffset = 0) => {
  const rows = [];
  for (let i = count - 1; i >= 0; i--) {
    const ts = endTs - i * DAY_MS;
    const confirmed = includeForming && i === 0 ? '0' : '1';
    const px = 100 + (count - i) + closeOffset;
    rows.push([String(ts), String(px - 1), String(px + 2), String(px - 2), String(px), '1000', confirmed]);
  }
  return rows;
};
const makeDerivRows = (count, endTs) => Array.from({ length: count }, (_, idx) => {
  const ts = endTs - (count - 1 - idx) * DAY_MS;
  return [String(ts), String(1000 + idx)];
});
const makeTakerRows = (count, endTs) => Array.from({ length: count }, (_, idx) => {
  const ts = endTs - (count - 1 - idx) * DAY_MS;
  return [String(ts), '400', '600'];
});
const makeFundingRows = (count, endTs) => Array.from({ length: count }, (_, idx) => {
  const ts = endTs - (count - 1 - idx) * 8 * HOUR_MS;
  return [String(ts), '0.0001'];
});

const incAdapter = createBrowserMarketAdapter({
  getStorage: () => incStore,
  now: () => incNow,
  sleep: () => Promise.resolve(),
  fetchImpl: async url => {
    const parsedUrl = new URL(String(url), 'https://example.test');
    const path = parsedUrl.pathname;
    const sp = parsedUrl.searchParams;
    incRequests.push({ path, params: Object.fromEntries(sp.entries()) });

    if (path === '/api/factors/okx') {
      const syms = (sp.get('symbols') || '').split(',').filter(Boolean);
      const bars = Number(sp.get('bars') || 30);
      const todayMidnight = Date.UTC(
        new Date(incNow).getUTCFullYear(),
        new Date(incNow).getUTCMonth(),
        new Date(incNow).getUTCDate(),
      );
      return {
        ok: true,
        status: 200,
        json: async () => ({
          source: 'okx-worker',
          requestedCount: syms.length,
          missingSymbols: [],
          coins: syms.map(sym => ({
            symbol: sym,
            instId: `${sym}-USDT-SWAP`,
            last: 150,
            change24h: 0.01,
            volCcy24h: 1e9,
            candles: makeDayRows(bars, todayMidnight, true, sym === 'BTC' ? 0 : 10),
          })),
        }),
      };
    }

    if (path === '/api/factors/okx/derivatives') {
      const ids = (sp.get('instIds') || '').split(',').filter(Boolean);
      const pages = Number(sp.get('pages') || 2);
      const limit = Number(sp.get('limit') || 100);
      const n = pages === 1 ? limit : 140;
      const derivatives = {};
      for (const id of ids) {
        derivatives[id] = {
          oi: makeDerivRows(n, incNow),
          topPos: makeDerivRows(n, incNow),
          allAcct: makeDerivRows(n, incNow),
          takerVol: makeTakerRows(n, incNow),
        };
      }
      return { ok: true, status: 200, json: async () => ({ derivatives }) };
    }

    if (path === '/api/factors/okx/funding') {
      const ids = (sp.get('instIds') || '').split(',').filter(Boolean);
      const pages = Number(sp.get('pages') || 3);
      const limit = Number(sp.get('limit') || 100);
      const n = pages === 1 ? limit : 140;
      const funding = {};
      for (const id of ids) funding[id] = makeFundingRows(n, incNow);
      return { ok: true, status: 200, json: async () => ({ funding }) };
    }

    return { ok: false, status: 404, json: async () => ({}) };
  },
});

// Cold load: fetches full 30 bars + full derivatives/funding, purges legacy v15 cache.
const coldLoad = await incAdapter.loadUniverse({
  assetClass: 'crypto',
  exchangeMode: 'okx',
  instType: 'SWAP',
  limit: 5,
  bars: 30,
  symbols: 'BTC,ETH',
});
assert.equal(coldLoad.incrementalCount, 0);
assert.equal(coldLoad.coins.find(c => c.symbol === 'BTC').exchanges.okx.length, 30);
assert.equal(incStore.getItem('alpha-factors:bluechip:v15:legacy-key'), null, 'legacy cache key purged');
assert.ok(incRequests.some(r => r.path === '/api/factors/okx' && r.params.bars === '30'));
assert.ok(incRequests.some(r => r.path === '/api/factors/okx/derivatives' && r.params.pages === '2' && r.params.limit === '100'));
assert.ok(incRequests.some(r => r.path === '/api/factors/okx/funding' && r.params.pages === '3' && r.params.limit === '100'));

// Next day refresh with a newly added symbol (SOL): BTC & ETH go incremental (bars=5, pages=1), SOL fetches full.
incNow += DAY_MS;
incRequests.length = 0;
const warmLoad = await incAdapter.loadUniverse({
  assetClass: 'crypto',
  exchangeMode: 'okx',
  instType: 'SWAP',
  limit: 5,
  bars: 30,
  symbols: 'BTC,ETH,SOL',
  refresh: true,
});
assert.equal(warmLoad.incrementalCount, 2);
assert.equal(warmLoad.coins.length, 3);
const warmBtc = warmLoad.coins.find(c => c.symbol === 'BTC').exchanges.okx;
assert.equal(warmBtc.length, 31, 'merged 30 prior bars + 1 new day');
assert.equal(warmBtc[warmBtc.length - 2].confirmed, true, 'prior forming bar overwritten as confirmed');
assert.equal(warmBtc[warmBtc.length - 1].confirmed, false, 'today forming bar stays live');
assert.equal(warmLoad.coins.find(c => c.symbol === 'SOL').exchanges.okx.length, 30, 'new symbol fetched full 30 bars');
assert.ok(incRequests.some(r => r.path === '/api/factors/okx' && r.params.symbols === 'BTC,ETH' && r.params.bars === '6'));
assert.ok(incRequests.some(r => r.path === '/api/factors/okx' && r.params.symbols === 'SOL' && r.params.bars === '30'));
assert.ok(incRequests.some(r => r.path === '/api/factors/okx/derivatives' && r.params.instIds === 'BTC-USDT-SWAP,ETH-USDT-SWAP' && r.params.pages === '1' && r.params.limit === '15'));
assert.ok(incRequests.some(r => r.path === '/api/factors/okx/derivatives' && r.params.instIds === 'SOL-USDT-SWAP' && r.params.pages === '2' && r.params.limit === '100'));
assert.ok(incRequests.some(r => r.path === '/api/factors/okx/funding' && r.params.instIds === 'BTC-USDT-SWAP,ETH-USDT-SWAP' && r.params.pages === '1' && r.params.limit === '30'));
assert.ok(incRequests.some(r => r.path === '/api/factors/okx/funding' && r.params.instIds === 'SOL-USDT-SWAP' && r.params.pages === '3' && r.params.limit === '100'));

// Slim universe snapshot re-hydrates full history cleanly from per-symbol history store.
const rehydrated = incAdapter.readLatestCachedUniverse('crypto', 'okx');
assert.equal(rehydrated.coins.length, 3);
assert.equal(rehydrated.coins.find(c => c.symbol === 'BTC').exchanges.okx.length, 31);
assert.ok(rehydrated.coins.find(c => c.symbol === 'BTC').derivativesByExchange.okx.oi.length >= 140);
assert.ok(rehydrated.coins.find(c => c.symbol === 'BTC').fundingByExchange.okx.length >= 140);

console.log('Alpha factors (11-factor crypto / 5-factor stock split + OI/SMARTLS/VOLC/TAKERIMB45/CARRY7D + adaptive NW-t weighting + short timing + factor attribution + workspace & incremental browser adapter) tests passed.');
