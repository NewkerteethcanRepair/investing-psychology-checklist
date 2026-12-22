// Standalone Cloudflare Worker handlers for OKX + Binance public 1D (UTC) candles & funding history,
// cleanly separating crypto assets from tokenized stock/equity perpetuals.

const OKX_HOSTS = ['https://www.okx.com', 'https://aws.okx.com'];
const BINANCE_FUTURES_HOSTS = ['https://fapi.binance.com', 'https://fapi1.binance.com', 'https://fapi2.binance.com'];
const BINANCE_SPOT_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

const STABLE_BASES = new Set([
  'USDT', 'USDC', 'FDUSD', 'DAI', 'TUSD', 'USDE', 'PYUSD', 'USDG', 'EUR', 'EURT', 'BUSD', 'USDP', 'RLUSD', 'WBTC', 'STETH', 'WETH', 'WEETH', 'WSTETH',
]);

// Known tokenized stock / equity / index / TradFi contracts listed on OKX & Binance SWAP.
const STOCK_EQUITY_LIST = [
  'NVDA', 'AAPL', 'MSFT', 'AMZN', 'GOOG', 'GOOGL', 'META', 'TSLA', 'AVGO', 'TSM',
  'NFLX', 'AMD', 'ORCL', 'PLTR', 'MU', 'INTC', 'COIN', 'MSTR', 'HOOD', 'CRCL',
  'ARM', 'SMCI', 'BABA', 'PDD', 'JD', 'NIO', 'SPY', 'QQQ', 'SPX', 'NDX',
  'ANTHROPIC', 'OPENAI', 'SPACEX', 'GME', 'AMC', 'UBER', 'DIS', 'JPM', 'WMT', 'COST',
  'MCD', 'KO', 'RIOT', 'MARA', 'CLSK', 'SNAP',
];
const STOCK_EQUITY_SET = new Set(STOCK_EQUITY_LIST);
const COMMODITY_SET = new Set(['XAU', 'XAG', 'PAXG', 'XAUT', 'WTI', 'USO', 'GLD', 'SLV', 'OIL']);
const MEME_BASES = new Set([
  'SHIB', 'DOGE', 'PEPE', 'WIF', 'BONK', 'FLOKI', 'TRUMP', 'MELANIA', 'PENGU',
  'FARTCOIN', 'PNUT', 'POPCAT', 'BRETT', 'MOG', 'MEW', 'NEIRO', 'TURBO', 'MEME',
  'BOME', 'PEOPLE', 'BABYDOGE', 'NOT', 'DOGS', 'ACT', 'GOAT', 'MOODENG', 'CHILLGUY',
  'LUNC', 'USTC', 'CAT', 'NEIROETH', 'SATS', 'RATS', 'ORDI',
]);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const reply = (body, status = 200, extraHeaders = {}) => Response.json(body, {
  status,
  headers: {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': status === 200 ? 'public, max-age=300' : 'no-store',
    ...extraHeaders,
  },
});

function normalizeSymbol(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

function parseCustomSymbols(param) {
  return String(param || '')
    .split(/[\s,，、;；]+/)
    .map(normalizeSymbol)
    .filter(Boolean);
}

function matchesAssetClass(base, assetClass, excludeMeme = true) {
  if (STABLE_BASES.has(base)) return false;
  if (assetClass === 'stock') return STOCK_EQUITY_SET.has(base);
  if (excludeMeme && MEME_BASES.has(base)) return false;
  return !STOCK_EQUITY_SET.has(base) && !COMMODITY_SET.has(base);
}

// ---------- OKX (1Dutc + Funding History) ----------

async function fetchOkxJson(path, preferredHostIndex = 0) {
  const order = preferredHostIndex === 0 ? [0, 1] : [1, 0];
  let lastError = null;
  for (const hostIndex of order) {
    const url = OKX_HOSTS[hostIndex] + path;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'alpha-factors-panel/1.0' },
        });
        if (res.status === 429 && attempt === 0) {
          await sleep(250);
          continue;
        }
        if (!res.ok) {
          lastError = new Error(`OKX HTTP ${res.status}`);
          break;
        }
        const json = await res.json();
        if (json?.code !== '0' || !Array.isArray(json.data)) {
          lastError = new Error(json?.msg || 'OKX 返回数据异常');
          break;
        }
        return { data: json.data, hostIndex };
      } catch (err) {
        lastError = err;
        break;
      }
    }
  }
  throw lastError || new Error('无法连接 OKX 公开行情接口');
}

function toOkxInstId(symbol, instType) {
  const clean = normalizeSymbol(symbol);
  if (!clean) return '';
  if (instType === 'SWAP') {
    if (clean.endsWith('-USDT-SWAP')) return clean;
    const base = clean.replace(/-USDT$/, '').replace(/USDT$/, '');
    return base ? `${base}-USDT-SWAP` : '';
  }
  if (clean.endsWith('-USDT')) return clean;
  const base = clean.replace(/-USDT-SWAP$/, '').replace(/USDT$/, '');
  return base ? `${base}-USDT` : '';
}

function selectOkxTickers(tickers, instType, assetClass, limit, customSymbols) {
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';
  const byInstId = new Map();
  const candidates = [];

  for (const t of tickers) {
    const instId = String(t.instId || '');
    if (!instId.endsWith(suffix)) continue;
    const base = instId.slice(0, instId.indexOf('-'));
    const last = Number(t.last);
    const open24h = Number(t.open24h);
    const volCcy = Number(t.volCcy24h);
    if (!Number.isFinite(last) || last <= 0) continue;
    const quoteVol24h = instType === 'SWAP'
      ? (Number.isFinite(volCcy) ? volCcy * last : 0)
      : (Number.isFinite(volCcy) ? volCcy : 0);
    const change24h = Number.isFinite(open24h) && open24h > 0 ? last / open24h - 1 : null;
    const item = { instId, symbol: base, last, volCcy24h: quoteVol24h, change24h };
    byInstId.set(instId, item);
    if (matchesAssetClass(base, assetClass)) candidates.push(item);
  }

  if (customSymbols.length) {
    const picked = [];
    const seen = new Set();
    for (const raw of customSymbols) {
      const instId = toOkxInstId(raw, instType);
      if (!instId || seen.has(instId)) continue;
      seen.add(instId);
      const found = byInstId.get(instId);
      if (found) picked.push(found);
    }
    return picked.slice(0, limit);
  }

  if (assetClass === 'stock') {
    const rank = new Map(STOCK_EQUITY_LIST.map((s, idx) => [s, idx]));
    return candidates
      .sort((a, b) => (rank.get(a.symbol) ?? 999) - (rank.get(b.symbol) ?? 999))
      .slice(0, limit);
  }

  return candidates
    .sort((a, b) => (b.volCcy24h || 0) - (a.volCcy24h || 0))
    .slice(0, limit);
}

async function fetchOkxCandlesBatched(targets, bars, preferredHostIndex) {
  const results = [];
  const batchSize = 6;
  let hostIndex = preferredHostIndex;

  for (let i = 0; i < targets.length; i += batchSize) {
    const slice = targets.slice(i, i + batchSize);
    const settled = await Promise.all(slice.map(async target => {
      try {
        const path = `/api/v5/market/candles?instId=${encodeURIComponent(target.instId)}&bar=1Dutc&limit=${bars}`;
        const { data, hostIndex: usedHost } = await fetchOkxJson(path, hostIndex);
        hostIndex = usedHost;
        const compact = data.map(r => [r[0], r[1], r[2], r[3], r[4], r[5], r[8] ?? '1']);
        return { ...target, candles: compact };
      } catch {
        return null;
      }
    }));
    for (const item of settled) {
      if (item && item.candles.length) results.push(item);
    }
    if (i + batchSize < targets.length) await sleep(80);
  }

  return results;
}

export async function handleAlphaFactors(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);

  const url = new URL(request.url);
  const instType = url.searchParams.get('instType') === 'SPOT' ? 'SPOT' : 'SWAP';
  const assetClass = url.searchParams.get('assetClass') === 'stock' ? 'stock' : 'crypto';
  const limit = Math.max(5, Math.min(36, Math.round(Number(url.searchParams.get('limit')) || 30)));
  const bars = Math.max(90, Math.min(300, Math.round(Number(url.searchParams.get('bars')) || 300)));
  const refresh = url.searchParams.get('refresh') === '1';
  const customSymbols = parseCustomSymbols(url.searchParams.get('symbols'));

  const cacheKeyUrl = new URL(url.origin + url.pathname);
  cacheKeyUrl.searchParams.set('instType', instType);
  cacheKeyUrl.searchParams.set('assetClass', assetClass);
  cacheKeyUrl.searchParams.set('bar', '1Dutc');
  cacheKeyUrl.searchParams.set('limit', String(limit));
  cacheKeyUrl.searchParams.set('bars', String(bars));
  if (customSymbols.length) cacheKeyUrl.searchParams.set('symbols', customSymbols.join(','));
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;

  if (cache && !refresh) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch { /* ignore */ }
  }

  try {
    const { data: tickers, hostIndex } = await fetchOkxJson(`/api/v5/market/tickers?instType=${instType}`);
    const targets = selectOkxTickers(tickers, instType, assetClass, limit, customSymbols);
    if (!targets.length) {
      return reply({ error: assetClass === 'stock' ? '未在 OKX 找到匹配的股票合约。' : '未在 OKX 找到匹配的 USDT 交易对。' }, 404);
    }

    const coins = await fetchOkxCandlesBatched(targets, bars, hostIndex);
    if (!coins.length) return reply({ error: 'OKX 日线 K 线拉取失败，请稍后重试。' }, 502);

    const response = reply({
      exchange: 'okx',
      source: 'okx-worker',
      instType,
      assetClass,
      bar: '1Dutc',
      bars,
      fetchedAt: new Date().toISOString(),
      requestedCount: targets.length,
      coins,
    });

    if (cache) {
      try { await cache.put(cacheKey, response.clone()); } catch { /* ignore */ }
    }
    return response;
  } catch (err) {
    return reply({ error: `OKX 行情获取失败：${err?.message || '请稍后重试'}` }, 502);
  }
}

export async function handleOkxFunding(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const url = new URL(request.url);
  const rawIds = parseCustomSymbols(url.searchParams.get('instIds'))
    .filter(id => id.endsWith('-USDT-SWAP'));
  const instIds = [...new Set(rawIds)].slice(0, 36);
  const refresh = url.searchParams.get('refresh') === '1';

  if (!instIds.length) return reply({ funding: {}, fetchedAt: new Date().toISOString() });

  const cacheKeyUrl = new URL(url.origin + url.pathname);
  cacheKeyUrl.searchParams.set('instIds', [...instIds].sort().join(','));
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;

  if (cache && !refresh) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch { /* ignore */ }
  }

  try {
    const funding = {};
    const batchSize = 6;
    let hostIndex = 0;
    for (let i = 0; i < instIds.length; i += batchSize) {
      const slice = instIds.slice(i, i + batchSize);
      const settled = await Promise.all(slice.map(async instId => {
        try {
          const path = `/api/v5/public/funding-rate-history?instId=${encodeURIComponent(instId)}&limit=100`;
          const { data, hostIndex: usedHost } = await fetchOkxJson(path, hostIndex);
          hostIndex = usedHost;
          return [instId, data.map(r => [r.fundingTime, r.realizedRate ?? r.fundingRate])];
        } catch {
          return [instId, []];
        }
      }));
      for (const [instId, rows] of settled) {
        if (rows.length) funding[instId] = rows;
      }
      if (i + batchSize < instIds.length) await sleep(80);
    }
    const response = reply({
      exchange: 'okx',
      fetchedAt: new Date().toISOString(),
      funding,
    }, 200, { 'Cache-Control': 'public, max-age=600' });
    if (cache) {
      try { await cache.put(cacheKey, response.clone()); } catch { /* ignore */ }
    }
    return response;
  } catch (err) {
    return reply({ error: `OKX 资金费率拉取失败：${err?.message || '请稍后重试'}` }, 502);
  }
}

export async function handleOkxTiming(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const url = new URL(request.url);
  const instType = url.searchParams.get('instType') === 'SPOT' ? 'SPOT' : 'SWAP';
  const rawSymbol = normalizeSymbol(url.searchParams.get('symbol') || url.searchParams.get('instId'));
  const instId = toOkxInstId(rawSymbol, instType);
  const refresh = url.searchParams.get('refresh') === '1';
  if (!instId) return reply({ error: '请提供有效的 OKX 标的代码（如 HYPE 或 ETH）。' }, 400);

  const symbol = instId.split('-')[0];
  const cacheKeyUrl = new URL(url.origin + url.pathname);
  cacheKeyUrl.searchParams.set('instId', instId);
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;

  if (cache && !refresh) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch { /* ignore */ }
  }

  try {
    const compact = rows => rows.map(r => [r[0], r[1], r[2], r[3], r[4], r[5], r[8] ?? '1']);
    const tasks = [
      fetchOkxJson(`/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=4H&limit=60`),
      fetchOkxJson(`/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=1H&limit=60`),
      ...(symbol !== 'BTC'
        ? [fetchOkxJson('/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=4H&limit=60')]
        : []),
    ];
    const settled = await Promise.allSettled(tasks);
    const candles4h = settled[0]?.status === 'fulfilled' ? compact(settled[0].value.data) : [];
    const candles1h = settled[1]?.status === 'fulfilled' ? compact(settled[1].value.data) : [];
    const btcCandles4h = settled[2]?.status === 'fulfilled' ? compact(settled[2].value.data) : [];

    if (!candles4h.length && !candles1h.length) {
      return reply({ error: `OKX 未找到 ${instId} 的 4H/1H 行情。`, instId, notFound: true }, 404);
    }

    const response = reply({
      exchange: 'okx',
      source: 'okx-worker',
      symbol,
      instId,
      fetchedAt: new Date().toISOString(),
      candles4h,
      candles1h,
      btcCandles4h,
    }, 200, { 'Cache-Control': 'public, max-age=60' });

    if (cache) {
      try { await cache.put(cacheKey, response.clone()); } catch { /* ignore */ }
    }
    return response;
  } catch (err) {
    return reply({ error: `OKX 4H/1H 择时数据获取失败：${err?.message || '请稍后重试'}` }, 502);
  }
}

// ---------- Binance (1d UTC + Funding History) ----------

async function fetchBinanceJson(hosts, path) {
  let lastError = null;
  for (const host of hosts) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(host + path, {
          headers: { Accept: 'application/json', 'User-Agent': 'alpha-factors-panel/1.0' },
        });
        if (res.status === 429 && attempt === 0) {
          await sleep(250);
          continue;
        }
        if (!res.ok) {
          lastError = new Error(`Binance HTTP ${res.status}`);
          break;
        }
        const json = await res.json();
        if (!Array.isArray(json)) {
          lastError = new Error(json?.msg || 'Binance 返回数据异常');
          break;
        }
        return { data: json, host };
      } catch (err) {
        lastError = err;
        break;
      }
    }
  }
  throw lastError || new Error('无法连接 Binance 公开行情接口');
}

function normalizeBinancePair(pair) {
  if (!pair.endsWith('USDT') || pair.includes('_')) return null;
  const rawBase = pair.slice(0, -4);
  if (!rawBase) return null;
  const multMatch = rawBase.match(/^(1000|1000000)([A-Z][A-Z0-9]*)$/);
  if (multMatch) return { base: multMatch[2], scale: Number(multMatch[1]) };
  return { base: rawBase, scale: 1 };
}

function selectBinanceTickers(tickers, assetClass, limit, customSymbols) {
  const byBase = new Map();

  for (const t of tickers) {
    const pair = String(t.symbol || '');
    const parsed = normalizeBinancePair(pair);
    if (!parsed) continue;
    const { base, scale } = parsed;
    const last = Number(t.lastPrice);
    const quoteVol = Number(t.quoteVolume);
    const pct = Number(t.priceChangePercent);
    if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(quoteVol) || quoteVol <= 0) continue;
    const item = {
      instId: pair,
      symbol: base,
      scale,
      last: last / scale,
      volCcy24h: quoteVol,
      change24h: Number.isFinite(pct) ? pct / 100 : null,
    };
    const existing = byBase.get(base);
    if (!existing || item.volCcy24h > existing.volCcy24h) {
      byBase.set(base, item);
    }
  }

  if (customSymbols.length) {
    const picked = [];
    const seen = new Set();
    for (const raw of customSymbols) {
      const base = raw.replace(/-USDT-SWAP$/, '').replace(/-USDT$/, '').replace(/USDT$/, '');
      if (!base || seen.has(base)) continue;
      seen.add(base);
      const found = byBase.get(base);
      if (found) picked.push(found);
    }
    return picked.slice(0, limit);
  }

  const deduped = [...byBase.values()].filter(item => matchesAssetClass(item.symbol, assetClass));
  if (assetClass === 'stock') {
    const rank = new Map(STOCK_EQUITY_LIST.map((s, idx) => [s, idx]));
    return deduped
      .sort((a, b) => (rank.get(a.symbol) ?? 999) - (rank.get(b.symbol) ?? 999))
      .slice(0, limit);
  }

  return deduped
    .sort((a, b) => (b.volCcy24h || 0) - (a.volCcy24h || 0))
    .slice(0, limit);
}

async function fetchBinanceCandlesBatched(targets, bars, host, isFutures) {
  const results = [];
  const batchSize = 6;
  const now = Date.now();
  const prefix = isFutures ? '/fapi/v1/klines' : '/api/v3/klines';

  for (let i = 0; i < targets.length; i += batchSize) {
    const slice = targets.slice(i, i + batchSize);
    const settled = await Promise.all(slice.map(async target => {
      try {
        const path = `${prefix}?symbol=${encodeURIComponent(target.instId)}&interval=1d&limit=${bars}`;
        const { data } = await fetchBinanceJson([host], path);
        const scale = target.scale || 1;
        const compact = data.map(r => {
          const closeTime = Number(r[6]);
          const confirmed = Number.isFinite(closeTime) && closeTime <= now ? '1' : '0';
          if (scale === 1) {
            return [String(r[0]), String(r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5]), confirmed];
          }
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
        return { ...target, candles: compact };
      } catch {
        return null;
      }
    }));
    for (const item of settled) {
      if (item && item.candles.length) results.push(item);
    }
    if (i + batchSize < targets.length) await sleep(80);
  }

  return results;
}

export async function handleBinanceFactors(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);

  const url = new URL(request.url);
  const instType = url.searchParams.get('instType') === 'SPOT' ? 'SPOT' : 'SWAP';
  const assetClass = url.searchParams.get('assetClass') === 'stock' ? 'stock' : 'crypto';
  const limit = Math.max(5, Math.min(36, Math.round(Number(url.searchParams.get('limit')) || 30)));
  const bars = Math.max(90, Math.min(300, Math.round(Number(url.searchParams.get('bars')) || 300)));
  const refresh = url.searchParams.get('refresh') === '1';
  const customSymbols = parseCustomSymbols(url.searchParams.get('symbols'));

  const cacheKeyUrl = new URL(url.origin + url.pathname);
  cacheKeyUrl.searchParams.set('instType', instType);
  cacheKeyUrl.searchParams.set('assetClass', assetClass);
  cacheKeyUrl.searchParams.set('bar', '1d');
  cacheKeyUrl.searchParams.set('limit', String(limit));
  cacheKeyUrl.searchParams.set('bars', String(bars));
  if (customSymbols.length) cacheKeyUrl.searchParams.set('symbols', customSymbols.join(','));
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;

  if (cache && !refresh) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch { /* ignore */ }
  }

  try {
    let isFutures = instType === 'SWAP';
    let fallbackSpot = false;
    let tickers;
    let usedHost;

    if (isFutures) {
      try {
        const res = await fetchBinanceJson(BINANCE_FUTURES_HOSTS, '/fapi/v1/ticker/24hr');
        tickers = res.data;
        usedHost = res.host;
      } catch {
        const res = await fetchBinanceJson(BINANCE_SPOT_HOSTS, '/api/v3/ticker/24hr');
        tickers = res.data;
        usedHost = res.host;
        isFutures = false;
        fallbackSpot = true;
      }
    } else {
      const res = await fetchBinanceJson(BINANCE_SPOT_HOSTS, '/api/v3/ticker/24hr');
      tickers = res.data;
      usedHost = res.host;
    }

    const targets = selectBinanceTickers(tickers, assetClass, limit, customSymbols);
    if (!targets.length) {
      return reply({ error: assetClass === 'stock' ? '未在 Binance 找到匹配的股票合约。' : '未在 Binance 找到匹配的 USDT 交易对。' }, 404);
    }

    const coins = await fetchBinanceCandlesBatched(targets, bars, usedHost, isFutures);
    if (!coins.length) return reply({ error: 'Binance 日线 K 线拉取失败，请稍后重试。' }, 502);

    const response = reply({
      exchange: 'binance',
      source: 'binance-worker',
      instType: isFutures ? 'SWAP' : 'SPOT',
      assetClass,
      fallbackSpot,
      bar: '1d',
      bars,
      fetchedAt: new Date().toISOString(),
      requestedCount: targets.length,
      coins,
    });

    if (cache) {
      try { await cache.put(cacheKey, response.clone()); } catch { /* ignore */ }
    }
    return response;
  } catch (err) {
    return reply({ error: `Binance 行情获取失败：${err?.message || '请稍后重试'}` }, 502);
  }
}

export async function handleBinanceFunding(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const url = new URL(request.url);
  const rawPairs = parseCustomSymbols(url.searchParams.get('symbols'))
    .filter(s => s.endsWith('USDT'));
  const pairs = [...new Set(rawPairs)].slice(0, 36);
  const refresh = url.searchParams.get('refresh') === '1';

  if (!pairs.length) return reply({ funding: {}, fetchedAt: new Date().toISOString() });

  const cacheKeyUrl = new URL(url.origin + url.pathname);
  cacheKeyUrl.searchParams.set('symbols', [...pairs].sort().join(','));
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;

  if (cache && !refresh) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch { /* ignore */ }
  }

  try {
    const funding = {};
    const batchSize = 6;
    for (let i = 0; i < pairs.length; i += batchSize) {
      const slice = pairs.slice(i, i + batchSize);
      const settled = await Promise.all(slice.map(async pair => {
        try {
          const { data } = await fetchBinanceJson(
            BINANCE_FUTURES_HOSTS,
            `/fapi/v1/fundingRate?symbol=${encodeURIComponent(pair)}&limit=100`
          );
          return [pair, data.map(r => [String(r.fundingTime), String(r.fundingRate)])];
        } catch {
          return [pair, []];
        }
      }));
      for (const [pair, rows] of settled) {
        if (rows.length) funding[pair] = rows;
      }
      if (i + batchSize < pairs.length) await sleep(80);
    }
    const response = reply({
      exchange: 'binance',
      fetchedAt: new Date().toISOString(),
      funding,
    }, 200, { 'Cache-Control': 'public, max-age=600' });
    if (cache) {
      try { await cache.put(cacheKey, response.clone()); } catch { /* ignore */ }
    }
    return response;
  } catch (err) {
    return reply({ error: `Binance 资金费率拉取失败：${err?.message || '请稍后重试'}` }, 502);
  }
}
