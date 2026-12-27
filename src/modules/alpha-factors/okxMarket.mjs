// Browser-side market adapter: Worker-first with direct-exchange fallback via shared
// `marketExchange.mjs`, per-symbol persistent daily/derivatives/funding history cache
// with incremental delta refreshes, CoinGecko market-cap ranking, and dual-exchange fusion.

import { parseBinanceCandles, parseFundingHistory, parseOkxCandles, parseTakerVolumeSeries, parseTimeValueSeries } from './factors.mjs';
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

const CACHE_PREFIX = 'alpha-factors:bluechip:v16:';
const HISTORY_PREFIX = 'alpha-factors:hist:v1:';
const CACHE_TTL_MS = 10 * 60 * 1000;
const MCAP_CACHE_KEY = 'alpha-factors:mcap-rank:v5';
const MCAP_CACHE_TTL_MS = 60 * 60 * 1000;
const TIMING_CACHE_TTL_MS = 2 * 60 * 1000;
const DAY_MS = 86400000;
const MAX_INCREMENTAL_GAP_MS = 30 * DAY_MS;

function defaultBrowserStorage() {
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

function defaultFetch(...args) {
  return fetch(...args);
}

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function cacheKey({ assetClass, exchangeMode, instType, limit, bars, symbols, excludeMeme, minMarketCapUsd }) {
  return `${CACHE_PREFIX}${assetClass}:${exchangeMode}:${instType}:1D:${limit}:${bars}:${excludeMeme ? 'nomeme' : 'all'}:${minMarketCapUsd || 0}:${(symbols || '').trim().toUpperCase()}`;
}

function historyKey(exchangeName, instId) {
  return `${HISTORY_PREFIX}${exchangeName}:${instId}`;
}

function instIdForExchange(exchangeName, symbol, instType) {
  if (exchangeName === 'binance') return `${symbol}USDT`;
  return `${symbol}-USDT${instType === 'SWAP' ? '-SWAP' : ''}`;
}

function isCandleConfirmedRow(row, nowMs) {
  if (Array.isArray(row)) {
    // Raw Binance 12-element kline: index 6 is closeTime (ms).
    if (row.length >= 12) {
      const closeTime = Number(row[6]);
      return Number.isFinite(closeTime) ? closeTime <= nowMs : true;
    }
    // Compacted OKX (7-elem) & compacted Binance (7 or 9-elem) store confirm flag at index 6.
    if (row.length >= 7 && (row[6] === '0' || row[6] === '1' || typeof row[6] === 'boolean')) {
      return String(row[6]) !== '0' && row[6] !== false;
    }
    // Raw uncompacted OKX 9-element candle stores confirm flag at index 8.
    if (row.length >= 9 && (row[8] === '0' || row[8] === '1')) {
      return row[8] !== '0';
    }
    return true;
  }
  return row?.confirmed !== false;
}

function rowTimestamp(row) {
  return Array.isArray(row) ? Number(row[0]) : Number(row?.ts);
}

export function mergeTupleSeries(existingRows = [], incomingRows = [], maxLen = 320) {
  const byTs = new Map();
  for (const row of Array.isArray(existingRows) ? existingRows : []) {
    const ts = Array.isArray(row) ? Number(row[0]) : Number(row?.ts);
    if (Number.isFinite(ts)) byTs.set(ts, row);
  }
  for (const row of Array.isArray(incomingRows) ? incomingRows : []) {
    const ts = Array.isArray(row) ? Number(row[0]) : Number(row?.ts);
    if (Number.isFinite(ts)) byTs.set(ts, row);
  }
  const merged = [...byTs.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, row]) => row);
  return maxLen > 0 && merged.length > maxLen ? merged.slice(-maxLen) : merged;
}

function mergeDerivativesRecord(existing = null, incoming = null, maxLen = 240) {
  const out = {};
  let hasAny = false;
  for (const field of ['oi', 'topPos', 'allAcct', 'takerVol']) {
    const rows = mergeTupleSeries(existing?.[field], incoming?.[field], maxLen);
    out[field] = rows;
    if (rows.length) hasAny = true;
  }
  return hasAny ? out : null;
}

export function hydrateCachedPayload(payload) {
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
      const derivativesByExchange = {};
      for (const [exName, raw] of Object.entries(coin.derivativesByExchange || {})) {
        if (!raw || typeof raw !== 'object') continue;
        derivativesByExchange[exName] = {
          oi: parseTimeValueSeries(raw.oi, 1),
          topPos: parseTimeValueSeries(raw.topPos, 1),
          allAcct: parseTimeValueSeries(raw.allAcct, 1),
          takerVol: parseTakerVolumeSeries(raw.takerVol),
        };
      }
      const fundingByExchange = {};
      for (const [exName, raw] of Object.entries(coin.fundingByExchange || {})) {
        const parsed = parseFundingHistory(raw);
        if (parsed.length) fundingByExchange[exName] = parsed;
      }
      return { ...coin, exchanges, derivativesByExchange, fundingByExchange };
    }),
  };
}

export function mergeExchangePayloads(okxPayload, binancePayload, {
  instType,
  limit,
  rankOrder = [],
  mcapMap = new Map(),
  okxDerivatives = {},
  okxFunding = {},
  binanceFunding = {},
}) {
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';
  const bySymbol = new Map();
  const mcapRank = new Map(rankOrder.map((sym, idx) => [sym, idx + 1]));

  const ingest = (payload, exName, derivMap = {}, fundingMap = {}) => {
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
          derivativesByExchange: {},
          fundingByExchange: {},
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
      const dItem = derivMap[coin.instId];
      if (dItem && (dItem.oi?.length || dItem.topPos?.length || dItem.allAcct?.length || dItem.takerVol?.length)) {
        entry.derivativesByExchange[exName] = dItem;
      }
      const fItem = fundingMap[coin.instId];
      if (Array.isArray(fItem) && fItem.length) {
        entry.fundingByExchange[exName] = fItem;
      }
    }
  };

  ingest(okxPayload, 'okx', okxDerivatives, okxFunding);
  ingest(binancePayload, 'binance', {}, binanceFunding);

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
    derivativesByExchange: entry.derivativesByExchange,
    fundingByExchange: entry.fundingByExchange,
  }));

  merged.sort((a, b) => {
    if (a.mcapRank !== null && b.mcapRank !== null) return a.mcapRank - b.mcapRank;
    const dualDiff = Object.keys(b.exchanges).length - Object.keys(a.exchanges).length;
    if (dualDiff !== 0) return dualDiff;
    return (b.volCcy24h || 0) - (a.volCcy24h || 0);
  });

  return merged.slice(0, limit);
}

/**
 * Create an injectable browser market adapter backed by Worker endpoints with direct
 * Market Exchange Adapter fallback and per-symbol persistent history caching.
 */
export function createBrowserMarketAdapter({
  fetchImpl = defaultFetch,
  getStorage = defaultBrowserStorage,
  exchange = null,
  now = () => Date.now(),
  sleep = defaultSleep,
} = {}) {
  const directExchange = exchange || createMarketExchange({ fetchImpl });
  const timingMemCache = new Map();
  let purgedLegacy = false;

  function readStorage(key) {
    try {
      const store = getStorage();
      return store ? store.getItem(key) : null;
    } catch {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      const store = getStorage();
      if (!store) return;
      if (!purgedLegacy && typeof store.removeItem === 'function') {
        purgedLegacy = true;
        const staleKeys = [];
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (k && k.startsWith('alpha-factors:bluechip:') && !k.startsWith(CACHE_PREFIX)) {
            staleKeys.push(k);
          }
        }
        for (const k of staleKeys) store.removeItem(k);
      }
      store.setItem(key, value);
    } catch { /* ignore quota or restricted storage */ }
  }

  function readSymbolHistory(exchangeName, instId) {
    const raw = readStorage(historyKey(exchangeName, instId));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeSymbolHistory(exchangeName, instId, record) {
    if (!record) return;
    writeStorage(historyKey(exchangeName, instId), JSON.stringify({
      candles: Array.isArray(record.candles) ? record.candles.slice(-320) : [],
      derivatives: record.derivatives || null,
      funding: Array.isArray(record.funding) ? record.funding.slice(-600) : [],
      updatedAt: new Date(now()).toISOString(),
    }));
  }

  function planIncrementalCandles(exchangeName, instId, targetBars) {
    const hist = readSymbolHistory(exchangeName, instId);
    const candles = Array.isArray(hist?.candles) ? hist.candles : [];
    const currentNow = now();
    const minRequired = targetBars >= 120 ? Math.min(targetBars - 5, 220) : Math.max(5, targetBars - 5);
    let confirmedCount = 0;
    let lastConfirmedTs = null;
    for (const row of candles) {
      if (!isCandleConfirmedRow(row, currentNow)) continue;
      confirmedCount++;
      const ts = rowTimestamp(row);
      if (Number.isFinite(ts) && (lastConfirmedTs === null || ts > lastConfirmedTs)) {
        lastConfirmedTs = ts;
      }
    }
    if (confirmedCount < minRequired || !Number.isFinite(lastConfirmedTs)) {
      return { incremental: false, bars: targetBars };
    }
    const ageMs = currentNow - lastConfirmedTs;
    if (ageMs < -DAY_MS || ageMs > MAX_INCREMENTAL_GAP_MS) {
      return { incremental: false, bars: targetBars };
    }
    const gapDays = Math.max(0, Math.ceil(ageMs / DAY_MS));
    const needed = Math.min(targetBars, Math.max(5, gapDays + 3));
    return needed < targetBars
      ? { incremental: true, bars: needed }
      : { incremental: false, bars: targetBars };
  }

  function hasFreshDerivativeHistory(exchangeName, instId) {
    const hist = readSymbolHistory(exchangeName, instId);
    const oi = hist?.derivatives?.oi;
    const taker = hist?.derivatives?.takerVol;
    if (!Array.isArray(oi) || oi.length < 120 || !Array.isArray(taker) || taker.length < 60) return false;
    const lastTs = rowTimestamp(oi[oi.length - 1]);
    return Number.isFinite(lastTs) && now() - lastTs <= MAX_INCREMENTAL_GAP_MS;
  }

  function hasFreshFundingHistory(exchangeName, instId) {
    const hist = readSymbolHistory(exchangeName, instId);
    const funding = hist?.funding;
    if (!Array.isArray(funding) || funding.length < 120) return false;
    const lastTs = rowTimestamp(funding[funding.length - 1]);
    return Number.isFinite(lastTs) && now() - lastTs <= MAX_INCREMENTAL_GAP_MS;
  }

  function hydrateUniverseSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.coins) || !snapshot.coins.length) return null;
    const instType = snapshot.instType || 'SWAP';
    const hydratedCoins = [];
    for (const coin of snapshot.coins) {
      // Backwards-compatible if snapshot already embeds raw exchanges directly.
      if (coin.exchanges && !Array.isArray(coin.exchanges)) {
        hydratedCoins.push(coin);
        continue;
      }
      const exNames = Array.isArray(coin.exchanges) ? coin.exchanges : (snapshot.activeExchanges || ['okx']);
      const exchanges = {};
      const derivativesByExchange = {};
      const fundingByExchange = {};
      for (const exName of exNames) {
        const exInstId = instIdForExchange(exName, coin.symbol, instType);
        const hist = readSymbolHistory(exName, exInstId);
        if (!hist?.candles?.length) return null;
        exchanges[exName] = hist.candles;
        if (hist.derivatives) derivativesByExchange[exName] = hist.derivatives;
        if (hist.funding?.length) fundingByExchange[exName] = hist.funding;
      }
      hydratedCoins.push({
        ...coin,
        exchanges,
        derivativesByExchange,
        fundingByExchange,
      });
    }
    return hydrateCachedPayload({ ...snapshot, coins: hydratedCoins });
  }

  function readCached(params) {
    try {
      const raw = readStorage(cacheKey(params));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.fetchedAt || !Array.isArray(parsed.coins)) return null;
      if (now() - Date.parse(parsed.fetchedAt) > CACHE_TTL_MS) return null;
      return hydrateUniverseSnapshot({ ...parsed, fromLocalCache: true });
    } catch {
      return null;
    }
  }

  function readLatestCachedUniverse(assetClass = 'crypto', exchangeMode = 'okx') {
    const cls = assetClass === 'stock' ? 'stock' : 'crypto';
    const mode = ['fused', 'okx', 'binance'].includes(exchangeMode) ? exchangeMode : 'okx';
    const prefix = `${CACHE_PREFIX}${cls}:${mode}:`;
    try {
      const store = getStorage();
      if (!store) return null;
      let best = null;
      let bestTs = -Infinity;
      const currentNow = now();
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (!key || !key.startsWith(prefix)) continue;
        const raw = store.getItem(key);
        if (!raw) continue;
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          continue;
        }
        const ts = Date.parse(parsed?.fetchedAt || '');
        if (!Number.isFinite(ts) || currentNow - ts > CACHE_TTL_MS || !Array.isArray(parsed?.coins) || !parsed.coins.length) {
          continue;
        }
        if (ts > bestTs) {
          bestTs = ts;
          best = parsed;
        }
      }
      return best ? hydrateUniverseSnapshot({ ...best, fromLocalCache: true }) : null;
    } catch {
      return null;
    }
  }

  function writeCached(params, payload) {
    // Store lightweight metadata in the universe snapshot; heavy time series live once in per-symbol history.
    const slimCoins = (payload.coins || []).map(coin => ({
      symbol: coin.symbol,
      instId: coin.instId,
      mcapRank: coin.mcapRank,
      mcapUsd: coin.mcapUsd,
      last: coin.last,
      change24h: coin.change24h,
      volCcy24h: coin.volCcy24h,
      volByExchange: coin.volByExchange,
      exchanges: Object.keys(coin.exchanges || {}),
    }));
    writeStorage(cacheKey(params), JSON.stringify({ ...payload, coins: slimCoins }));
  }

  async function loadCryptoMarketCapUniverse({ limit = 15, excludeMeme = true, minMarketCapUsd = 3e9, refresh = false } = {}) {
    const filterEntries = entries => entries
      .filter(e => matchesAssetClass(e.symbol, 'crypto', excludeMeme))
      .filter(e => !minMarketCapUsd || !Number.isFinite(e.mcapUsd) || e.mcapUsd >= minMarketCapUsd);

    if (!refresh) {
      try {
        const raw = readStorage(MCAP_CACHE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.ts && now() - parsed.ts < MCAP_CACHE_TTL_MS && Array.isArray(parsed.entries) && parsed.entries.length) {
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
        res = await fetchImpl(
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
            writeStorage(MCAP_CACHE_KEY, JSON.stringify({ ts: now(), source: 'coingecko', entries }));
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
      const res = await fetchImpl(`/api/factors/${exchangeName}?${query.toString()}`, { cache: 'no-store' });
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

  async function topUpMissingSymbols(exchangeName, payload, params) {
    const missing = Array.isArray(payload?.missingSymbols) ? payload.missingSymbols.filter(Boolean) : [];
    if (!missing.length || !Array.isArray(payload.coins)) return payload;

    const byInst = new Map(payload.coins.map(c => [c.instId, c]));
    const stillMissing = [];
    for (let i = 0; i < missing.length; i += 8) {
      await sleep(600);
      const slice = missing.slice(i, i + 8);
      try {
        const retry = await fetchSingleExchange(
          exchangeName,
          { ...params, limit: slice.length, symbols: slice.join(',') },
          true,
        );
        for (const coin of retry?.coins || []) {
          if (coin?.instId && !byInst.has(coin.instId)) byInst.set(coin.instId, coin);
        }
        const recovered = new Set((retry?.coins || []).map(c => c.symbol));
        for (const sym of slice) {
          if (!recovered.has(sym)) stillMissing.push(sym);
        }
      } catch {
        stillMissing.push(...slice);
      }
    }

    const coins = [...byInst.values()];
    const partial = Number.isFinite(payload.requestedCount)
      ? coins.length < payload.requestedCount
      : stillMissing.length > 0;
    return { ...payload, coins, missingSymbols: stillMissing, partial };
  }

  async function fetchExchangeChunked(exchangeName, symbolList, params, refresh) {
    if (!symbolList.length) {
      const payload = await fetchSingleExchange(exchangeName, params, refresh);
      return topUpMissingSymbols(exchangeName, payload, params);
    }
    if (symbolList.length <= 60) {
      const payload = await fetchSingleExchange(
        exchangeName,
        { ...params, limit: params.limit, symbols: symbolList.join(',') },
        refresh,
      );
      return topUpMissingSymbols(exchangeName, payload, params);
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

  /**
   * Fetch an exchange universe incrementally whenever symbols already have confirmed
   * daily history stored locally, and merge incoming bars onto persistent history.
   */
  async function fetchExchangeWithHistory(exchangeName, symbolList, params, refresh, cachedSymbols = []) {
    let payload;
    let incrementalCount = 0;

    if (symbolList.length && symbolList.length <= params.limit) {
      const incSymbols = [];
      const fullSymbols = [];
      let maxIncBars = 5;
      for (const sym of symbolList) {
        const plan = planIncrementalCandles(exchangeName, instIdForExchange(exchangeName, sym, params.instType), params.bars);
        if (plan.incremental) {
          incSymbols.push(sym);
          if (plan.bars > maxIncBars) maxIncBars = plan.bars;
        } else {
          fullSymbols.push(sym);
        }
      }

      if (incSymbols.length && !fullSymbols.length) {
        payload = await fetchExchangeChunked(exchangeName, incSymbols, { ...params, bars: maxIncBars }, refresh);
        incrementalCount = incSymbols.length;
      } else if (incSymbols.length && fullSymbols.length) {
        const [incPayload, fullPayload] = await Promise.all([
          fetchExchangeChunked(exchangeName, incSymbols, { ...params, limit: incSymbols.length, bars: maxIncBars }, refresh),
          fetchExchangeChunked(exchangeName, fullSymbols, { ...params, limit: fullSymbols.length, bars: params.bars }, refresh),
        ]);
        const mergedCoins = [...(incPayload.coins || []), ...(fullPayload.coins || [])];
        payload = {
          ...fullPayload,
          coins: mergedCoins,
          missingSymbols: [...(incPayload.missingSymbols || []), ...(fullPayload.missingSymbols || [])],
          requestedCount: (incPayload.requestedCount || incSymbols.length) + (fullPayload.requestedCount || fullSymbols.length),
          partial: Boolean(incPayload.partial || fullPayload.partial),
        };
        incrementalCount = incSymbols.length;
      } else {
        payload = await fetchExchangeChunked(exchangeName, symbolList, params, refresh);
      }
    } else if (cachedSymbols.length >= Math.min(params.limit, 5)) {
      // Ranked pool refresh (e.g. top-15 crypto or stock pool): if every previously listed symbol
      // already has full confirmed history, fetch only the tiny delta bars for those symbols.
      const candidatePool = symbolList.length ? new Set(symbolList) : null;
      const reusable = cachedSymbols.filter(sym => !candidatePool || candidatePool.has(sym)).slice(0, params.limit);
      const plans = reusable.map(sym => ({
        sym,
        plan: planIncrementalCandles(exchangeName, instIdForExchange(exchangeName, sym, params.instType), params.bars),
      }));
      const allReusableIncremental = reusable.length >= Math.min(params.limit, 5)
        && plans.every(item => item.plan.incremental);
      if (allReusableIncremental) {
        const maxIncBars = Math.max(...plans.map(item => item.plan.bars));
        payload = await fetchExchangeChunked(exchangeName, reusable, { ...params, limit: reusable.length, bars: maxIncBars }, refresh);
        incrementalCount = reusable.length;
      } else {
        payload = await fetchExchangeChunked(exchangeName, symbolList, params, refresh);
      }
    } else {
      payload = await fetchExchangeChunked(exchangeName, symbolList, params, refresh);
    }

    // Merge incoming bars with per-symbol local history & persist.
    const enrichedCoins = (payload.coins || []).map(coin => {
      const existing = readSymbolHistory(exchangeName, coin.instId);
      const mergedCandles = mergeTupleSeries(existing?.candles, coin.candles, Math.max(320, params.bars));
      writeSymbolHistory(exchangeName, coin.instId, {
        candles: mergedCandles,
        derivatives: existing?.derivatives || null,
        funding: existing?.funding || [],
      });
      return { ...coin, candles: mergedCandles };
    });

    return { ...payload, coins: enrichedCoins, incrementalCount };
  }

  async function fetchDerivativesBatch(ids, { pages, limit, refresh }) {
    const chunkSize = pages === 1 ? 10 : 5;
    const derivatives = {};
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const q = new URLSearchParams({
        instIds: chunk.join(','),
        pages: String(pages),
        limit: String(limit),
      });
      if (refresh) q.set('refresh', '1');
      let part = null;
      try {
        const res = await fetchImpl(`/api/factors/okx/derivatives?${q.toString()}`, { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.derivatives) part = json.derivatives;
      } catch { /* fallback below */ }

      if (!part) {
        try {
          part = await directExchange.fetchOkxDerivatives(chunk, { pages, limit, batchSize: 2, batchDelayMs: 220 });
        } catch { /* non-fatal: OHLCV & funding factors remain available */ }
      }
      if (part) Object.assign(derivatives, part);
    }
    return derivatives;
  }

  async function fetchDerivativesForOkx(coins, refresh) {
    const ids = coins.map(c => c.instId).filter(id => typeof id === 'string' && id.endsWith('-USDT-SWAP'));
    if (!ids.length) return {};

    const incIds = [];
    const fullIds = [];
    for (const id of ids) {
      if (hasFreshDerivativeHistory('okx', id)) incIds.push(id);
      else fullIds.push(id);
    }

    const incoming = {};
    if (incIds.length) {
      Object.assign(incoming, await fetchDerivativesBatch(incIds, { pages: 1, limit: 15, refresh }));
    }
    if (fullIds.length) {
      Object.assign(incoming, await fetchDerivativesBatch(fullIds, { pages: 2, limit: 100, refresh }));
    }

    const mergedAll = {};
    for (const id of ids) {
      const existing = readSymbolHistory('okx', id);
      const merged = mergeDerivativesRecord(existing?.derivatives, incoming[id], 240);
      if (merged) {
        mergedAll[id] = merged;
        writeSymbolHistory('okx', id, {
          candles: existing?.candles || [],
          derivatives: merged,
          funding: existing?.funding || [],
        });
      }
    }
    return mergedAll;
  }

  async function fetchFundingBatch(exchangeName, ids, { pages, limit, refresh }) {
    const isOkx = exchangeName === 'okx';
    const chunkSize = isOkx ? (pages === 1 ? 20 : 10) : 15;
    const funding = {};
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const q = new URLSearchParams(isOkx
        ? { instIds: chunk.join(','), pages: String(pages), limit: String(limit) }
        : { symbols: chunk.join(','), limit: String(limit) });
      if (refresh) q.set('refresh', '1');
      let part = null;
      try {
        const res = await fetchImpl(`/api/factors/${exchangeName}/funding?${q.toString()}`, { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.funding) part = json.funding;
      } catch { /* fallback below */ }

      if (!part) {
        try {
          part = isOkx
            ? await directExchange.fetchOkxFunding(chunk, { pages, limit, batchSize: 3, batchDelayMs: 180 })
            : await directExchange.fetchBinanceFunding(chunk, { limit, batchSize: 6, batchDelayMs: 80 });
        } catch { /* non-fatal: OHLCV & derivatives remain available */ }
      }
      if (part) Object.assign(funding, part);
    }
    return funding;
  }

  async function fetchFundingForExchange(exchangeName, coins, refresh) {
    const isOkx = exchangeName === 'okx';
    const ids = coins
      .map(c => c.instId)
      .filter(id => typeof id === 'string' && (isOkx ? id.endsWith('-USDT-SWAP') : id.endsWith('USDT')));
    if (!ids.length) return {};

    const incIds = [];
    const fullIds = [];
    for (const id of ids) {
      if (hasFreshFundingHistory(exchangeName, id)) incIds.push(id);
      else fullIds.push(id);
    }

    const incoming = {};
    if (incIds.length) {
      Object.assign(incoming, await fetchFundingBatch(exchangeName, incIds, { pages: 1, limit: 30, refresh }));
    }
    if (fullIds.length) {
      Object.assign(incoming, await fetchFundingBatch(exchangeName, fullIds, {
        pages: isOkx ? 3 : 1,
        limit: isOkx ? 100 : 500,
        refresh,
      }));
    }

    const mergedAll = {};
    for (const id of ids) {
      const existing = readSymbolHistory(exchangeName, id);
      const merged = mergeTupleSeries(existing?.funding, incoming[id], 600);
      if (merged.length) {
        mergedAll[id] = merged;
        writeSymbolHistory(exchangeName, id, {
          candles: existing?.candles || [],
          derivatives: existing?.derivatives || null,
          funding: merged,
        });
      }
    }
    return mergedAll;
  }

  function readPreviousSymbolsForParams(params) {
    try {
      const raw = readStorage(cacheKey(params));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.coins) ? parsed.coins.map(c => c?.symbol).filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  async function loadUniverse({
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
      if (cached) return cached;
    }

    const previousSymbols = readPreviousSymbolsForParams(params);
    const customList = parseCustomSymbols(symbols);
    let targetSymbols = customList;
    let mcapMap = new Map();
    let mcapSource = 'custom';
    if (!customList.length) {
      if (cls === 'stock') {
        targetSymbols = [];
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
        fetchExchangeWithHistory('okx', targetSymbols, fetchParams, refresh, previousSymbols),
        fetchExchangeWithHistory('binance', targetSymbols, fetchParams, refresh, previousSymbols),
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
      okxPayload = await fetchExchangeWithHistory('okx', targetSymbols, fetchParams, refresh, previousSymbols);
    } else {
      binancePayload = await fetchExchangeWithHistory('binance', targetSymbols, fetchParams, refresh, previousSymbols);
      if (binancePayload?.fallbackSpot) {
        warnings.push('Binance 合约接口当前地区受限，已自动回退使用 Binance 全球现货日线。');
      }
    }

    let okxDerivatives = {};
    let okxFunding = {};
    let binanceFunding = {};
    if (cls === 'crypto' && instType === 'SWAP') {
      const tasks = [];
      if (okxPayload?.coins?.length) {
        const okxSlice = okxPayload.coins.slice(0, clampedLimit);
        tasks.push(
          fetchDerivativesForOkx(okxSlice, refresh).then(d => { okxDerivatives = d; }),
          fetchFundingForExchange('okx', okxSlice, refresh).then(f => { okxFunding = f; }),
        );
      }
      if (binancePayload?.coins?.length && !binancePayload.fallbackSpot) {
        const bnSlice = binancePayload.coins.slice(0, clampedLimit);
        tasks.push(
          fetchFundingForExchange('binance', bnSlice, refresh).then(f => { binanceFunding = f; }),
        );
      }
      if (tasks.length) await Promise.all(tasks);
    }

    const coins = mergeExchangePayloads(okxPayload, binancePayload, {
      instType,
      limit: clampedLimit,
      rankOrder: cls === 'stock' && !customList.length ? STOCK_EQUITY_ORDER : targetSymbols,
      mcapMap,
      okxDerivatives,
      okxFunding,
      binanceFunding,
    });

    const isPartialFetch = Boolean(
      okxPayload && (okxPayload.partial || (Number.isFinite(okxPayload.requestedCount) && okxPayload.coins.length < okxPayload.requestedCount))
    );
    if (isPartialFetch) {
      warnings.push(
        `OKX 行情接口触发瞬时限流，本次已补拉后共加载 ${okxPayload.coins.length} / ${okxPayload.requestedCount} 个标的，稍后点「刷新实时数据」可补齐。`
      );
    } else if (cls === 'crypto' && !customList.length && minMcap > 0 && coins.length < clampedLimit) {
      warnings.push(
        `当前市值 ≥ $${Math.round(minMcap / 1e8)} 亿且支持 ${mode === 'binance' ? 'Binance' : 'OKX'} ${instType} 的非 Meme 蓝筹共 ${coins.length} 个（如需凑满 ${clampedLimit} 个，可将「最低市值门槛」调低至 ≥ $10 亿或不限）。`
      );
    }

    const incrementalCount = Math.max(okxPayload?.incrementalCount || 0, binancePayload?.incrementalCount || 0);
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
      incrementalCount,
      fetchedAt: new Date(now()).toISOString(),
      coins,
    };

    if (!isPartialFetch) {
      writeCached(params, payload);
    }
    return hydrateCachedPayload({ ...payload, fromLocalCache: false });
  }

  async function loadTiming(rawSymbol, { instType = 'SWAP', refresh = false } = {}) {
    const symbol = normalizeSymbol(rawSymbol);
    if (!symbol) return null;
    const key = `${symbol}:${instType}`;
    if (!refresh) {
      const cached = timingMemCache.get(key);
      if (cached && now() - cached.savedAt < TIMING_CACHE_TTL_MS) return cached.timing;
    }

    let payload = null;
    const q = new URLSearchParams({ symbol, instType });
    if (refresh) q.set('refresh', '1');
    try {
      const res = await fetchImpl(`/api/factors/okx/timing?${q.toString()}`, { cache: 'no-store' });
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
      timingMemCache.set(key, { savedAt: now(), timing });
    }
    return timing;
  }

  return {
    loadUniverse,
    loadTiming,
    readLatestCachedUniverse,
  };
}

export const defaultBrowserMarketAdapter = createBrowserMarketAdapter();
export const loadMarketUniverse = defaultBrowserMarketAdapter.loadUniverse;
export const loadSymbolEntryTiming = defaultBrowserMarketAdapter.loadTiming;
export const readLatestCachedUniverse = defaultBrowserMarketAdapter.readLatestCachedUniverse;
