// Shared reactive factor store connecting AlphaFactorPanel, Trade Entry Decision,
// and Live Portfolio Risk without duplicating network requests.

import { reactive } from 'vue';
import { evaluateFactorUniverse } from './evaluation.mjs';
import { loadMarketUniverse, readLatestCachedUniverse } from './okxMarket.mjs';
import { buildDemoUniverse } from './demoUniverse.mjs';
import {
  DEFAULT_FACTOR_EVAL_OPTS,
  classifyFactorAsset,
  lookupFactorInPools,
  normalizeFactorSymbol,
} from './factorLookup.mjs';

export * from './factorLookup.mjs';

const RETRY_COOLDOWN_MS = 2 * 60 * 1000;

export const factorState = reactive({
  crypto: null,
  stock: null,
  loading: {
    crypto: false,
    stock: false,
  },
  focusRequest: null,
});

const inFlight = { crypto: null, stock: null };
const lastFailedAt = { crypto: 0, stock: 0 };

export function isAlphaPreviewDemo() {
  if (typeof window === 'undefined') return false;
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
  try {
    if (localStorage.getItem('journal:cloudMode') === '1') return true;
  } catch { /* ignore */ }
  const userControls = document.querySelector('#cloud-user-controls');
  return Boolean(userControls && !userControls.classList.contains('hidden'));
}

export function setFactorPool(assetClass, {
  coins = [],
  leaderboard = [],
  latestTs = null,
  source = '',
  fetchedAt = '',
  horizon = DEFAULT_FACTOR_EVAL_OPTS.horizon,
  lookback = DEFAULT_FACTOR_EVAL_OPTS.lookback,
} = {}) {
  const cls = assetClass === 'stock' ? 'stock' : 'crypto';
  if (!Array.isArray(coins) || !coins.length) return;
  factorState[cls] = {
    assetClass: cls,
    coins,
    leaderboard: Array.isArray(leaderboard) ? leaderboard : [],
    latestTs,
    source,
    horizon,
    lookback,
    fetchedAt: fetchedAt || new Date().toISOString(),
  };
}

export function hydrateFactorPoolFromCache(assetClass) {
  const cls = assetClass === 'stock' ? 'stock' : 'crypto';
  const existing = factorState[cls];
  if (existing && existing.source !== 'demo' && existing.coins?.length) return existing;

  const cached = readLatestCachedUniverse(cls);
  if (!cached || !Array.isArray(cached.coins) || !cached.coins.length) return null;

  const evaluated = evaluateFactorUniverse(cached.coins, {
    ...DEFAULT_FACTOR_EVAL_OPTS,
    assetClass: cls,
  });
  if (!evaluated.coins.length) return null;

  setFactorPool(cls, {
    coins: evaluated.coins,
    leaderboard: evaluated.leaderboard,
    latestTs: evaluated.latestTs,
    horizon: evaluated.horizon,
    lookback: evaluated.lookback,
    source: (cached.sources || []).join(',') || 'cache',
    fetchedAt: cached.fetchedAt,
  });
  return factorState[cls];
}

async function ensurePool(assetClass) {
  const cls = assetClass === 'stock' ? 'stock' : 'crypto';
  const existing = factorState[cls];
  if (existing && existing.coins?.length) {
    if (existing.source !== 'demo' || isAlphaPreviewDemo()) return existing;
  }

  // 1. Try instant localStorage cache first (zero network)
  const hydrated = hydrateFactorPoolFromCache(cls);
  if (hydrated) return hydrated;

  // 2. Preview demo (?demo=1): hydrate demo universe so preview works seamlessly
  if (isAlphaPreviewDemo()) {
    const demo = buildDemoUniverse({
      assetClass: cls,
      exchangeMode: 'fused',
      instType: 'SWAP',
      limit: cls === 'stock' ? 20 : 15,
      bars: 300,
    });
    const evaluated = evaluateFactorUniverse(demo.coins, {
      ...DEFAULT_FACTOR_EVAL_OPTS,
      assetClass: cls,
    });
    setFactorPool(cls, {
      coins: evaluated.coins,
      leaderboard: evaluated.leaderboard,
      latestTs: evaluated.latestTs,
      horizon: evaluated.horizon,
      lookback: evaluated.lookback,
      source: 'demo',
      fetchedAt: demo.fetchedAt,
    });
    return factorState[cls];
  }

  // 3. Logged-in / localhost live fetch in background (deduplicated & silent on error)
  if (!isAlphaLiveAllowed()) return null;
  if (inFlight[cls]) return inFlight[cls];
  if (Date.now() - lastFailedAt[cls] < RETRY_COOLDOWN_MS) return null;

  factorState.loading[cls] = true;
  inFlight[cls] = loadMarketUniverse({
    assetClass: cls,
    exchangeMode: 'fused',
    instType: 'SWAP',
    limit: cls === 'stock' ? 20 : 15,
    bars: 300,
    excludeMeme: true,
    minMarketCapUsd: cls === 'crypto' ? 3000000000 : 0,
    refresh: false,
  }).then(result => {
    const evaluated = evaluateFactorUniverse(result.coins, {
      ...DEFAULT_FACTOR_EVAL_OPTS,
      assetClass: cls,
    });
    if (evaluated.coins.length) {
      setFactorPool(cls, {
        coins: evaluated.coins,
        leaderboard: evaluated.leaderboard,
        latestTs: evaluated.latestTs,
        horizon: evaluated.horizon,
        lookback: evaluated.lookback,
        source: (result.sources || []).join(',') || 'live',
        fetchedAt: result.fetchedAt,
      });
    }
    return factorState[cls];
  }).catch(() => {
    lastFailedAt[cls] = Date.now();
    return null;
  }).finally(() => {
    factorState.loading[cls] = false;
    inFlight[cls] = null;
  });

  return inFlight[cls];
}

export function ensureFactorPoolsForSymbols(rawSymbols = []) {
  const needed = new Set();
  for (const raw of rawSymbols) {
    const cls = classifyFactorAsset(raw);
    if (cls) needed.add(cls);
  }
  for (const cls of needed) {
    void ensurePool(cls);
  }
}

export function lookupLiveFactor(rawAsset, { allowDemo = isAlphaPreviewDemo() } = {}) {
  const symbol = normalizeFactorSymbol(rawAsset);
  if (!symbol) return null;
  const cls = classifyFactorAsset(symbol);
  if (cls && !factorState[cls]) {
    hydrateFactorPoolFromCache(cls);
  }
  return lookupFactorInPools(factorState, symbol, { allowDemo });
}

export function openInFactorPanel(symbol, assetClass = 'crypto') {
  if (typeof document === 'undefined') return;
  const normalized = normalizeFactorSymbol(symbol);
  factorState.focusRequest = {
    symbol: normalized || String(symbol || '').trim().toUpperCase(),
    assetClass: assetClass === 'stock' ? 'stock' : 'crypto',
    seq: Date.now(),
  };
  document.querySelector('[data-tab="factors-view"]')?.click();
}
