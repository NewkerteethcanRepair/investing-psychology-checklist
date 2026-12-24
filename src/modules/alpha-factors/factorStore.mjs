// Deep Factor Workspace module connecting AlphaFactorPanel, Trade Entry Decision,
// and Live Portfolio Risk behind injectable adapters (marketLoader, timingLoader, modeReader).

import { reactive } from 'vue';
import { evaluateFactorUniverse } from './evaluation.mjs';
import { loadMarketUniverse, loadSymbolEntryTiming, readLatestCachedUniverse } from './okxMarket.mjs';
import { buildDemoUniverse } from './demoUniverse.mjs';
import { buildDemoTiming } from './entryTiming.mjs';
import { journalNav } from '../../composables/journalNavigation';
import {
  DEFAULT_FACTOR_EVAL_OPTS,
  captureSymbolSnapshot,
  classifyFactorAsset,
  lookupFactorInPools,
  normalizeFactorSymbol,
  normalizeScoreMode,
  readPreferredScoreMode,
} from './factorLookup.mjs';

export * from './factorLookup.mjs';

const RETRY_COOLDOWN_MS = 2 * 60 * 1000;
const TIMING_RETRY_COOLDOWN_MS = 60 * 1000;
const TIMING_FRESH_MS = 2 * 60 * 1000;

export function isAlphaPreviewDemo() {
  if (typeof window === 'undefined') return false;
  if (journalNav.previewDemo) return true;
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
  if (journalNav.cloudSignedIn) return true;
  try {
    if (localStorage.getItem('journal:cloudMode') === '1') return true;
  } catch { /* ignore */ }
  return false;
}

export function createFactorWorkspace({
  loadUniverse = loadMarketUniverse,
  loadTiming = loadSymbolEntryTiming,
  readCached = readLatestCachedUniverse,
  isLiveAllowed = isAlphaLiveAllowed,
  isPreviewDemo = isAlphaPreviewDemo,
  onFocusPanel = () => journalNav.setTab('factors-view'),
  now = () => Date.now(),
} = {}) {
  const state = reactive({
    crypto: null,
    stock: null,
    timingBySymbol: {},
    timingLoading: {},
    loading: { crypto: false, stock: false },
    focusRequest: null,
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
    scoreMode = readPreferredScoreMode(),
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

  function hydratePoolFromCache(assetClass) {
    const cls = assetClass === 'stock' ? 'stock' : 'crypto';
    const existing = state[cls];
    if (existing && existing.source !== 'demo' && existing.coins?.length) return existing;

    const cached = readCached(cls, 'binance');
    if (!cached || !Array.isArray(cached.coins) || !cached.coins.length) return null;

    const evaluated = evaluateFactorUniverse(cached.coins, {
      ...DEFAULT_FACTOR_EVAL_OPTS,
      scoreMode: readPreferredScoreMode(),
      assetClass: cls,
    });
    if (!evaluated.coins.length) return null;

    setPool(cls, {
      coins: evaluated.coins,
      leaderboard: evaluated.leaderboard,
      latestTs: evaluated.latestTs,
      horizon: evaluated.horizon,
      lookback: evaluated.lookback,
      scoreMode: evaluated.scoreMode,
      marketWeather: evaluated.marketWeather,
      factorWeights: evaluated.factorWeights,
      source: (cached.sources || []).join(',') || 'cache',
      fetchedAt: cached.fetchedAt,
    });
    return state[cls];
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
        exchangeMode: 'binance',
        instType: 'SWAP',
        limit: cls === 'stock' ? 20 : 15,
        bars: 300,
      });
      const evaluated = evaluateFactorUniverse(demo.coins, {
        ...DEFAULT_FACTOR_EVAL_OPTS,
        scoreMode: readPreferredScoreMode(),
        assetClass: cls,
      });
      setPool(cls, {
        coins: evaluated.coins,
        leaderboard: evaluated.leaderboard,
        latestTs: evaluated.latestTs,
        horizon: evaluated.horizon,
        lookback: evaluated.lookback,
        scoreMode: evaluated.scoreMode,
        marketWeather: evaluated.marketWeather,
        factorWeights: evaluated.factorWeights,
        source: 'demo',
        fetchedAt: demo.fetchedAt,
      });
      return state[cls];
    }

    if (!isLiveAllowed()) return null;
    if (inFlight[cls]) return inFlight[cls];
    if (now() - lastFailedAt[cls] < RETRY_COOLDOWN_MS) return null;

    state.loading[cls] = true;
    inFlight[cls] = loadUniverse({
      assetClass: cls,
      exchangeMode: 'binance',
      instType: 'SWAP',
      limit: cls === 'stock' ? 20 : 15,
      bars: 300,
      excludeMeme: true,
      minMarketCapUsd: cls === 'crypto' ? 3000000000 : 0,
      refresh: false,
    }).then(result => {
      const evaluated = evaluateFactorUniverse(result.coins, {
        ...DEFAULT_FACTOR_EVAL_OPTS,
        scoreMode: readPreferredScoreMode(),
        assetClass: cls,
      });
      if (evaluated.coins.length) {
        setPool(cls, {
          coins: evaluated.coins,
          leaderboard: evaluated.leaderboard,
          latestTs: evaluated.latestTs,
          horizon: evaluated.horizon,
          lookback: evaluated.lookback,
          scoreMode: evaluated.scoreMode,
          marketWeather: evaluated.marketWeather,
          factorWeights: evaluated.factorWeights,
          source: (result.sources || []).join(',') || 'live',
          fetchedAt: result.fetchedAt,
        });
      }
      return state[cls];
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
    hydratePoolFromCache,
    ensurePool,
    ensurePoolsForSymbols,
    ensureEntryTiming,
    ensureEntryTimingsBatch,
    lookupLiveTiming,
    lookupLiveFactor,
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
