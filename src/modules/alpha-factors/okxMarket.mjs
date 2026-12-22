// Standalone dual-exchange (OKX + Binance) 1D UTC market & funding loader
// with strict separation between Crypto (Market-Cap ranked) and Stock/Equity perpetuals.
// Volumes and market caps are NEVER sum-accumulated across exchanges.

import { parseBinanceCandles, parseFundingHistory, parseOkxCandles } from './factors.mjs';
import { computeEntryTiming } from './entryTiming.mjs';

const CACHE_PREFIX = 'alpha-factors:bluechip:v7:';
const CACHE_TTL_MS = 10 * 60 * 1000;
const MCAP_CACHE_KEY = 'alpha-factors:mcap-rank:v3';
const MCAP_CACHE_TTL_MS = 60 * 60 * 1000;
const OKX_DIRECT_HOSTS = ['https://www.okx.com', 'https://aws.okx.com'];
const BINANCE_FUTURES_HOSTS = ['https://fapi.binance.com', 'https://fapi1.binance.com'];
const BINANCE_SPOT_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

const STABLE_BASES = new Set([
  'USDT', 'USDC', 'FDUSD', 'DAI', 'TUSD', 'USDE', 'PYUSD', 'USDG', 'EUR', 'EURT', 'BUSD', 'USDP', 'RLUSD', 'WBTC', 'STETH', 'WETH', 'WEETH', 'WSTETH',
]);

// Meme / hype / dead-chain tokens excluded by default from institutional crypto universe.
export const MEME_BASES = new Set([
  'SHIB', 'DOGE', 'PEPE', 'WIF', 'BONK', 'FLOKI', 'TRUMP', 'MELANIA', 'PENGU',
  'FARTCOIN', 'PNUT', 'POPCAT', 'BRETT', 'MOG', 'MEW', 'NEIRO', 'TURBO', 'MEME',
  'BOME', 'PEOPLE', 'BABYDOGE', 'NOT', 'DOGS', 'ACT', 'GOAT', 'MOODENG', 'CHILLGUY',
  'LUNC', 'USTC', 'CAT', 'NEIROETH', 'SATS', 'RATS', 'ORDI',
]);

export const STOCK_EQUITY_ORDER = [
  'NVDA', 'AAPL', 'MSFT', 'AMZN', 'GOOG', 'GOOGL', 'META', 'TSLA', 'AVGO', 'TSM',
  'NFLX', 'AMD', 'ORCL', 'PLTR', 'MU', 'INTC', 'COIN', 'MSTR', 'HOOD', 'CRCL',
  'ARM', 'SMCI', 'BABA', 'PDD', 'JD', 'NIO', 'SPY', 'QQQ', 'SPX', 'NDX',
  'ANTHROPIC', 'OPENAI', 'SPACEX', 'GME', 'AMC', 'UBER', 'DIS', 'JPM', 'WMT', 'COST',
  'MCD', 'KO', 'RIOT', 'MARA', 'CLSK', 'SNAP',
];
const STOCK_EQUITY_SET = new Set(STOCK_EQUITY_ORDER);
const COMMODITY_SET = new Set(['XAU', 'XAG', 'PAXG', 'XAUT', 'WTI', 'USO', 'GLD', 'SLV', 'OIL']);

// Curated blue-chip non-meme crypto market-cap fallback (strictly excluding stables, wrapped coins, memes, stocks & commodities).
const FALLBACK_CRYPTO_MCAP_ORDER = [
  'BTC', 'ETH', 'XRP', 'BNB', 'SOL', 'TRX', 'ADA', 'SUI', 'LINK', 'XLM',
  'AVAX', 'HBAR', 'BCH', 'TON', 'LTC', 'DOT', 'HYPE', 'UNI', 'NEAR', 'AAVE',
  'APT', 'ICP', 'ETC', 'POL', 'CRO', 'VET', 'RENDER', 'ARB', 'FIL', 'ATOM',
  'ALGO', 'OP', 'FET', 'INJ', 'TIA', 'STX', 'IMX', 'SEI', 'WLD', 'GRT',
  'MKR', 'LDO', 'JUP', 'ENA', 'ONDO', 'PENDLE', 'RUNE', 'ENS', 'PYTH', 'STRK',
];

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function isAllowedInClass(symbol, assetClass, excludeMeme = true) {
  if (!symbol || STABLE_BASES.has(symbol)) return false;
  if (assetClass === 'stock') return STOCK_EQUITY_SET.has(symbol);
  if (excludeMeme && MEME_BASES.has(symbol)) return false;
  return !STOCK_EQUITY_SET.has(symbol) && !COMMODITY_SET.has(symbol);
}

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

export function readLatestCachedUniverse(assetClass = 'crypto') {
  const cls = assetClass === 'stock' ? 'stock' : 'crypto';
  const prefix = `${CACHE_PREFIX}${cls}:`;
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

function parseCustomList(symbols) {
  return String(symbols || '')
    .split(/[\s,，、;；]+/)
    .map(s => s.trim().toUpperCase().replace(/[^A-Z0-9-]/g, ''))
    .filter(Boolean);
}

async function loadCryptoMarketCapUniverse({ limit = 15, excludeMeme = true, minMarketCapUsd = 3e9, refresh = false } = {}) {
  const filterEntries = entries => entries
    .filter(e => isAllowedInClass(e.symbol, 'crypto', excludeMeme))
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
    const res = await fetch(
      'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&sparkline=false'
    );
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
    .filter(sym => isAllowedInClass(sym, 'crypto', excludeMeme))
    .slice(0, limit);
  return { symbols: fallbackSymbols, mcapMap: new Map(), mcapSource: 'mcap-preset' };
}

async function fetchDirectOkx({ instType, assetClass, limit, bars, symbols }) {
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';
  const customList = parseCustomList(symbols);
  let host = OKX_DIRECT_HOSTS[0];
  let tickersData = null;
  let lastError = null;

  for (const candidate of OKX_DIRECT_HOSTS) {
    try {
      const res = await fetch(`${candidate}/api/v5/market/tickers?instType=${instType}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json?.code !== '0' || !Array.isArray(json.data)) throw new Error(json?.msg || '返回格式异常');
      host = candidate;
      tickersData = json.data;
      break;
    } catch (err) {
      lastError = err;
    }
  }
  if (!tickersData) throw lastError || new Error('无法直连 OKX 公开行情接口');

  const byInst = new Map();
  const pool = [];
  for (const t of tickersData) {
    const instId = String(t.instId || '');
    if (!instId.endsWith(suffix)) continue;
    const base = instId.slice(0, instId.indexOf('-'));
    const last = Number(t.last);
    const open24h = Number(t.open24h);
    const volCcy = Number(t.volCcy24h);
    if (!Number.isFinite(last) || last <= 0) continue;
    const quoteVol = instType === 'SWAP'
      ? (Number.isFinite(volCcy) ? volCcy * last : 0)
      : (Number.isFinite(volCcy) ? volCcy : 0);
    const change24h = Number.isFinite(open24h) && open24h > 0 ? last / open24h - 1 : null;
    const row = { instId, symbol: base, last, volCcy24h: quoteVol, change24h };
    byInst.set(instId, row);
    if (isAllowedInClass(base, assetClass)) pool.push(row);
  }

  let targets = [];
  if (customList.length) {
    const seen = new Set();
    for (const raw of customList) {
      const base = raw.replace(/-USDT-SWAP$/, '').replace(/-USDT$/, '').replace(/USDT$/, '');
      const instId = `${base}${suffix}`;
      if (!seen.has(instId) && byInst.has(instId)) {
        seen.add(instId);
        targets.push(byInst.get(instId));
      }
    }
    targets = targets.slice(0, limit);
  } else {
    targets = pool.sort((a, b) => (b.volCcy24h || 0) - (a.volCcy24h || 0)).slice(0, limit);
  }

  const coins = [];
  const batchSize = 4;
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const settled = await Promise.all(batch.map(async target => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(
            `${host}/api/v5/market/candles?instId=${encodeURIComponent(target.instId)}&bar=1Dutc&limit=${bars}`
          );
          if (res.status === 429 && attempt === 0) {
            await pause(300);
            continue;
          }
          if (!res.ok) return null;
          const json = await res.json();
          if (json?.code !== '0' || !Array.isArray(json.data)) return null;
          return {
            ...target,
            candles: json.data.map(r => [r[0], r[1], r[2], r[3], r[4], r[5], r[8] ?? '1']),
          };
        } catch {
          return null;
        }
      }
      return null;
    }));
    for (const item of settled) {
      if (item && item.candles.length) coins.push(item);
    }
    if (i + batchSize < targets.length) await pause(140);
  }

  if (!coins.length) throw new Error('OKX 日线数据为空');
  return { exchange: 'okx', source: 'okx-direct', instType, host, coins };
}

function normalizeBinancePair(pair) {
  if (!pair.endsWith('USDT') || pair.includes('_')) return null;
  const rawBase = pair.slice(0, -4);
  if (!rawBase) return null;
  const multMatch = rawBase.match(/^(1000|1000000)([A-Z][A-Z0-9]*)$/);
  if (multMatch) return { base: multMatch[2], scale: Number(multMatch[1]) };
  return { base: rawBase, scale: 1 };
}

async function fetchDirectBinance({ instType, assetClass, limit, bars, symbols }) {
  const customList = parseCustomList(symbols);
  let isFutures = instType === 'SWAP';
  let fallbackSpot = false;
  let host = '';
  let tickersData = null;
  let lastError = null;

  const tryHosts = async (hosts, path) => {
    for (const candidate of hosts) {
      try {
        const res = await fetch(candidate + path);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!Array.isArray(json)) throw new Error('返回格式异常');
        return { host: candidate, data: json };
      } catch (err) {
        lastError = err;
      }
    }
    return null;
  };

  if (isFutures) {
    const res = await tryHosts(BINANCE_FUTURES_HOSTS, '/fapi/v1/ticker/24hr');
    if (res) {
      host = res.host;
      tickersData = res.data;
    } else {
      const spotRes = await tryHosts(BINANCE_SPOT_HOSTS, '/api/v3/ticker/24hr');
      if (spotRes) {
        host = spotRes.host;
        tickersData = spotRes.data;
        isFutures = false;
        fallbackSpot = true;
      }
    }
  } else {
    const spotRes = await tryHosts(BINANCE_SPOT_HOSTS, '/api/v3/ticker/24hr');
    if (spotRes) {
      host = spotRes.host;
      tickersData = spotRes.data;
    }
  }

  if (!tickersData) throw lastError || new Error('无法直连 Binance 公开行情接口');

  const byBase = new Map();
  for (const t of tickersData) {
    const parsed = normalizeBinancePair(String(t.symbol || ''));
    if (!parsed) continue;
    const { base, scale } = parsed;
    const last = Number(t.lastPrice);
    const quoteVol = Number(t.quoteVolume);
    const pct = Number(t.priceChangePercent);
    if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(quoteVol) || quoteVol <= 0) continue;
    const row = {
      instId: String(t.symbol),
      symbol: base,
      scale,
      last: last / scale,
      volCcy24h: quoteVol,
      change24h: Number.isFinite(pct) ? pct / 100 : null,
    };
    const prev = byBase.get(base);
    if (!prev || row.volCcy24h > prev.volCcy24h) byBase.set(base, row);
  }

  let targets = [];
  if (customList.length) {
    const seen = new Set();
    for (const raw of customList) {
      const base = raw.replace(/-USDT-SWAP$/, '').replace(/-USDT$/, '').replace(/USDT$/, '');
      if (!seen.has(base) && byBase.has(base)) {
        seen.add(base);
        targets.push(byBase.get(base));
      }
    }
    targets = targets.slice(0, limit);
  } else {
    targets = [...byBase.values()]
      .filter(r => isAllowedInClass(r.symbol, assetClass))
      .sort((a, b) => (b.volCcy24h || 0) - (a.volCcy24h || 0))
      .slice(0, limit);
  }

  const coins = [];
  const batchSize = 4;
  const now = Date.now();
  const prefix = isFutures ? '/fapi/v1/klines' : '/api/v3/klines';

  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const settled = await Promise.all(batch.map(async target => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(
            `${host}${prefix}?symbol=${encodeURIComponent(target.instId)}&interval=1d&limit=${bars}`
          );
          if (res.status === 429 && attempt === 0) {
            await pause(300);
            continue;
          }
          if (!res.ok) return null;
          const json = await res.json();
          if (!Array.isArray(json)) return null;
          const scale = target.scale || 1;
          const candles = json.map(r => {
            const closeTime = Number(r[6]);
            const confirmed = Number.isFinite(closeTime) && closeTime <= now ? '1' : '0';
            if (scale === 1) return [String(r[0]), String(r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5]), confirmed];
            return [
              String(r[0]),
              String(Number(r[1]) / scale),
              String(Number(r[2]) / scale),
              String(Number(r[3]) / scale),
              String(Number(r[4]) / scale),
              String(Number(r[5]) * scale),
              confirmed,
            ];
          });
          return { ...target, candles };
        } catch {
          return null;
        }
      }
      return null;
    }));
    for (const item of settled) {
      if (item && item.candles.length) coins.push(item);
    }
    if (i + batchSize < targets.length) await pause(120);
  }

  if (!coins.length) throw new Error('Binance 日线数据为空');
  return { exchange: 'binance', source: 'binance-direct', instType: isFutures ? 'SWAP' : 'SPOT', fallbackSpot, host, coins };
}

async function fetchSingleExchange(exchange, params, refresh) {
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
    const res = await fetch(`/api/factors/${exchange}?${query.toString()}`, { cache: 'no-store' });
    const json = await res.json().catch(() => null);
    if (res.ok && json && Array.isArray(json.coins) && json.coins.length) {
      return json;
    }
    workerError = new Error(json?.error || `Worker HTTP ${res.status}`);
  } catch (err) {
    workerError = err;
  }

  try {
    return exchange === 'okx'
      ? await fetchDirectOkx(params)
      : await fetchDirectBinance(params);
  } catch (directError) {
    throw new Error(
      `${exchange.toUpperCase()} 拉取失败（Worker: ${workerError?.message || '未启动'}；直连: ${directError?.message || '不可达'}）`
    );
  }
}

async function fetchExchangeChunked(exchange, symbolList, params, refresh) {
  const chunkSize = 25;
  if (!symbolList.length) {
    return fetchSingleExchange(exchange, params, refresh);
  }
  const chunks = [];
  for (let i = 0; i < symbolList.length; i += chunkSize) {
    chunks.push(symbolList.slice(i, i + chunkSize));
  }
  const settled = await Promise.allSettled(
    chunks.map(chunk => fetchSingleExchange(exchange, { ...params, limit: chunk.length, symbols: chunk.join(',') }, refresh))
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
  if (!allCoins.length) throw lastError || new Error(`${exchange.toUpperCase()} 拉取失败`);
  return { ...meta, coins: allCoins };
}

async function fetchFundingForExchange(exchange, coins, refresh, directHost = '') {
  const ids = coins.map(c => c.instId).filter(Boolean);
  if (!ids.length) return {};

  const chunkSize = 25;
  const funding = {};
  const paramKey = exchange === 'okx' ? 'instIds' : 'symbols';

  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const q = new URLSearchParams({ [paramKey]: chunk.join(',') });
    if (refresh) q.set('refresh', '1');
    let loaded = false;
    try {
      const res = await fetch(`/api/factors/${exchange}/funding?${q.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.funding) {
        Object.assign(funding, json.funding);
        loaded = true;
      }
    } catch { /* fallback below */ }

    if (!loaded) {
      const host = directHost || (exchange === 'okx' ? OKX_DIRECT_HOSTS[0] : BINANCE_FUTURES_HOSTS[0]);
      const batchSize = 4;
      for (let j = 0; j < chunk.length; j += batchSize) {
        const sub = chunk.slice(j, j + batchSize);
        const settled = await Promise.all(sub.map(async id => {
          try {
            const url = exchange === 'okx'
              ? `${host}/api/v5/public/funding-rate-history?instId=${encodeURIComponent(id)}&limit=100`
              : `${host}/fapi/v1/fundingRate?symbol=${encodeURIComponent(id)}&limit=100`;
            const res = await fetch(url);
            if (!res.ok) return [id, []];
            const json = await res.json();
            if (exchange === 'okx' && json?.code === '0' && Array.isArray(json.data)) {
              return [id, json.data.map(r => [r.fundingTime, r.realizedRate ?? r.fundingRate])];
            }
            if (exchange === 'binance' && Array.isArray(json)) {
              return [id, json.map(r => [String(r.fundingTime), String(r.fundingRate)])];
            }
            return [id, []];
          } catch {
            return [id, []];
          }
        }));
        for (const [id, rows] of settled) {
          if (rows.length) funding[id] = rows;
        }
        if (j + batchSize < chunk.length) await pause(120);
      }
    }
  }
  return funding;
}

function mergeExchangePayloads(okxPayload, binancePayload, {
  instType,
  limit,
  rankOrder = [],
  mcapMap = new Map(),
  okxFunding = {},
  binanceFunding = {},
}) {
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';
  const bySymbol = new Map();
  const mcapRank = new Map(rankOrder.map((sym, idx) => [sym, idx + 1]));

  const ingest = (payload, exName, fundingMap) => {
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
    }
  };

  ingest(okxPayload, 'okx', okxFunding);
  ingest(binancePayload, 'binance', binanceFunding);

  const merged = [...bySymbol.values()].map(entry => ({
    symbol: entry.symbol,
    instId: entry.instId,
    mcapRank: entry.mcapRank,
    mcapUsd: entry.mcapUsd,
    last: entry.lasts.length ? entry.lasts.reduce((a, b) => a + b, 0) / entry.lasts.length : null,
    change24h: entry.changes.length ? entry.changes.reduce((a, b) => a + b, 0) / entry.changes.length : null,
    // Average (never sum-accumulated) per-exchange 24h quote volume.
    volCcy24h: entry.vols.length ? entry.vols.reduce((a, b) => a + b, 0) / entry.vols.length : null,
    volByExchange: entry.volByExchange,
    exchanges: entry.exchanges,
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
      return { ...coin, exchanges, fundingByExchange };
    }),
  };
}

export async function loadMarketUniverse({
  assetClass = 'crypto',
  exchangeMode = 'fused',
  instType = 'SWAP',
  limit = 15,
  bars = 300,
  symbols = '',
  excludeMeme = true,
  minMarketCapUsd = 3e9,
  refresh = false,
} = {}) {
  const cls = assetClass === 'stock' ? 'stock' : 'crypto';
  const mode = ['fused', 'okx', 'binance'].includes(exchangeMode) ? exchangeMode : 'fused';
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

  const customList = parseCustomList(symbols);
  let targetSymbols = customList;
  let mcapMap = new Map();
  let mcapSource = 'custom';
  if (!customList.length) {
    if (cls === 'stock') {
      targetSymbols = STOCK_EQUITY_ORDER.slice(0, Math.min(STOCK_EQUITY_ORDER.length, clampedLimit + 10));
      mcapSource = 'stock-equity';
    } else {
      const mcap = await loadCryptoMarketCapUniverse({
        limit: Math.min(45, clampedLimit + 8),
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

  // Funding history is fetched ONLY for crypto SWAP (stock pool is strictly 5-factor AF_1118).
  let okxFunding = {};
  let binanceFunding = {};
  if (cls === 'crypto' && instType === 'SWAP') {
    const [okxF, binF] = await Promise.all([
      okxPayload ? fetchFundingForExchange('okx', okxPayload.coins, refresh, okxPayload.host) : Promise.resolve({}),
      binancePayload && !binancePayload.fallbackSpot
        ? fetchFundingForExchange('binance', binancePayload.coins, refresh, binancePayload.host)
        : Promise.resolve({}),
    ]);
    okxFunding = okxF;
    binanceFunding = binF;
  }

  const coins = mergeExchangePayloads(okxPayload, binancePayload, {
    instType,
    limit: clampedLimit,
    rankOrder: targetSymbols,
    mcapMap,
    okxFunding,
    binanceFunding,
  });

  const activeExchanges = [okxPayload && 'okx', binancePayload && 'binance'].filter(Boolean);
  const sources = [okxPayload?.source, binancePayload?.source].filter(Boolean);

  const payload = {
    assetClass: cls,
    exchangeMode: mode,
    mcapSource,
    activeExchanges,
    sources,
    warning: warnings.join(' '),
    instType,
    bar: '1Dutc',
    bars,
    fetchedAt: new Date().toISOString(),
    coins,
  };

  writeCached(params, payload);
  return hydrateCachedPayload({ ...payload, fromLocalCache: false });
}

const TIMING_CACHE_TTL_MS = 2 * 60 * 1000;
const timingMemCache = new Map();

async function fetchDirectOkxTiming(symbol, instType = 'SWAP') {
  const suffix = instType === 'SPOT' ? '-USDT' : '-USDT-SWAP';
  const instId = `${symbol}${suffix}`;
  let lastError = null;
  for (const host of OKX_DIRECT_HOSTS) {
    try {
      const fetchBar = async (id, bar) => {
        const res = await fetch(`${host}/api/v5/market/candles?instId=${encodeURIComponent(id)}&bar=${bar}&limit=60`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json?.code !== '0' || !Array.isArray(json.data)) throw new Error(json?.msg || '返回格式异常');
        return json.data.map(r => [r[0], r[1], r[2], r[3], r[4], r[5], r[8] ?? '1']);
      };
      const settled = await Promise.allSettled([
        fetchBar(instId, '4H'),
        fetchBar(instId, '1H'),
        ...(symbol !== 'BTC' ? [fetchBar('BTC-USDT-SWAP', '4H')] : []),
      ]);
      const candles4h = settled[0]?.status === 'fulfilled' ? settled[0].value : [];
      const candles1h = settled[1]?.status === 'fulfilled' ? settled[1].value : [];
      const btcCandles4h = settled[2]?.status === 'fulfilled' ? settled[2].value : [];
      if (!candles4h.length && !candles1h.length) {
        const err = new Error(`OKX 未找到 ${instId}`);
        err.notFound = true;
        throw err;
      }
      return {
        symbol,
        instId,
        fetchedAt: new Date().toISOString(),
        candles4h,
        candles1h,
        btcCandles4h,
      };
    } catch (err) {
      lastError = err;
      if (err?.notFound) break;
    }
  }
  throw lastError || new Error('无法拉取 OKX 4H/1H 择时行情');
}

/**
 * Load lightweight single-symbol 4H + 1H candles (plus BTC 4H) via Worker or direct OKX fallback,
 * returning computed 4H position & 1H trigger metrics.
 */
export async function loadSymbolEntryTiming(rawSymbol, { instType = 'SWAP', refresh = false } = {}) {
  const symbol = String(rawSymbol || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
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
    if (res.ok && json && (json.candles4h?.length || json.candles1h?.length)) {
      payload = json;
    } else if (res.status === 404 && json?.notFound) {
      return null;
    }
  } catch { /* fallback to direct OKX */ }

  if (!payload) {
    payload = await fetchDirectOkxTiming(symbol, instType);
  }

  const timing = computeEntryTiming({
    symbol: payload.symbol || symbol,
    instId: payload.instId || `${symbol}${instType === 'SPOT' ? '-USDT' : '-USDT-SWAP'}`,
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
