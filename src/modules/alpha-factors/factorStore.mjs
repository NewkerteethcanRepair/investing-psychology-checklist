// Deep Factor Workspace & Symbol Assessment module connecting AlphaFactorPanel,
// SymbolFactorStrip, Trade Entry Decision, and Live Portfolio Risk behind a single
// injectable market-source seam.

import { reactive } from 'vue';
import { FACTOR_META } from './factors.mjs';
import { SCORE_WEIGHT_MODES, evaluateFactorUniverse, normalizeScoreMode } from './evaluation.mjs';
import { defaultBrowserMarketAdapter } from './okxMarket.mjs';
import { buildDemoUniverse } from './demoUniverse.mjs';
import { buildDemoTiming, evaluateEntryTiming, summarizeTimingHint } from './entryTiming.mjs';
import {
  classifyAsset as classifyFactorAsset,
  normalizeSymbol as normalizeFactorSymbol,
} from './marketExchange.mjs';

let navBridge = {
  previewDemo: false,
  cloudSignedIn: false,
  setTab() {},
};

export function connectFactorNavigation(nav) {
  if (nav && typeof nav === 'object') navBridge = nav;
}

export { SCORE_WEIGHT_MODES, classifyFactorAsset, normalizeFactorSymbol, normalizeScoreMode };

export const SCORE_MODE_STORAGE_KEY = 'journal:alphaScoreMode:v3';

export const DEFAULT_FACTOR_EVAL_OPTS = Object.freeze({
  closedOnly: false,
  weightRecent: true,
  halfLifeBars: 5.0,
  horizon: 5,
  lookback: 180,
  sortBy: 'tstat',
  scoreMode: 'adaptive',
});

const RETRY_COOLDOWN_MS = 2 * 60 * 1000;
const TIMING_RETRY_COOLDOWN_MS = 60 * 1000;
const TIMING_FRESH_MS = 2 * 60 * 1000;

const QUICK_KEYS_CRYPTO_CORE = ['carry', 'smartls', 'resmom', 'oidiv', 'rm12'];
const QUICK_KEYS_CRYPTO_DEFENSIVE = ['carry', 'smartls', 'dti', 'oidiv', 'volc'];
const QUICK_KEYS_CRYPTO_ALL = ['carry', 'smartls', 'oidiv', 'rm12', 'seq'];
const QUICK_KEYS_STOCK_CORE = ['rm12', 'seq'];
const QUICK_KEYS_STOCK_ALL = ['rm12', 'seq', 'cmf', 'dti'];

export function readPreferredScoreMode(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return DEFAULT_FACTOR_EVAL_OPTS.scoreMode;
  try {
    return normalizeScoreMode(storage.getItem(SCORE_MODE_STORAGE_KEY));
  } catch {
    return DEFAULT_FACTOR_EVAL_OPTS.scoreMode;
  }
}

export function writePreferredScoreMode(mode, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const clean = normalizeScoreMode(mode);
  if (!storage) return clean;
  try {
    storage.setItem(SCORE_MODE_STORAGE_KEY, clean);
  } catch { /* ignore */ }
  return clean;
}

export function scoreModeMeta(mode) {
  return SCORE_WEIGHT_MODES[normalizeScoreMode(mode)];
}

export function factorMetaForClass(assetClass) {
  return assetClass === 'stock'
    ? FACTOR_META.filter(m => !m.extension && !m.disabled)
    : FACTOR_META.filter(m => !m.disabled);
}

export function scoreTagType(score) {
  if (!Number.isFinite(score)) return 'info';
  if (score >= 70) return 'success';
  if (score <= 30) return 'danger';
  return 'info';
}

export function rangeTagType(pos) {
  if (pos === 'above') return 'success';
  if (pos === 'below') return 'danger';
  return 'info';
}

export function rangeLabel(pos) {
  if (pos === 'above') return '高于前20日高点';
  if (pos === 'below') return '低于前20日低点';
  if (pos === 'inside') return '20日区间内';
  return '';
}

export function formatFactorCompact(value, format) {
  if (!Number.isFinite(value)) return '—';
  if (format === 'percent') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(1) + '%';
  }
  if (format === 'percent3') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(2) + '%';
  }
  return value.toFixed(3);
}

export function formatFactorDetailed(value, format) {
  if (!Number.isFinite(value)) return 'N/A';
  if (format === 'percent') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(2) + '%';
  }
  if (format === 'percent3') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(3) + '%';
  }
  return value.toFixed(4);
}

export function formatAssetPrice(value) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1000) return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  if (value >= 1) return value.toLocaleString('zh-CN', { maximumFractionDigits: 4 });
  return value.toPrecision(5);
}

export function atrStopPrice(coin, ratio = coin?.atr14Pct) {
  if (!coin || !Number.isFinite(coin.close) || !Number.isFinite(ratio) || ratio <= 0) return null;
  const stop = coin.close * (1 - ratio);
  return stop > 0 ? stop : null;
}

function formatPct(value, digits = 1) {
  if (!Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(digits)}%`;
}

function formatUtcDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function formatLocalDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

/**
 * Looks up a symbol across evaluated crypto & stock pools.
 * By default skips demo pools unless allowDemo is true so real trading forms
 * never silently display simulated numbers.
 */
export function lookupFactorInPools(pools, rawAsset, { allowDemo = false } = {}) {
  const symbol = normalizeFactorSymbol(rawAsset);
  if (!symbol || !pools) return null;

  const preferredClass = classifyFactorAsset(symbol);
  const order = preferredClass === 'stock' ? ['stock', 'crypto'] : ['crypto', 'stock'];

  for (const cls of order) {
    const pool = pools[cls];
    if (!pool || !Array.isArray(pool.coins) || !pool.coins.length) continue;
    const isDemo = pool.source === 'demo';
    if (isDemo && !allowDemo) continue;
    const coin = pool.coins.find(c => normalizeFactorSymbol(c.symbol) === symbol);
    if (!coin) continue;
    const factorStats = {};
    const mainIcs = [];
    const recent30Ics = [];
    for (const row of Array.isArray(pool.leaderboard) ? pool.leaderboard : []) {
      if (!row?.key) continue;
      factorStats[row.key] = {
        meanIC: Number.isFinite(row.meanIC) ? row.meanIC : null,
        recent30IC: Number.isFinite(row.recent30IC) ? row.recent30IC : null,
        recent30Status: row.recent30Status || 'insufficient',
        recent30Label: row.recent30Label || '',
        status: row.status || 'neutral',
        statusLabel: row.statusLabel || '',
        weight: Number.isFinite(row.weight) ? row.weight : null,
        observationOnly: Boolean(row.observationOnly),
      };
      if (Number.isFinite(row.meanIC)) mainIcs.push(row.meanIC);
      if (Number.isFinite(row.recent30IC)) recent30Ics.push(row.recent30IC);
    }
    const avg = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
    const meanICMain = avg(mainIcs);
    const meanIC30 = avg(recent30Ics);
    const poolRegime = meanIC30 === null
      ? null
      : {
        meanICMain,
        meanIC30,
        status: meanIC30 >= 0.05 ? 'tailwind' : meanIC30 <= -0.05 ? 'headwind' : 'neutral',
        label: meanIC30 >= 0.05 ? '近30日顺风' : meanIC30 <= -0.05 ? '近30日逆风' : '近30日中性',
      };

    return {
      symbol: coin.symbol,
      assetClass: cls,
      source: pool.source || '',
      isDemo,
      fetchedAt: pool.fetchedAt || '',
      latestTs: pool.latestTs || null,
      horizon: Number.isFinite(pool.horizon) ? pool.horizon : DEFAULT_FACTOR_EVAL_OPTS.horizon,
      lookback: Number.isFinite(pool.lookback) ? pool.lookback : DEFAULT_FACTOR_EVAL_OPTS.lookback,
      scoreMode: normalizeScoreMode(pool.scoreMode),
      marketWeather: pool.marketWeather || null,
      factorWeights: pool.factorWeights || null,
      poolSize: pool.coins.length,
      factorMeta: factorMetaForClass(cls),
      factorStats,
      poolRegime,
      coin,
    };
  }
  return null;
}

/**
 * Builds a compact serializable factor snapshot to store alongside a Decision Entry.
 * Always returns null for demo / simulated data.
 */
export function buildFactorSnapshot(match, capturedAt = new Date().toISOString(), timing = null, timingEval = null) {
  if (!match || !match.coin || match.isDemo || match.source === 'demo') return null;
  const { coin, assetClass, factorMeta = factorMetaForClass(assetClass) } = match;
  const values = {};
  const ranks = {};
  const percentiles = {};

  for (const meta of factorMeta) {
    const val = coin[meta.key];
    if (Number.isFinite(val)) values[meta.key] = Number(val.toFixed(6));
    const rank = coin.ranks?.[meta.key];
    if (Number.isFinite(rank)) ranks[meta.key] = rank;
    const pct = coin.percentiles?.[meta.key];
    if (Number.isFinite(pct)) percentiles[meta.key] = Number(pct.toFixed(1));
  }

  return {
    symbol: coin.symbol,
    assetClass,
    scoreMode: normalizeScoreMode(match.scoreMode),
    weatherState: match.marketWeather?.state || null,
    compositeScore: Number.isFinite(coin.compositeScore) ? Number(coin.compositeScore.toFixed(1)) : null,
    af1118Score: Number.isFinite(coin.af1118Score) ? Number(coin.af1118Score.toFixed(1)) : null,
    atr1dPct: Number.isFinite(coin.atr14Pct) ? Number(coin.atr14Pct.toFixed(5)) : null,
    rangePosition: coin.rangePosition || null,
    latestTs: match.latestTs || null,
    poolSize: match.poolSize || null,
    capturedAt,
    values,
    ranks,
    percentiles,
    ...(timing ? {
      timing: {
        instId: timing.instId,
        price: timing.price,
        trend4h: timing.trend4h,
        ema20_4h: timing.ema20_4h,
        atr4hPct: timing.atr4hPct,
        stretch4hAtr: timing.stretch4hAtr,
        trigger1hLong: timing.trigger1hLong,
        trigger1hShort: timing.trigger1hShort,
        btcTrend4h: timing.btcTrend4h,
        verdict: timingEval?.verdict || null,
        verdictLabel: timingEval?.verdictLabel || '',
      },
    } : {}),
  };
}

/**
 * Only capture live factor snapshot for real-time / recent entries, never when
 * backfilling an older historical trade (which would stamp today's factors onto a past date).
 */
export function shouldCaptureFactorSnapshot({ after = false, occurred = '', at = '', now = Date.now() } = {}) {
  if (!after) return true;
  if (!String(occurred || '').trim()) return true;
  const eventMs = Date.parse(occurred);
  const nowMs = typeof now === 'number' ? now : Date.parse(now || at || '') || Date.now();
  if (!Number.isFinite(eventMs)) return false;
  const ageMs = nowMs - eventMs;
  return ageMs >= -60 * 60 * 1000 && ageMs <= 36 * 60 * 60 * 1000;
}

export function factorDirectionHint(match, direction) {
  if (!match?.coin || !direction) return null;
  const score = match.coin.compositeScore;
  if (!Number.isFinite(score)) return null;
  if (direction === '做多' && score <= 30) {
    return {
      tone: 'warning',
      short: '与做多方向偏弱',
      text: `当前为做多，但日线因子综合分偏弱（${score.toFixed(1)}），确认是逆势/左侧计划吗？`,
    };
  }
  if (direction === '做空' && score >= 70) {
    return {
      tone: 'warning',
      short: '与做空方向偏强',
      text: `当前为做空，但日线因子综合分偏强（${score.toFixed(1)}），确认是逆势/摸顶计划吗？`,
    };
  }
  return null;
}

export function captureSymbolSnapshot(pools, timingBySymbol, rawSymbol, {
  direction = '',
  leverage = null,
  entryPrice = null,
  stopPrice = null,
  after = false,
  occurred = '',
  at = new Date().toISOString(),
  now = Date.now(),
  allowDemo = false,
} = {}) {
  if (!shouldCaptureFactorSnapshot({ after, occurred, at, now })) return null;
  const symbol = normalizeFactorSymbol(rawSymbol);
  if (!symbol) return null;
  const match = lookupFactorInPools(pools, symbol, { allowDemo });
  const timing = timingBySymbol?.[symbol] || null;
  const timingEval = timing
    ? evaluateEntryTiming(timing, {
      direction,
      leverage,
      entryPrice,
      stopPrice,
      atr1dPct: match?.coin?.atr14Pct ?? null,
      score1d: match?.coin?.compositeScore ?? null,
    })
    : null;
  return buildFactorSnapshot(match, at, timing, timingEval);
}

/**
 * Choose compact quick-pill factor keys for Symbol Assessment cards based on
 * asset class, active score mode, market weather, and realized factor weights.
 */
export function quickFactorKeysFor(assetClass, scoreMode, weatherState = '', factorStats = null) {
  if (scoreMode === 'adaptive' && factorStats && typeof factorStats === 'object') {
    const weighted = Object.entries(factorStats)
      .filter(([, s]) => Number.isFinite(s?.weight) && s.weight > 0)
      .sort((a, b) => b[1].weight - a[1].weight)
      .slice(0, 5)
      .map(([k]) => k);
    if (weighted.length) return weighted;
  }
  if (assetClass === 'stock') return scoreMode === 'core' ? QUICK_KEYS_STOCK_CORE : QUICK_KEYS_STOCK_ALL;
  if (scoreMode === 'regime' && weatherState === 'defensive') return QUICK_KEYS_CRYPTO_DEFENSIVE;
  if (scoreMode === 'regime' || scoreMode === 'core' || scoreMode === 'adaptive') return QUICK_KEYS_CRYPTO_CORE;
  return QUICK_KEYS_CRYPTO_ALL;
}

function buildAssessmentFromMatch(match, {
  mode = 'entry',
  direction = '',
  leverage = null,
  entryPrice = null,
  stopPrice = null,
  entrySnapshot = null,
  timingBySymbol = {},
  timingLoading = {},
} = {}) {
  const {
    coin,
    assetClass,
    factorMeta,
    factorStats = {},
    poolRegime = null,
    marketWeather = null,
    isDemo,
    latestTs,
    poolSize,
    horizon = 5,
    lookback = 180,
    scoreMode = 'adaptive',
  } = match;
  const quickKeys = quickFactorKeysFor(assetClass, scoreMode, marketWeather?.state, factorStats);
  const allFactors = factorMeta.map(m => {
    const okxVal = coin.byExchange?.okx && m.key !== 'resmom' && Number.isFinite(coin.byExchange.okx[m.key])
      ? coin.byExchange.okx[m.key]
      : null;
    const bnVal = coin.byExchange?.binance && m.key !== 'resmom' && Number.isFinite(coin.byExchange.binance[m.key])
      ? coin.byExchange.binance[m.key]
      : null;
    const stats = factorStats[m.key] || {};
    return {
      key: m.key,
      code: m.code,
      category: m.category,
      format: m.format,
      value: coin[m.key],
      rank: coin.ranks?.[m.key] || null,
      total: coin.totals?.[m.key] || poolSize || null,
      percentile: coin.percentiles?.[m.key],
      okxVal,
      bnVal,
      meanIC: Number.isFinite(stats.meanIC) ? stats.meanIC : null,
      recent30IC: Number.isFinite(stats.recent30IC) ? stats.recent30IC : null,
      recent30Status: stats.recent30Status || 'insufficient',
      recent30Label: stats.recent30Label || '',
      observationOnly: Boolean(stats.observationOnly),
    };
  });

  const quickFactors = quickKeys
    .map(k => allFactors.find(f => f.key === k))
    .filter(f => f && Number.isFinite(f.value));

  const score = Number.isFinite(coin.compositeScore) ? coin.compositeScore : null;
  const entryScore = Number.isFinite(entrySnapshot?.compositeScore) ? entrySnapshot.compositeScore : null;
  const delta = score !== null && entryScore !== null ? score - entryScore : null;

  const timing = mode === 'entry' ? (timingBySymbol?.[coin.symbol] || null) : null;
  const timingEval = timing
    ? evaluateEntryTiming(timing, {
      direction,
      leverage,
      entryPrice,
      stopPrice,
      atr1dPct: coin.atr14Pct ?? null,
      score1d: score,
    })
    : null;

  return {
    key: `${assetClass}:${coin.symbol}`,
    symbol: coin.symbol,
    assetClass,
    live: true,
    isDemo,
    score,
    af1118Score: Number.isFinite(coin.af1118Score) ? coin.af1118Score : null,
    atr1dPct: Number.isFinite(coin.atr14Pct) ? coin.atr14Pct : null,
    entryScore,
    delta,
    rangePosition: coin.rangePosition || null,
    rangeText: rangeLabel(coin.rangePosition),
    hint: factorDirectionHint(match, direction),
    timing,
    timingEval,
    timingLoading: Boolean(timingLoading?.[coin.symbol]),
    entryTimingLabel: entrySnapshot?.timing?.verdictLabel || '',
    poolRegime,
    marketWeather,
    quickFactors,
    allFactors,
    horizon,
    lookback,
    scoreMode,
    scoreModeLabel: scoreModeMeta(scoreMode).label,
    barDate: formatUtcDate(latestTs),
    capturedDate: '',
  };
}

function buildTimingOnlyAssessment(symbol, assetClass, {
  direction = '',
  leverage = null,
  entryPrice = null,
  stopPrice = null,
  timingBySymbol = {},
  timingLoading = {},
  isDemo = false,
} = {}) {
  const timing = timingBySymbol?.[symbol] || null;
  const loading = Boolean(timingLoading?.[symbol]);
  if (!timing && !loading) return null;
  const timingEval = timing
    ? evaluateEntryTiming(timing, { direction, leverage, entryPrice, stopPrice })
    : null;
  return {
    key: `timing:${symbol}`,
    symbol,
    assetClass: assetClass || 'crypto',
    live: false,
    isDemo,
    score: null,
    af1118Score: null,
    atr1dPct: null,
    entryScore: null,
    delta: null,
    rangePosition: null,
    rangeText: '未在1D池内 · 4H/1H择时',
    hint: null,
    timing,
    timingEval,
    timingLoading: loading,
    entryTimingLabel: '',
    poolRegime: null,
    marketWeather: null,
    quickFactors: [],
    allFactors: [],
    horizon: 5,
    lookback: 180,
    scoreMode: 'adaptive',
    scoreModeLabel: scoreModeMeta('adaptive').label,
    barDate: '',
    capturedDate: '',
  };
}

function buildSnapshotOnlyAssessment(snapshot) {
  if (!snapshot || !snapshot.symbol) return null;
  const assetClass = snapshot.assetClass === 'stock' ? 'stock' : 'crypto';
  const scoreMode = snapshot.scoreMode || 'equal';
  const factorMeta = factorMetaForClass(assetClass);
  const quickKeys = quickFactorKeysFor(assetClass, scoreMode);

  const allFactors = factorMeta.map(m => ({
    key: m.key,
    code: m.code,
    category: m.category,
    format: m.format,
    value: snapshot.values?.[m.key],
    rank: snapshot.ranks?.[m.key] || null,
    total: snapshot.poolSize || null,
    percentile: snapshot.percentiles?.[m.key],
    okxVal: null,
    bnVal: null,
    meanIC: null,
    recent30IC: null,
    recent30Status: 'insufficient',
    recent30Label: '',
    observationOnly: scoreMode === 'core' && ['cmf', 'dti'].includes(m.key),
  }));

  const quickFactors = quickKeys
    .map(k => allFactors.find(f => f.key === k))
    .filter(f => f && Number.isFinite(f.value));

  return {
    key: `snap:${assetClass}:${snapshot.symbol}`,
    symbol: snapshot.symbol,
    assetClass,
    live: false,
    isDemo: false,
    score: Number.isFinite(snapshot.compositeScore) ? snapshot.compositeScore : null,
    af1118Score: Number.isFinite(snapshot.af1118Score) ? snapshot.af1118Score : null,
    atr1dPct: Number.isFinite(snapshot.atr1dPct) ? snapshot.atr1dPct : null,
    entryScore: null,
    delta: null,
    rangePosition: snapshot.rangePosition || null,
    rangeText: rangeLabel(snapshot.rangePosition),
    hint: null,
    timing: null,
    timingEval: null,
    timingLoading: false,
    entryTimingLabel: snapshot.timing?.verdictLabel || '',
    poolRegime: null,
    marketWeather: null,
    quickFactors,
    allFactors,
    horizon: 5,
    lookback: 180,
    scoreMode,
    scoreModeLabel: scoreModeMeta(scoreMode).label,
    barDate: formatUtcDate(snapshot.latestTs),
    capturedDate: formatLocalDate(snapshot.capturedAt),
  };
}

/**
 * Project Symbol Assessment items for entry forms and live holding cards.
 */
export function projectSymbolAssessments({
  mode = 'entry',
  pools = null,
  timingBySymbol = {},
  timingLoading = {},
  symbols = [],
  asset = '',
  direction = '',
  leverage = null,
  entryPrice = null,
  stopPrice = null,
  entrySnapshot = null,
  allowDemo = false,
} = {}) {
  if (mode === 'holding') {
    const match = lookupFactorInPools(pools, asset, { allowDemo });
    if (match) {
      return [buildAssessmentFromMatch(match, {
        mode: 'holding',
        direction,
        entrySnapshot,
        timingBySymbol,
        timingLoading,
      })];
    }
    const snapItem = buildSnapshotOnlyAssessment(entrySnapshot);
    return snapItem ? [snapItem] : [];
  }

  const seen = new Set();
  const matched = [];
  for (const raw of Array.isArray(symbols) ? symbols : []) {
    const norm = normalizeFactorSymbol(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const match = lookupFactorInPools(pools, norm, { allowDemo });
    if (match) {
      matched.push(buildAssessmentFromMatch(match, {
        mode: 'entry',
        direction,
        leverage,
        entryPrice,
        stopPrice,
        timingBySymbol,
        timingLoading,
      }));
    } else {
      const timingOnly = buildTimingOnlyAssessment(norm, classifyFactorAsset(norm), {
        direction,
        leverage,
        entryPrice,
        stopPrice,
        timingBySymbol,
        timingLoading,
        isDemo: allowDemo,
      });
      if (timingOnly) matched.push(timingOnly);
    }
  }
  return matched;
}

/**
 * Sort and keyword-filter evaluated Factor Universe rows for long/short ranking views.
 */
export function sortAndFilterCoins(coins = [], { sortBy = 'composite', tradeSide = 'long', keyword = '' } = {}) {
  const isShort = tradeSide === 'short';
  const sorted = [...(Array.isArray(coins) ? coins : [])].sort((a, b) => {
    if (sortBy === 'mcap') {
      return (a.mcapRank ?? 9999) - (b.mcapRank ?? 9999);
    }
    const va = sortBy === 'composite' ? a.compositeScore : sortBy === 'af1118' ? a.af1118Score : a[sortBy];
    const vb = sortBy === 'composite' ? b.compositeScore : sortBy === 'af1118' ? b.af1118Score : b[sortBy];
    if (isShort) {
      const na = Number.isFinite(va) ? va : Infinity;
      const nb = Number.isFinite(vb) ? vb : Infinity;
      return na - nb;
    }
    const na = Number.isFinite(va) ? va : -Infinity;
    const nb = Number.isFinite(vb) ? vb : -Infinity;
    return nb - na;
  });

  const kw = String(keyword || '').trim().toUpperCase();
  if (!kw) return sorted;
  return sorted.filter(c => String(c.symbol || '').includes(kw) || String(c.instId || '').includes(kw));
}

/**
 * Build a ranking-table 4H/1H entry timing summary and full tooltip for a symbol row.
 */
export function buildTimingRowSummary(coin, timing, direction = '做多') {
  if (!coin?.symbol || !timing) return null;
  const hint = summarizeTimingHint(timing, {
    direction,
    atr1dPct: coin.atr14Pct ?? null,
    score1d: coin.compositeScore ?? null,
  });
  if (!hint) return null;
  const extra = [];
  if (hint.pullbackZone) extra.push(`回踩参考区：${hint.pullbackZone}`);
  if (hint.safeLev) extra.push(`防洗盘杠杆建议 ≤ ${hint.safeLev}×`);
  return {
    ...hint,
    fullTooltip: [hint.tooltip, ...extra].filter(Boolean).join('；'),
  };
}

/**
 * Build 1D & 4D ATR stop reference tooltip and severity tone for a symbol row.
 */
export function buildAtrSummary(coin) {
  if (!coin) return { tooltip: '', tone: '' };
  const parts = [];
  if (Number.isFinite(coin.atr14Pct)) {
    const stop1d = atrStopPrice(coin, coin.atr14Pct);
    parts.push(`1日 ATR(14) ${formatPct(coin.atr14Pct, 1)}${stop1d !== null ? `（1×ATR 参考损 ${formatAssetPrice(stop1d)}）` : ''}`);
  }
  if (Number.isFinite(coin.atr4dPct)) {
    const stop4d = atrStopPrice(coin, coin.atr4dPct);
    parts.push(`4日 ATR ${formatPct(coin.atr4dPct, 1)}${stop4d !== null ? `（4日波幅参考损 ${formatAssetPrice(stop4d)}）` : ''}`);
  }
  let tone = '';
  if (Number.isFinite(coin.atr14Pct)) {
    if (coin.atr14Pct >= 0.08) tone = 'val-neg';
    else if (coin.atr14Pct >= 0.05) tone = 'val-warn';
  }
  return { tooltip: parts.join('；'), tone };
}

export function isAlphaPreviewDemo() {
  if (typeof window === 'undefined') return false;
  if (navBridge.previewDemo) return true;
  try {
    return new URLSearchParams(window.location.search).get('demo') === '1';
  } catch {
    return false;
  }
}

export function isAlphaLiveAllowed() {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return true;
  if (isAlphaPreviewDemo()) return false;
  if (navBridge.cloudSignedIn) return true;
  try {
    if (localStorage.getItem('journal:cloudMode') === '1') return true;
  } catch { /* ignore */ }
  return false;
}

export function createFactorWorkspace({
  marketAdapter = defaultBrowserMarketAdapter,
  loadUniverse = marketAdapter.loadUniverse,
  loadTiming = marketAdapter.loadTiming,
  readCached = marketAdapter.readLatestCachedUniverse,
  isLiveAllowed = isAlphaLiveAllowed,
  isPreviewDemo = isAlphaPreviewDemo,
  readScoreMode = readPreferredScoreMode,
  onFocusPanel = () => navBridge.setTab('factors-view'),
  now = () => Date.now(),
} = {}) {
  const state = reactive({
    crypto: null,
    stock: null,
    timingBySymbol: {},
    timingLoading: {},
    loading: { crypto: false, stock: false },
    focusRequest: null,
    panel: {
      rawCoins: [],
      assetClass: 'crypto',
      loading: false,
      error: '',
      hasLoadedOnce: false,
      guestDemoOnly: !isLiveAllowed(),
      meta: {
        source: '',
        activeExchanges: [],
        mcapSource: '',
        warning: '',
        fetchedAt: '',
        fromLocalCache: false,
        incrementalCount: 0,
      },
    },
  });

  const inFlight = { crypto: null, stock: null };
  const lastFailedAt = { crypto: 0, stock: 0 };
  const timingInFlight = new Map();
  const timingFailedAt = new Map();

  function setPool(assetClass, {
    coins = [],
    leaderboard = [],
    latestTs = null,
    source = '',
    fetchedAt = '',
    horizon = DEFAULT_FACTOR_EVAL_OPTS.horizon,
    lookback = DEFAULT_FACTOR_EVAL_OPTS.lookback,
    scoreMode = readScoreMode(),
    marketWeather = null,
    factorWeights = null,
  } = {}) {
    const cls = assetClass === 'stock' ? 'stock' : 'crypto';
    if (!Array.isArray(coins) || !coins.length) return;
    state[cls] = {
      assetClass: cls,
      coins,
      leaderboard: Array.isArray(leaderboard) ? leaderboard : [],
      latestTs,
      source,
      horizon,
      lookback,
      scoreMode: normalizeScoreMode(scoreMode),
      marketWeather,
      factorWeights,
      fetchedAt: fetchedAt || new Date(now()).toISOString(),
    };
  }

  function applyEvaluatedPool(cls, evaluated, { source = '', fetchedAt = '' } = {}) {
    if (!evaluated?.coins?.length) return null;
    setPool(cls, {
      coins: evaluated.coins,
      leaderboard: evaluated.leaderboard,
      latestTs: evaluated.latestTs,
      horizon: evaluated.horizon,
      lookback: evaluated.lookback,
      scoreMode: evaluated.scoreMode,
      marketWeather: evaluated.marketWeather,
      factorWeights: evaluated.factorWeights,
      source,
      fetchedAt,
    });
    return state[cls];
  }

  function refreshLiveGate() {
    const previewDemo = Boolean(isPreviewDemo());
    const liveAllowed = Boolean(isLiveAllowed());
    state.panel.guestDemoOnly = !liveAllowed;
    return { liveAllowed, previewDemo, guestDemoOnly: state.panel.guestDemoOnly };
  }

  function evaluatePanel(assetClass = state.panel.assetClass, evalOpts = DEFAULT_FACTOR_EVAL_OPTS) {
    const cls = assetClass === 'stock' ? 'stock' : 'crypto';
    const report = evaluateFactorUniverse(state.panel.rawCoins, {
      ...DEFAULT_FACTOR_EVAL_OPTS,
      ...evalOpts,
      assetClass: cls,
    });
    if (report.coins.length) {
      applyEvaluatedPool(cls, report, {
        source: state.panel.meta.source,
        fetchedAt: state.panel.meta.fetchedAt,
      });
    }
    return report;
  }

  function loadPanelDemo(query = {}, evalOpts = DEFAULT_FACTOR_EVAL_OPTS) {
    const cls = query.assetClass === 'stock' ? 'stock' : 'crypto';
    state.panel.error = '';
    const result = buildDemoUniverse({
      assetClass: cls,
      exchangeMode: query.exchangeMode || 'okx',
      instType: query.instType || 'SWAP',
      limit: query.limit || (cls === 'stock' ? 20 : 15),
      bars: query.bars || 300,
    });
    state.panel.assetClass = cls;
    state.panel.rawCoins = result.coins;
    state.panel.meta.source = 'demo';
    state.panel.meta.activeExchanges = result.activeExchanges;
    state.panel.meta.mcapSource = result.mcapSource;
    state.panel.meta.warning = '';
    state.panel.meta.fetchedAt = result.fetchedAt;
    state.panel.meta.fromLocalCache = false;
    state.panel.meta.incrementalCount = 0;
    state.panel.hasLoadedOnce = true;
    return evaluatePanel(cls, evalOpts);
  }

  async function loadPanelUniverse(query = {}, evalOpts = DEFAULT_FACTOR_EVAL_OPTS, { forceRefresh = false } = {}) {
    if (state.panel.loading) return null;
    const { guestDemoOnly, previewDemo } = refreshLiveGate();
    if (previewDemo || guestDemoOnly) {
      return loadPanelDemo(query, evalOpts);
    }
    const cls = query.assetClass === 'stock' ? 'stock' : 'crypto';
    state.panel.loading = true;
    state.panel.error = '';
    try {
      const result = await loadUniverse({ ...query, assetClass: cls, refresh: forceRefresh });
      state.panel.assetClass = cls;
      state.panel.rawCoins = result.coins;
      state.panel.meta.source = (result.sources || []).join(',');
      state.panel.meta.activeExchanges = result.activeExchanges || [];
      state.panel.meta.mcapSource = result.mcapSource || '';
      state.panel.meta.warning = result.warning || '';
      state.panel.meta.fetchedAt = result.fetchedAt || new Date(now()).toISOString();
      state.panel.meta.fromLocalCache = Boolean(result.fromLocalCache);
      state.panel.meta.incrementalCount = Number(result.incrementalCount) || 0;
      state.panel.hasLoadedOnce = true;
      return evaluatePanel(cls, evalOpts);
    } catch (err) {
      state.panel.error = err?.message || 'OKX 日线数据拉取失败。';
      return null;
    } finally {
      state.panel.loading = false;
    }
  }

  function hydratePoolFromCache(assetClass) {
    const cls = assetClass === 'stock' ? 'stock' : 'crypto';
    const existing = state[cls];
    if (existing && existing.source !== 'demo' && existing.coins?.length) return existing;

    const cached = readCached(cls, 'okx');
    if (!cached || !Array.isArray(cached.coins) || !cached.coins.length) return null;

    const evaluated = evaluateFactorUniverse(cached.coins, {
      ...DEFAULT_FACTOR_EVAL_OPTS,
      scoreMode: readScoreMode(),
      assetClass: cls,
    });
    return applyEvaluatedPool(cls, evaluated, {
      source: (cached.sources || []).join(',') || 'cache',
      fetchedAt: cached.fetchedAt,
    });
  }

  async function ensurePool(assetClass) {
    const cls = assetClass === 'stock' ? 'stock' : 'crypto';
    const existing = state[cls];
    if (existing && existing.coins?.length) {
      if (existing.source !== 'demo' || isPreviewDemo()) return existing;
    }

    const hydrated = hydratePoolFromCache(cls);
    if (hydrated) return hydrated;

    if (isPreviewDemo()) {
      const demo = buildDemoUniverse({
        assetClass: cls,
        exchangeMode: 'okx',
        instType: 'SWAP',
        limit: cls === 'stock' ? 20 : 15,
        bars: 300,
      });
      const evaluated = evaluateFactorUniverse(demo.coins, {
        ...DEFAULT_FACTOR_EVAL_OPTS,
        scoreMode: readScoreMode(),
        assetClass: cls,
      });
      return applyEvaluatedPool(cls, evaluated, {
        source: 'demo',
        fetchedAt: demo.fetchedAt,
      });
    }

    if (!isLiveAllowed()) return null;
    if (inFlight[cls]) return inFlight[cls];
    if (now() - lastFailedAt[cls] < RETRY_COOLDOWN_MS) return null;

    state.loading[cls] = true;
    inFlight[cls] = loadUniverse({
      assetClass: cls,
      exchangeMode: 'okx',
      instType: 'SWAP',
      limit: cls === 'stock' ? 20 : 15,
      bars: 300,
      excludeMeme: true,
      minMarketCapUsd: cls === 'crypto' ? 3000000000 : 0,
      refresh: false,
    }).then(result => {
      const evaluated = evaluateFactorUniverse(result.coins, {
        ...DEFAULT_FACTOR_EVAL_OPTS,
        scoreMode: readScoreMode(),
        assetClass: cls,
      });
      return applyEvaluatedPool(cls, evaluated, {
        source: (result.sources || []).join(',') || 'live',
        fetchedAt: result.fetchedAt,
      });
    }).catch(() => {
      lastFailedAt[cls] = now();
      return null;
    }).finally(() => {
      state.loading[cls] = false;
      inFlight[cls] = null;
    });

    return inFlight[cls];
  }

  function ensurePoolsForSymbols(rawSymbols = []) {
    const needed = new Set();
    for (const raw of rawSymbols) {
      const cls = classifyFactorAsset(raw);
      if (cls) needed.add(cls);
    }
    for (const cls of needed) void ensurePool(cls);
  }

  async function ensureEntryTiming(rawSymbol, { instType = 'SWAP', refresh = false, allowDemo = isPreviewDemo() } = {}) {
    const symbol = normalizeFactorSymbol(rawSymbol);
    if (!symbol) return null;
    const existing = state.timingBySymbol[symbol];
    if (!refresh && existing && now() - Date.parse(existing.fetchedAt || '') < TIMING_FRESH_MS) {
      return existing;
    }

    if (!isLiveAllowed()) {
      if (!allowDemo) return null;
      const match = lookupFactorInPools(state, symbol, { allowDemo: true });
      const demoTiming = buildDemoTiming(symbol, match?.coin?.close || match?.coin?.last || 100);
      if (demoTiming) state.timingBySymbol[symbol] = demoTiming;
      return demoTiming;
    }

    if (!refresh && timingInFlight.has(symbol)) return timingInFlight.get(symbol);
    if (!refresh && now() - (timingFailedAt.get(symbol) || 0) < TIMING_RETRY_COOLDOWN_MS) return existing || null;

    state.timingLoading[symbol] = true;
    const task = loadTiming(symbol, { instType, refresh })
      .then(timing => {
        if (timing) state.timingBySymbol[symbol] = timing;
        else timingFailedAt.set(symbol, now());
        return timing;
      })
      .catch(() => {
        timingFailedAt.set(symbol, now());
        return existing || null;
      })
      .finally(() => {
        state.timingLoading[symbol] = false;
        timingInFlight.delete(symbol);
      });

    timingInFlight.set(symbol, task);
    return task;
  }

  async function ensureEntryTimingsBatch(rawSymbols = [], {
    instType = 'SWAP',
    refresh = false,
    allowDemo = isPreviewDemo(),
    concurrency = 3,
    delayMs = 150,
    onProgress = null,
  } = {}) {
    const unique = [...new Set(rawSymbols.map(normalizeFactorSymbol).filter(Boolean))];
    if (!unique.length) return {};
    const size = Math.max(1, Math.min(4, Math.round(concurrency) || 3));
    const results = {};
    let done = 0;

    for (let i = 0; i < unique.length; i += size) {
      const chunk = unique.slice(i, i + size);
      const settled = await Promise.allSettled(
        chunk.map(sym => ensureEntryTiming(sym, { instType, refresh, allowDemo })),
      );
      chunk.forEach((sym, idx) => {
        if (settled[idx]?.status === 'fulfilled' && settled[idx].value) {
          results[sym] = settled[idx].value;
        }
        done++;
      });
      if (typeof onProgress === 'function') onProgress({ done, total: unique.length });
      if (i + size < unique.length && delayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
    return results;
  }

  function lookupLiveTiming(rawAsset) {
    const symbol = normalizeFactorSymbol(rawAsset);
    return symbol ? (state.timingBySymbol[symbol] || null) : null;
  }

  function lookupLiveFactor(rawAsset, { allowDemo = isPreviewDemo() } = {}) {
    const symbol = normalizeFactorSymbol(rawAsset);
    if (!symbol) return null;
    const cls = classifyFactorAsset(symbol);
    if (cls && !state[cls]) hydratePoolFromCache(cls);
    return lookupFactorInPools(state, symbol, { allowDemo });
  }

  function assessSymbols(opts = {}) {
    return projectSymbolAssessments({
      ...opts,
      pools: state,
      timingBySymbol: state.timingBySymbol,
      timingLoading: state.timingLoading,
      allowDemo: opts.allowDemo ?? isPreviewDemo(),
    });
  }

  function captureDecisionSnapshot(rawSymbol, opts = {}) {
    const symbol = normalizeFactorSymbol(rawSymbol);
    if (!symbol) return null;
    const cls = classifyFactorAsset(symbol);
    if (cls && !state[cls]) hydratePoolFromCache(cls);
    return captureSymbolSnapshot(state, state.timingBySymbol, symbol, {
      ...opts,
      allowDemo: false,
      now: opts.now ?? now(),
    });
  }

  function openInPanel(symbol, assetClass = 'crypto') {
    const normalized = normalizeFactorSymbol(symbol);
    state.focusRequest = {
      symbol: normalized || String(symbol || '').trim().toUpperCase(),
      assetClass: assetClass === 'stock' ? 'stock' : 'crypto',
      seq: now(),
    };
    onFocusPanel(state.focusRequest);
  }

  return {
    state,
    setPool,
    refreshLiveGate,
    evaluatePanel,
    loadPanelDemo,
    loadPanelUniverse,
    hydratePoolFromCache,
    ensurePool,
    ensurePoolsForSymbols,
    ensureEntryTiming,
    ensureEntryTimingsBatch,
    lookupLiveTiming,
    lookupLiveFactor,
    assessSymbols,
    captureDecisionSnapshot,
    openInPanel,
  };
}

export const defaultFactorWorkspace = createFactorWorkspace();
export const factorState = defaultFactorWorkspace.state;
export const setFactorPool = defaultFactorWorkspace.setPool;
export const hydrateFactorPoolFromCache = defaultFactorWorkspace.hydratePoolFromCache;
export const ensureFactorPoolsForSymbols = defaultFactorWorkspace.ensurePoolsForSymbols;
export const ensureEntryTiming = defaultFactorWorkspace.ensureEntryTiming;
export const ensureEntryTimingsBatch = defaultFactorWorkspace.ensureEntryTimingsBatch;
export const lookupLiveTiming = defaultFactorWorkspace.lookupLiveTiming;
export const lookupLiveFactor = defaultFactorWorkspace.lookupLiveFactor;
export const captureDecisionFactorSnapshot = defaultFactorWorkspace.captureDecisionSnapshot;
export const openInFactorPanel = defaultFactorWorkspace.openInPanel;
