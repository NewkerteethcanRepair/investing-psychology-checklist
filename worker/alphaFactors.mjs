// Standalone Cloudflare Worker handler for fetching OKX public market candles
// to power the AF_1118 5-factor live leaderboard module.

const OKX_HOSTS = ['https://www.okx.com', 'https://aws.okx.com'];
const ALLOWED_BARS = new Set(['1Dutc', '4H', '1H']);
const STABLE_BASES = new Set(['USDT', 'USDC', 'FDUSD', 'DAI', 'TUSD', 'USDE', 'PYUSD', 'USDG', 'EUR', 'EURT']);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const reply = (body, status = 200, extraHeaders = {}) => Response.json(body, {
  status,
  headers: {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': status === 200 ? 'public, max-age=300' : 'no-store',
    ...extraHeaders,
  },
});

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

function normalizeSymbol(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

function toInstId(symbol, instType) {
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

function selectTickers(tickers, instType, limit, customSymbols) {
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
      const instId = toInstId(raw, instType);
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

async function fetchCandlesBatched(targets, bar, bars, preferredHostIndex) {
  const results = [];
  const batchSize = 6;
  let hostIndex = preferredHostIndex;

  for (let i = 0; i < targets.length; i += batchSize) {
    const slice = targets.slice(i, i + batchSize);
    const settled = await Promise.all(slice.map(async target => {
      try {
        const path = `/api/v5/market/candles?instId=${encodeURIComponent(target.instId)}&bar=${encodeURIComponent(bar)}&limit=${bars}`;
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

async function fetchFundingBatched(instIds, limitPerCoin = 100) {
  const funding = {};
  const batchSize = 6;
  let hostIndex = 0;

  for (let i = 0; i < instIds.length; i += batchSize) {
    const slice = instIds.slice(i, i + batchSize);
    const settled = await Promise.all(slice.map(async instId => {
      try {
        const path = `/api/v5/public/funding-rate-history?instId=${encodeURIComponent(instId)}&limit=${limitPerCoin}`;
        const { data, hostIndex: usedHost } = await fetchOkxJson(path, hostIndex);
        hostIndex = usedHost;
        // Compact tuple: [fundingTime, realizedRate]
        const compact = data.map(r => [r.fundingTime, r.realizedRate ?? r.fundingRate]);
        return [instId, compact];
      } catch {
        return [instId, []];
      }
    }));
    for (const [instId, list] of settled) {
      if (list.length) funding[instId] = list;
    }
    if (i + batchSize < instIds.length) await sleep(80);
  }

  return funding;
}

export async function handleAlphaFunding(request) {
  if (request.method !== 'GET') {
    return reply({ error: '仅支持 GET 请求。' }, 405);
  }

  const url = new URL(request.url);
  const rawIds = (url.searchParams.get('instIds') || '')
    .split(',')
    .map(normalizeSymbol)
    .filter(id => id.endsWith('-USDT-SWAP'));
  const instIds = [...new Set(rawIds)].slice(0, 36);
  const refresh = url.searchParams.get('refresh') === '1';

  if (!instIds.length) {
    return reply({ funding: {}, fetchedAt: new Date().toISOString() });
  }

  const cacheKeyUrl = new URL(url.origin + url.pathname);
  cacheKeyUrl.searchParams.set('instIds', [...instIds].sort().join(','));
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;

  if (cache && !refresh) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch {
      // Ignore cache lookup failure
    }
  }

  try {
    const funding = await fetchFundingBatched(instIds, 100);
    const response = reply({
      source: 'okx-worker',
      fetchedAt: new Date().toISOString(),
      funding,
    }, 200, { 'Cache-Control': 'public, max-age=600' });

    if (cache) {
      try {
        await cache.put(cacheKey, response.clone());
      } catch {
        // Ignore cache write error
      }
    }
    return response;
  } catch (err) {
    return reply({ error: `OKX 资金费率拉取失败：${err?.message || '请稍后重试'}` }, 502);
  }
}

export async function handleAlphaFactors(request) {
  if (request.method !== 'GET') {
    return reply({ error: '仅支持 GET 请求。' }, 405);
  }

  const url = new URL(request.url);
  const instType = url.searchParams.get('instType') === 'SPOT' ? 'SPOT' : 'SWAP';
  const rawBar = url.searchParams.get('bar') || '1Dutc';
  const bar = ALLOWED_BARS.has(rawBar) ? rawBar : '1Dutc';
  const limit = Math.max(5, Math.min(36, Math.round(Number(url.searchParams.get('limit')) || 30)));
  const bars = Math.max(90, Math.min(200, Math.round(Number(url.searchParams.get('bars')) || 150)));
  const refresh = url.searchParams.get('refresh') === '1';
  const symbolsParam = url.searchParams.get('symbols') || '';
  const customSymbols = symbolsParam
    .split(/[\s,，、;；]+/)
    .map(normalizeSymbol)
    .filter(Boolean);

  // Edge cache check (Cloudflare Workers Cache API)
  const cacheKeyUrl = new URL(url.origin + url.pathname);
  cacheKeyUrl.searchParams.set('instType', instType);
  cacheKeyUrl.searchParams.set('bar', bar);
  cacheKeyUrl.searchParams.set('limit', String(limit));
  cacheKeyUrl.searchParams.set('bars', String(bars));
  if (customSymbols.length) cacheKeyUrl.searchParams.set('symbols', customSymbols.join(','));
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;

  if (cache && !refresh) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch {
      // Ignore cache lookup failure
    }
  }

  try {
    const { data: tickers, hostIndex } = await fetchOkxJson(`/api/v5/market/tickers?instType=${instType}`);
    const targets = selectTickers(tickers, instType, limit, customSymbols);
    if (!targets.length) {
      return reply({ error: '未在 OKX 找到匹配的 USDT 交易对，请检查币种名称。' }, 404);
    }

    const coins = await fetchCandlesBatched(targets, bar, bars, hostIndex);
    if (!coins.length) {
      return reply({ error: 'OKX K 线拉取失败，请稍后重试。' }, 502);
    }

    const response = reply({
      source: 'okx-worker',
      instType,
      bar,
      bars,
      fetchedAt: new Date().toISOString(),
      requestedCount: targets.length,
      coins,
    });

    if (cache) {
      try {
        await cache.put(cacheKey, response.clone());
      } catch {
        // Ignore cache write error
      }
    }
    return response;
  } catch (err) {
    return reply({ error: `OKX 行情获取失败：${err?.message || '请稍后重试'}` }, 502);
  }
}
