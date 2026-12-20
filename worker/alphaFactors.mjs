// Standalone Cloudflare Worker handlers for OKX + Binance public 1D (UTC) market candles
// powering the AF_1118 5-factor dual-exchange module.

const OKX_HOSTS = ['https://www.okx.com', 'https://aws.okx.com'];
const BINANCE_FUTURES_HOSTS = ['https://fapi.binance.com', 'https://fapi1.binance.com', 'https://fapi2.binance.com'];
const BINANCE_SPOT_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const STABLE_BASES = new Set([
  'USDT', 'USDC', 'FDUSD', 'DAI', 'TUSD', 'USDE', 'PYUSD', 'USDG', 'EUR', 'EURT', 'BUSD', 'USDP', 'RLUSD',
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

// ---------- OKX (1Dutc) ----------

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

function selectOkxTickers(tickers, instType, limit, customSymbols) {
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
    if (!STABLE_BASES.has(base)) candidates.push(item);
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
        // Compact tuple: [ts, open, high, low, close, vol, confirm]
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
  const limit = Math.max(5, Math.min(36, Math.round(Number(url.searchParams.get('limit')) || 30)));
  const bars = Math.max(90, Math.min(300, Math.round(Number(url.searchParams.get('bars')) || 300)));
  const refresh = url.searchParams.get('refresh') === '1';
  const customSymbols = parseCustomSymbols(url.searchParams.get('symbols'));

  const cacheKeyUrl = new URL(url.origin + url.pathname);
  cacheKeyUrl.searchParams.set('instType', instType);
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
    } catch { /* Ignore cache lookup failure */ }
  }

  try {
    const { data: tickers, hostIndex } = await fetchOkxJson(`/api/v5/market/tickers?instType=${instType}`);
    const targets = selectOkxTickers(tickers, instType, limit, customSymbols);
    if (!targets.length) return reply({ error: '未在 OKX 找到匹配的 USDT 交易对。' }, 404);

    const coins = await fetchOkxCandlesBatched(targets, bars, hostIndex);
    if (!coins.length) return reply({ error: 'OKX 日线 K 线拉取失败，请稍后重试。' }, 502);

    const response = reply({
      exchange: 'okx',
      source: 'okx-worker',
      instType,
      bar: '1Dutc',
      bars,
      fetchedAt: new Date().toISOString(),
      requestedCount: targets.length,
      coins,
    });

    if (cache) {
      try { await cache.put(cacheKey, response.clone()); } catch { /* Ignore cache write error */ }
    }
    return response;
  } catch (err) {
    return reply({ error: `OKX 行情获取失败：${err?.message || '请稍后重试'}` }, 502);
  }
}

// ---------- Binance (1d UTC) ----------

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
  if (multMatch) {
    return { base: multMatch[2], scale: Number(multMatch[1]) };
  }
  return { base: rawBase, scale: 1 };
}

function selectBinanceTickers(tickers, limit, customSymbols) {
  const byBase = new Map();
  const candidates = [];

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
    if (!STABLE_BASES.has(base)) candidates.push(item);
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

  // Deduplicate by base symbol keeping highest quoteVolume pair.
  const deduped = [...byBase.values()].filter(item => !STABLE_BASES.has(item.symbol));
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
        // Compact tuple: [openTime, open, high, low, close, volume, confirm]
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
  const limit = Math.max(5, Math.min(36, Math.round(Number(url.searchParams.get('limit')) || 30)));
  const bars = Math.max(90, Math.min(300, Math.round(Number(url.searchParams.get('bars')) || 300)));
  const refresh = url.searchParams.get('refresh') === '1';
  const customSymbols = parseCustomSymbols(url.searchParams.get('symbols'));

  const cacheKeyUrl = new URL(url.origin + url.pathname);
  cacheKeyUrl.searchParams.set('instType', instType);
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
    } catch { /* Ignore cache lookup failure */ }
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
        // Fallback to Binance global data-api spot endpoint if futures host is geo-blocked (HTTP 451).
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

    const targets = selectBinanceTickers(tickers, limit, customSymbols);
    if (!targets.length) return reply({ error: '未在 Binance 找到匹配的 USDT 交易对。' }, 404);

    const coins = await fetchBinanceCandlesBatched(targets, bars, usedHost, isFutures);
    if (!coins.length) return reply({ error: 'Binance 日线 K 线拉取失败，请稍后重试。' }, 502);

    const response = reply({
      exchange: 'binance',
      source: 'binance-worker',
      instType: isFutures ? 'SWAP' : 'SPOT',
      fallbackSpot,
      bar: '1d',
      bars,
      fetchedAt: new Date().toISOString(),
      requestedCount: targets.length,
      coins,
    });

    if (cache) {
      try { await cache.put(cacheKey, response.clone()); } catch { /* Ignore cache write error */ }
    }
    return response;
  } catch (err) {
    return reply({ error: `Binance 行情获取失败：${err?.message || '请稍后重试'}` }, 502);
  }
}
