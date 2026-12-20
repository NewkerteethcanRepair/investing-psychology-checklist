// Standalone dual-exchange (OKX + Binance) 1D UTC market data loader
// for the AF_1118 5-factor module.
// Uses Worker routes (/api/factors/okx & /api/factors/binance) first,
// falling back to direct public exchange REST endpoints when local Worker is offline.

import { parseBinanceCandles, parseOkxCandles } from './factors.mjs';

const CACHE_PREFIX = 'alpha-factors:dual:v4:';
const CACHE_TTL_MS = 10 * 60 * 1000;
const OKX_DIRECT_HOSTS = ['https://www.okx.com', 'https://aws.okx.com'];
const BINANCE_FUTURES_HOSTS = ['https://fapi.binance.com', 'https://fapi1.binance.com'];
const BINANCE_SPOT_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const STABLE_BASES = new Set([
  'USDT', 'USDC', 'FDUSD', 'DAI', 'TUSD', 'USDE', 'PYUSD', 'USDG', 'EUR', 'EURT', 'BUSD', 'USDP', 'RLUSD',
]);

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function cacheKey({ exchangeMode, instType, limit, bars, symbols }) {
  return `${CACHE_PREFIX}${exchangeMode}:${instType}:1D:${limit}:${bars}:${(symbols || '').trim().toUpperCase()}`;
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

function writeCached(params, payload) {
  try {
    localStorage.setItem(cacheKey(params), JSON.stringify(payload));
  } catch {
    // Ignore localStorage quota errors
  }
}

function parseCustomList(symbols) {
  return String(symbols || '')
    .split(/[\s,，、;；]+/)
    .map(s => s.trim().toUpperCase().replace(/[^A-Z0-9-]/g, ''))
    .filter(Boolean);
}

async function fetchDirectOkx({ instType, limit, bars, symbols }) {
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
    if (!STABLE_BASES.has(base)) pool.push(row);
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
  return { exchange: 'okx', source: 'okx-direct', instType, coins };
}

function normalizeBinancePair(pair) {
  if (!pair.endsWith('USDT') || pair.includes('_')) return null;
  const rawBase = pair.slice(0, -4);
  if (!rawBase) return null;
  const multMatch = rawBase.match(/^(1000|1000000)([A-Z][A-Z0-9]*)$/);
  if (multMatch) return { base: multMatch[2], scale: Number(multMatch[1]) };
  return { base: rawBase, scale: 1 };
}

async function fetchDirectBinance({ instType, limit, bars, symbols }) {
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
      .filter(r => !STABLE_BASES.has(r.symbol))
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
  return { exchange: 'binance', source: 'binance-direct', instType: isFutures ? 'SWAP' : 'SPOT', fallbackSpot, coins };
}

async function fetchSingleExchange(exchange, params, refresh) {
  const query = new URLSearchParams({
    instType: params.instType,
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

function mergeExchangePayloads(okxPayload, binancePayload, { instType, limit }) {
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';
  const bySymbol = new Map();

  const ingest = (payload, exName) => {
    if (!payload?.coins) return;
    for (const coin of payload.coins) {
      const symbol = coin.symbol || String(coin.instId || '').split('-')[0];
      if (!symbol) continue;
      if (!bySymbol.has(symbol)) {
        bySymbol.set(symbol, {
          symbol,
          instId: `${symbol}${suffix}`,
          lasts: [],
          changes: [],
          volCcy24h: 0,
          exchanges: {},
        });
      }
      const entry = bySymbol.get(symbol);
      if (Number.isFinite(Number(coin.last))) entry.lasts.push(Number(coin.last));
      if (Number.isFinite(Number(coin.change24h))) entry.changes.push(Number(coin.change24h));
      if (Number.isFinite(Number(coin.volCcy24h))) entry.volCcy24h += Number(coin.volCcy24h);
      entry.exchanges[exName] = coin.candles;
    }
  };

  ingest(okxPayload, 'okx');
  ingest(binancePayload, 'binance');

  const merged = [...bySymbol.values()].map(entry => ({
    symbol: entry.symbol,
    instId: entry.instId,
    last: entry.lasts.length ? entry.lasts.reduce((a, b) => a + b, 0) / entry.lasts.length : null,
    change24h: entry.changes.length ? entry.changes.reduce((a, b) => a + b, 0) / entry.changes.length : null,
    volCcy24h: entry.volCcy24h,
    exchanges: entry.exchanges,
  }));

  // Prioritize dual-exchange coins first, then sort by combined 24h volume.
  merged.sort((a, b) => {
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
      return { ...coin, exchanges };
    }),
  };
}

export async function loadMarketUniverse({
  exchangeMode = 'fused',
  instType = 'SWAP',
  limit = 30,
  bars = 300,
  symbols = '',
  refresh = false,
} = {}) {
  const mode = ['fused', 'okx', 'binance'].includes(exchangeMode) ? exchangeMode : 'fused';
  const params = { exchangeMode: mode, instType, limit, bars, symbols };

  if (!refresh) {
    const cached = readCached(params);
    if (cached) return hydrateCachedPayload({ ...cached, fromLocalCache: true });
  }

  // In fused mode, request a slightly wider slice per exchange (up to 36) so the dual-exchange intersection is rich.
  const fetchLimit = mode === 'fused' ? Math.min(36, Math.max(limit, Math.round(limit * 1.2))) : limit;
  const fetchParams = { instType, limit: fetchLimit, bars, symbols };

  let okxPayload = null;
  let binancePayload = null;
  const warnings = [];

  if (mode === 'fused') {
    const [okxRes, binRes] = await Promise.allSettled([
      fetchSingleExchange('okx', fetchParams, refresh),
      fetchSingleExchange('binance', fetchParams, refresh),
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
    okxPayload = await fetchSingleExchange('okx', fetchParams, refresh);
  } else {
    binancePayload = await fetchSingleExchange('binance', fetchParams, refresh);
    if (binancePayload?.fallbackSpot) {
      warnings.push('Binance 合约接口当前地区受限，已自动回退使用 Binance 全球现货日线。');
    }
  }

  const coins = mergeExchangePayloads(okxPayload, binancePayload, { instType, limit });
  const activeExchanges = [okxPayload && 'okx', binancePayload && 'binance'].filter(Boolean);
  const sources = [okxPayload?.source, binancePayload?.source].filter(Boolean);

  const payload = {
    exchangeMode: mode,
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
