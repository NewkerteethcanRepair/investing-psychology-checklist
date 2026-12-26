// Browser-side market adapter: Worker-first with direct-exchange fallback via shared
// `marketExchange.mjs`, localStorage caching, CoinGecko market-cap ranking, and dual-exchange fusion.

import { parseBinanceCandles, parseFundingHistory, parseOkxCandles, parseTimeValueSeries } from './factors.mjs';
import { computeEntryTiming } from './entryTiming.mjs';
import {
  COMMODITY_SET,
  FALLBACK_CRYPTO_MCAP_ORDER,
  MEME_BASES,
  STABLE_BASES,
  STOCK_EQUITY_ORDER,
  STOCK_EQUITY_SET,
  createMarketExchange,
  matchesAssetClass,
  normalizeSymbol,
  parseCustomSymbols,
} from './marketExchange.mjs';

export { MEME_BASES, STOCK_EQUITY_ORDER };

const CACHE_PREFIX = 'alpha-factors:bluechip:v10:';
const CACHE_TTL_MS = 10 * 60 * 1000;
const MCAP_CACHE_KEY = 'alpha-factors:mcap-rank:v4';
const MCAP_CACHE_TTL_MS = 60 * 60 * 1000;
const TIMING_CACHE_TTL_MS = 2 * 60 * 1000;

const directExchange = createMarketExchange();
const timingMemCache = new Map();

function cacheKey({ assetClass, exchangeMode, instType, limit, bars, symbols, excludeMeme, minMarketCapUsd }) {
  return `${CACHE_PREFIX}${assetClass}:${exchangeMode}:${instType}:1D:${limit}:${bars}:${excludeMeme ? 'nomeme' : 'all'}:${minMarketCapUsd || 0}:${(symbols || '').trim().toUpperCase()}`;
}

function readCached(params) {
  try {
    const raw = localStorage.getItem(cacheKey(params));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.fetchedAt || !Array.isArray(parsed.coins)) return null;
    if (Date.now() - Date.parse(parsed.fetchedAt) > CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function readLatestCachedUniverse(assetClass = 'crypto', exchangeMode = 'okx') {
  const cls = assetClass === 'stock' ? 'stock' : 'crypto';
  const mode = ['fused', 'okx', 'binance'].includes(exchangeMode) ? exchangeMode : 'okx';
  const prefix = `${CACHE_PREFIX}${cls}:${mode}:`;
  try {
    if (typeof localStorage === 'undefined') return null;
    let best = null;
    let bestTs = -Infinity;
    const now = Date.now();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      const ts = Date.parse(parsed?.fetchedAt || '');
      if (!Number.isFinite(ts) || now - ts > CACHE_TTL_MS || !Array.isArray(parsed?.coins) || !parsed.coins.length) {
        continue;
      }
      if (ts > bestTs) {
        bestTs = ts;
        best = parsed;
      }
    }
    return best ? hydrateCachedPayload({ ...best, fromLocalCache: true }) : null;
  } catch {
    return null;
  }
}

function writeCached(params, payload) {
  try {
    localStorage.setItem(cacheKey(params), JSON.stringify(payload));
  } catch { /* ignore */ }
}

async function loadCryptoMarketCapUniverse({ limit = 15, excludeMeme = true, minMarketCapUsd = 3e9, refresh = false } = {}) {
  const filterEntries = entries => entries
    .filter(e => matchesAssetClass(e.symbol, 'crypto', excludeMeme))
    .filter(e => !minMarketCapUsd || !Number.isFinite(e.mcapUsd) || e.mcapUsd >= minMarketCapUsd);

  if (!refresh) {
    try {
      const raw = localStorage.getItem(MCAP_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.ts && Date.now() - parsed.ts < MCAP_CACHE_TTL_MS && Array.isArray(parsed.entries) && parsed.entries.length) {
          const picked = filterEntries(parsed.entries).slice(0, limit);
          if (picked.length >= Math.min(limit, 10)) {
            return {
              symbols: picked.map(e => e.symbol),
              mcapMap: new Map(picked.map(e => [e.symbol, e.mcapUsd])),
              mcapSource: parsed.source || 'coingecko-cache',
            };
          }
        }
      }
    } catch { /* ignore */ }
  }

  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
    let res;
    try {
      res = await fetch(
        'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=150&page=1&sparkline=false',
        controller ? { signal: controller.signal } : undefined,
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows) && rows.length) {
        const entries = [];
        const seen = new Set();
        for (const row of rows) {
          const sym = String(row.symbol || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (!sym || STABLE_BASES.has(sym) || STOCK_EQUITY_SET.has(sym) || COMMODITY_SET.has(sym) || seen.has(sym)) continue;
          seen.add(sym);
          const mcapUsd = Number(row.market_cap);
          entries.push({ symbol: sym, mcapUsd: Number.isFinite(mcapUsd) ? mcapUsd : null });
        }
        if (entries.length >= 15) {
          try {
            localStorage.setItem(MCAP_CACHE_KEY, JSON.stringify({ ts: Date.now(), source: 'coingecko', entries }));
          } catch { /* ignore */ }
          const picked = filterEntries(entries).slice(0, limit);
          if (picked.length >= 5) {
            return {
              symbols: picked.map(e => e.symbol),
              mcapMap: new Map(picked.map(e => [e.symbol, e.mcapUsd])),
              mcapSource: 'coingecko',
            };
          }
        }
      }
    }
  } catch { /* fallback below */ }

  const fallbackSymbols = FALLBACK_CRYPTO_MCAP_ORDER
    .filter(sym => matchesAssetClass(sym, 'crypto', excludeMeme))
    .slice(0, limit);
  return { symbols: fallbackSymbols, mcapMap: new Map(), mcapSource: 'mcap-preset' };
}

async function fetchSingleExchange(exchangeName, params, refresh) {
  const query = new URLSearchParams({
    instType: params.instType,
    assetClass: params.assetClass,
    limit: String(params.limit),
    bars: String(params.bars),
  });
  if (String(params.symbols || '').trim()) query.set('symbols', String(params.symbols).trim());
  if (refresh) query.set('refresh', '1');

  let workerError = null;
  try {
    const res = await fetch(`/api/factors/${exchangeName}?${query.toString()}`, { cache: 'no-store' });
    const json = await res.json().catch(() => null);
    if (res.ok && json && Array.isArray(json.coins) && json.coins.length) {
      return json;
    }
    workerError = new Error(json?.error || `Worker HTTP ${res.status}`);
  } catch (err) {
    workerError = err;
  }

  try {
    const directParams = {
      instType: params.instType,
      assetClass: params.assetClass,
      limit: params.limit,
      bars: params.bars,
      customSymbols: parseCustomSymbols(params.symbols),
      batchSize: 4,
      batchDelayMs: 130,
    };
    const payload = exchangeName === 'okx'
      ? await directExchange.fetchOkxUniverse(directParams)
      : await directExchange.fetchBinanceUniverse(directParams);
    return { ...payload, source: `${exchangeName}-direct` };
  } catch (directError) {
    throw new Error(
      `${exchangeName.toUpperCase()} 拉取失败（Worker: ${workerError?.message || '未启动'}；直连: ${directError?.message || '不可达'}）`
    );
  }
}

async function fetchExchangeChunked(exchangeName, symbolList, params, refresh) {
  if (!symbolList.length) {
    return fetchSingleExchange(exchangeName, params, refresh);
  }
  // Pass the full ranked candidate list in one request so the exchange adapter matches
  // against live tickers and only fetches K-lines for the top `params.limit` listed coins.
  if (symbolList.length <= 60) {
    return fetchSingleExchange(
      exchangeName,
      { ...params, limit: params.limit, symbols: symbolList.join(',') },
      refresh,
    );
  }
  const chunkSize = 40;
  const chunks = [];
  for (let i = 0; i < symbolList.length; i += chunkSize) {
    chunks.push(symbolList.slice(i, i + chunkSize));
  }
  const settled = await Promise.allSettled(
    chunks.map(chunk => fetchSingleExchange(exchangeName, { ...params, limit: params.limit, symbols: chunk.join(',') }, refresh))
  );
  const allCoins = [];
  let meta = null;
  let lastError = null;
  for (const res of settled) {
    if (res.status === 'fulfilled' && res.value) {
      meta = meta || res.value;
      if (Array.isArray(res.value.coins)) allCoins.push(...res.value.coins);
    } else if (res.status === 'rejected') {
      lastError = res.reason;
    }
  }
  if (!allCoins.length) throw lastError || new Error(`${exchangeName.toUpperCase()} 拉取失败`);
  return { ...meta, coins: allCoins };
}

async function fetchFundingForExchange(exchangeName, coins, refresh) {
  const ids = coins.map(c => c.instId).filter(Boolean);
  if (!ids.length) return {};

  const chunkSize = 25;
  const funding = {};
  const paramKey = exchangeName === 'okx' ? 'instIds' : 'symbols';

  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const q = new URLSearchParams({ [paramKey]: chunk.join(',') });
    if (refresh) q.set('refresh', '1');
    let loaded = false;
    try {
      const res = await fetch(`/api/factors/${exchangeName}/funding?${q.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.funding) {
        Object.assign(funding, json.funding);
        loaded = true;
      }
    } catch { /* fallback below */ }

    if (!loaded) {
      const directFunding = exchangeName === 'okx'
        ? await directExchange.fetchOkxFunding(chunk, { batchSize: 4, batchDelayMs: 120 })
        : await directExchange.fetchBinanceFunding(chunk, { batchSize: 4, batchDelayMs: 120 });
      Object.assign(funding, directFunding);
    }
  }
  return funding;
}

async function fetchDerivativesForOkx(coins, refresh) {
  const ids = coins.map(c => c.instId).filter(id => typeof id === 'string' && id.endsWith('-USDT-SWAP'));
  if (!ids.length) return {};

  // Each coin triggers 3 rubik endpoints x 2 pages = 6 subrequests; chunkSize=6 (<=36 subrequests)
  // stays safely within Cloudflare Workers' 50-subrequest limit; run serially to avoid OKX 429s.
  const chunkSize = 6;
  const chunks = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    chunks.push(ids.slice(i, i + chunkSize));
  }

  const derivatives = {};
  for (const chunk of chunks) {
    const q = new URLSearchParams({ instIds: chunk.join(',') });
    if (refresh) q.set('refresh', '1');
    let part = null;
    try {
      const res = await fetch(`/api/factors/okx/derivatives?${q.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.derivatives) {
        part = json.derivatives;
      }
    } catch { /* fallback below */ }

    if (!part) {
      try {
        part = await directExchange.fetchOkxDerivatives(chunk, { pages: 2, batchSize: 2, batchDelayMs: 220 });
      } catch { /* non-fatal: OHLCV & funding factors remain available */ }
    }
    if (part) Object.assign(derivatives, part);
  }
  return derivatives;
}

function mergeExchangePayloads(okxPayload, binancePayload, {
  instType,
  limit,
  rankOrder = [],
  mcapMap = new Map(),
  okxFunding = {},
  binanceFunding = {},
  okxDerivatives = {},
}) {
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';
  const bySymbol = new Map();
  const mcapRank = new Map(rankOrder.map((sym, idx) => [sym, idx + 1]));

  const ingest = (payload, exName, fundingMap, derivMap = {}) => {
    if (!payload?.coins) return;
    for (const coin of payload.coins) {
      const symbol = coin.symbol || String(coin.instId || '').split('-')[0];
      if (!symbol) continue;
      if (!bySymbol.has(symbol)) {
        bySymbol.set(symbol, {
          symbol,
          instId: `${symbol}${suffix}`,
          mcapRank: mcapRank.get(symbol) ?? null,
          mcapUsd: mcapMap.get(symbol) ?? null,
          lasts: [],
          changes: [],
          vols: [],
          volByExchange: {},
          exchanges: {},
          fundingByExchange: {},
          derivativesByExchange: {},
        });
      }
      const entry = bySymbol.get(symbol);
      if (Number.isFinite(Number(coin.last))) entry.lasts.push(Number(coin.last));
      if (Number.isFinite(Number(coin.change24h))) entry.changes.push(Number(coin.change24h));
      if (Number.isFinite(Number(coin.volCcy24h)) && Number(coin.volCcy24h) > 0) {
        entry.vols.push(Number(coin.volCcy24h));
        entry.volByExchange[exName] = Number(coin.volCcy24h);
      }
      entry.exchanges[exName] = coin.candles;
      const fRows = fundingMap[coin.instId];
      if (Array.isArray(fRows) && fRows.length) {
        entry.fundingByExchange[exName] = fRows;
      }
      const dItem = derivMap[coin.instId];
      if (dItem && (dItem.oi?.length || dItem.topPos?.length || dItem.allAcct?.length)) {
        entry.derivativesByExchange[exName] = dItem;
      }
    }
  };

  ingest(okxPayload, 'okx', okxFunding, okxDerivatives);
  ingest(binancePayload, 'binance', binanceFunding);

  const merged = [...bySymbol.values()].map(entry => ({
    symbol: entry.symbol,
    instId: entry.instId,
    mcapRank: entry.mcapRank,
    mcapUsd: entry.mcapUsd,
    last: entry.lasts.length ? entry.lasts.reduce((a, b) => a + b, 0) / entry.lasts.length : null,
    change24h: entry.changes.length ? entry.changes.reduce((a, b) => a + b, 0) / entry.changes.length : null,
    volCcy24h: entry.vols.length ? entry.vols.reduce((a, b) => a + b, 0) / entry.vols.length : null,
    volByExchange: entry.volByExchange,
    exchanges: entry.exchanges,
    fundingByExchange: entry.fundingByExchange,
    derivativesByExchange: entry.derivativesByExchange,
  }));

  merged.sort((a, b) => {
    if (a.mcapRank !== null && b.mcapRank !== null) return a.mcapRank - b.mcapRank;
    const dualDiff = Object.keys(b.exchanges).length - Object.keys(a.exchanges).length;
    if (dualDiff !== 0) return dualDiff;
    return (b.volCcy24h || 0) - (a.volCcy24h || 0);
  });

  return merged.slice(0, limit);
}

function hydrateCachedPayload(payload) {
  return {
    ...payload,
    coins: (payload.coins || []).map(coin => {
      const exchanges = {};
      for (const [exName, raw] of Object.entries(coin.exchanges || {})) {
        if (Array.isArray(raw) && Array.isArray(raw[0])) {
          exchanges[exName] = exName === 'binance' ? parseBinanceCandles(raw) : parseOkxCandles(raw);
        } else {
          exchanges[exName] = raw || [];
        }
      }
      const fundingByExchange = {};
      for (const [exName, raw] of Object.entries(coin.fundingByExchange || {})) {
        fundingByExchange[exName] = parseFundingHistory(raw);
      }
      const derivativesByExchange = {};
      for (const [exName, raw] of Object.entries(coin.derivativesByExchange || {})) {
        if (!raw || typeof raw !== 'object') continue;
        derivativesByExchange[exName] = {
          oi: parseTimeValueSeries(raw.oi, 1),
          topPos: parseTimeValueSeries(raw.topPos, 1),
          allAcct: parseTimeValueSeries(raw.allAcct, 1),
        };
      }
      return { ...coin, exchanges, fundingByExchange, derivativesByExchange };
    }),
  };
}

export async function loadMarketUniverse({
  assetClass = 'crypto',
  exchangeMode = 'okx',
  instType = 'SWAP',
  limit = 15,
  bars = 300,
  symbols = '',
  excludeMeme = true,
  minMarketCapUsd = 3e9,
  refresh = false,
} = {}) {
  const cls = assetClass === 'stock' ? 'stock' : 'crypto';
  const mode = ['fused', 'okx', 'binance'].includes(exchangeMode) ? exchangeMode : 'okx';
  const clampedLimit = Math.max(5, Math.min(30, Math.round(Number(limit) || (cls === 'stock' ? 20 : 15))));
  const minMcap = cls === 'crypto' ? Math.max(0, Number(minMarketCapUsd) || 0) : 0;
  const params = {
    assetClass: cls,
    exchangeMode: mode,
    instType,
    limit: clampedLimit,
    bars,
    symbols,
    excludeMeme: Boolean(excludeMeme),
    minMarketCapUsd: minMcap,
  };

  if (!refresh) {
    const cached = readCached(params);
    if (cached) return hydrateCachedPayload({ ...cached, fromLocalCache: true });
  }

  const customList = parseCustomSymbols(symbols);
  let targetSymbols = customList;
  let mcapMap = new Map();
  let mcapSource = 'custom';
  if (!customList.length) {
    if (cls === 'stock') {
      targetSymbols = STOCK_EQUITY_ORDER.slice(0, Math.min(STOCK_EQUITY_ORDER.length, clampedLimit + 15));
      mcapSource = 'stock-equity';
    } else {
      const mcap = await loadCryptoMarketCapUniverse({
        limit: Math.min(60, Math.max(45, clampedLimit * 3)),
        excludeMeme: Boolean(excludeMeme),
        minMarketCapUsd: minMcap,
        refresh,
      });
      targetSymbols = mcap.symbols;
      mcapMap = mcap.mcapMap;
      mcapSource = mcap.mcapSource;
    }
  }

  const fetchParams = { instType, assetClass: cls, limit: clampedLimit, bars, symbols: '' };
  let okxPayload = null;
  let binancePayload = null;
  const warnings = [];

  if (mode === 'fused') {
    const [okxRes, binRes] = await Promise.allSettled([
      fetchExchangeChunked('okx', targetSymbols, fetchParams, refresh),
      fetchExchangeChunked('binance', targetSymbols, fetchParams, refresh),
    ]);
    if (okxRes.status === 'fulfilled') okxPayload = okxRes.value;
    else warnings.push(okxRes.reason?.message || 'OKX 拉取失败');

    if (binRes.status === 'fulfilled') binancePayload = binRes.value;
    else warnings.push(binRes.reason?.message || 'Binance 拉取失败');

    if (!okxPayload && !binancePayload) {
      throw new Error(`OKX 与 Binance 均拉取失败：${warnings.join('；')}`);
    }
    if (binancePayload?.fallbackSpot) {
      warnings.push('Binance 合约接口当前地区受限，已自动回退使用 Binance 全球现货日线与 OKX 融合。');
    }
  } else if (mode === 'okx') {
    okxPayload = await fetchExchangeChunked('okx', targetSymbols, fetchParams, refresh);
  } else {
    binancePayload = await fetchExchangeChunked('binance', targetSymbols, fetchParams, refresh);
    if (binancePayload?.fallbackSpot) {
      warnings.push('Binance 合约接口当前地区受限，已自动回退使用 Binance 全球现货日线。');
    }
  }

  let okxFunding = {};
  let binanceFunding = {};
  let okxDerivatives = {};
  if (cls === 'crypto' && instType === 'SWAP') {
    const okxTargetCoins = okxPayload ? okxPayload.coins.slice(0, clampedLimit) : [];
    const bnTargetCoins = binancePayload && !binancePayload.fallbackSpot
      ? binancePayload.coins.slice(0, clampedLimit)
      : [];
    const [okxF, binF, okxD] = await Promise.all([
      okxTargetCoins.length ? fetchFundingForExchange('okx', okxTargetCoins, refresh) : Promise.resolve({}),
      bnTargetCoins.length ? fetchFundingForExchange('binance', bnTargetCoins, refresh) : Promise.resolve({}),
      okxTargetCoins.length ? fetchDerivativesForOkx(okxTargetCoins, refresh) : Promise.resolve({}),
    ]);
    okxFunding = okxF;
    binanceFunding = binF;
    okxDerivatives = okxD;
  }

  const coins = mergeExchangePayloads(okxPayload, binancePayload, {
    instType,
    limit: clampedLimit,
    rankOrder: targetSymbols,
    mcapMap,
    okxFunding,
    binanceFunding,
    okxDerivatives,
  });

  if (cls === 'crypto' && !customList.length && minMcap > 0 && coins.length < clampedLimit) {
    warnings.push(
      `当前市值 ≥ $${Math.round(minMcap / 1e8)} 亿且支持 ${mode === 'binance' ? 'Binance' : 'OKX'} ${instType} 的非 Meme 蓝筹共 ${coins.length} 个（如需凑满 ${clampedLimit} 个，可将「最低市值门槛」调低至 ≥ $10 亿或不限）。`
    );
  }

  const payload = {
    assetClass: cls,
    exchangeMode: mode,
    mcapSource,
    activeExchanges: [okxPayload && 'okx', binancePayload && 'binance'].filter(Boolean),
    sources: [okxPayload?.source, binancePayload?.source].filter(Boolean),
    warning: warnings.join(' '),
    instType,
    bar: '1Dutc',
    bars,
    fetchedAt: new Date().toISOString(),
    coins,
  };

  const isPartialFetch = Boolean(
    okxPayload && (okxPayload.partial || (Number.isFinite(okxPayload.requestedCount) && okxPayload.coins.length < okxPayload.requestedCount))
  );
  if (!isPartialFetch) {
    writeCached(params, payload);
  }
  return hydrateCachedPayload({ ...payload, fromLocalCache: false });
}

export async function loadSymbolEntryTiming(rawSymbol, { instType = 'SWAP', refresh = false } = {}) {
  const symbol = normalizeSymbol(rawSymbol);
  if (!symbol) return null;
  const key = `${symbol}:${instType}`;
  if (!refresh) {
    const cached = timingMemCache.get(key);
    if (cached && Date.now() - cached.savedAt < TIMING_CACHE_TTL_MS) return cached.timing;
  }

  let payload = null;
  const q = new URLSearchParams({ symbol, instType });
  if (refresh) q.set('refresh', '1');
  try {
    const res = await fetch(`/api/factors/okx/timing?${q.toString()}`, { cache: 'no-store' });
    const json = await res.json().catch(() => null);
    if (json?.notFound || json?.available === false) {
      return null;
    }
    if (res.ok && json && (json.candles4h?.length || json.candles1h?.length)) {
      payload = json;
    }
  } catch { /* fallback to direct OKX (with Binance fallback) */ }

  if (!payload) {
    try {
      payload = await directExchange.fetchEntryTiming(symbol, { instType });
    } catch (err) {
      if (err?.notFound) return null;
      throw err;
    }
  }

  const timing = computeEntryTiming({
    symbol: payload.symbol || symbol,
    instId: payload.instId || `${symbol}-USDT${instType === 'SWAP' ? '-SWAP' : ''}`,
    candles4h: parseOkxCandles(payload.candles4h),
    candles1h: parseOkxCandles(payload.candles1h),
    btcCandles4h: parseOkxCandles(payload.btcCandles4h),
    fetchedAt: payload.fetchedAt,
  });
  if (timing) {
    timingMemCache.set(key, { savedAt: Date.now(), timing });
  }
  return timing;
}
