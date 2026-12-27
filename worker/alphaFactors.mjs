// Thin Cloudflare Worker HTTP + Cache adapter delegating all exchange logic
// to the shared deep Market Exchange Adapter (`src/modules/alpha-factors/marketExchange.mjs`).

import {
  createMarketExchange,
  normalizeSymbol,
  parseCustomSymbols,
  toOkxInstId,
} from '../src/modules/alpha-factors/marketExchange.mjs';

const exchange = createMarketExchange({
  headers: { Accept: 'application/json', 'User-Agent': 'alpha-factors-panel/1.0' },
});

const reply = (body, status = 200, extraHeaders = {}) => Response.json(body, {
  status,
  headers: {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': status === 200 ? 'public, max-age=300' : 'no-store',
    ...extraHeaders,
  },
});

async function withWorkerCache(cacheUrl, refresh, buildResponse) {
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;
  if (cache && !refresh) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch { /* ignore */ }
  }
  const response = await buildResponse();
  const cacheCtl = response.headers.get('Cache-Control') || '';
  if (cache && response.status === 200 && !cacheCtl.includes('no-store')) {
    try { await cache.put(cacheKey, response.clone()); } catch { /* ignore */ }
  }
  return response;
}

function parseUniverseQuery(request) {
  const url = new URL(request.url);
  return {
    url,
    instType: url.searchParams.get('instType') === 'SPOT' ? 'SPOT' : 'SWAP',
    assetClass: url.searchParams.get('assetClass') === 'stock' ? 'stock' : 'crypto',
    limit: Math.max(1, Math.min(36, Math.round(Number(url.searchParams.get('limit')) || 30))),
    bars: Math.max(3, Math.min(300, Math.round(Number(url.searchParams.get('bars')) || 300))),
    refresh: url.searchParams.get('refresh') === '1',
    customSymbols: parseCustomSymbols(url.searchParams.get('symbols')),
  };
}

function parseRawList(param) {
  return String(param || '')
    .split(/[\s,，、;；]+/)
    .map(s => s.trim().toUpperCase().replace(/[^A-Z0-9-]/g, ''))
    .filter(Boolean);
}

export async function handleAlphaFactors(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const { url, instType, assetClass, limit, bars, refresh, customSymbols } = parseUniverseQuery(request);
  const cacheUrl = new URL(url.origin + url.pathname);
  cacheUrl.searchParams.set('instType', instType);
  cacheUrl.searchParams.set('assetClass', assetClass);
  cacheUrl.searchParams.set('bar', '1Dutc');
  cacheUrl.searchParams.set('limit', String(limit));
  cacheUrl.searchParams.set('bars', String(bars));
  if (customSymbols.length) cacheUrl.searchParams.set('symbols', customSymbols.join(','));

  return withWorkerCache(cacheUrl, refresh, async () => {
    try {
      const payload = await exchange.fetchOkxUniverse({ instType, assetClass, limit, bars, customSymbols });
      const partial = Number.isFinite(payload.requestedCount) && payload.coins.length < payload.requestedCount;
      return reply(
        { ...payload, partial, source: 'okx-worker' },
        200,
        partial ? { 'Cache-Control': 'no-store' } : {},
      );
    } catch (err) {
      return reply({ error: `OKX 行情获取失败：${err?.message || '请稍后重试'}` }, err?.status || 502);
    }
  });
}

export async function handleOkxFunding(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const url = new URL(request.url);
  const instIds = [...new Set(parseRawList(url.searchParams.get('instIds')).filter(id => id.endsWith('-USDT-SWAP')))].slice(0, 36);
  const refresh = url.searchParams.get('refresh') === '1';
  const pages = Math.max(1, Math.min(3, Math.round(Number(url.searchParams.get('pages')) || 3)));
  const limit = Math.max(10, Math.min(100, Math.round(Number(url.searchParams.get('limit')) || 100)));
  if (!instIds.length) return reply({ funding: {}, fetchedAt: new Date().toISOString() });

  const cacheUrl = new URL(url.origin + url.pathname);
  cacheUrl.searchParams.set('instIds', [...instIds].sort().join(','));
  cacheUrl.searchParams.set('pages', String(pages));
  cacheUrl.searchParams.set('limit', String(limit));

  return withWorkerCache(cacheUrl, refresh, async () => {
    try {
      const funding = await exchange.fetchOkxFunding(instIds, { pages, limit });
      return reply({ exchange: 'okx', fetchedAt: new Date().toISOString(), funding }, 200, { 'Cache-Control': 'public, max-age=600' });
    } catch (err) {
      return reply({ error: `OKX 资金费率拉取失败：${err?.message || '请稍后重试'}` }, 502);
    }
  });
}

export async function handleOkxDerivatives(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const url = new URL(request.url);
  const instIds = [...new Set(parseRawList(url.searchParams.get('instIds')).filter(id => id.endsWith('-USDT-SWAP')))].slice(0, 30);
  const refresh = url.searchParams.get('refresh') === '1';
  const pages = Math.max(1, Math.min(2, Math.round(Number(url.searchParams.get('pages')) || 2)));
  const limit = Math.max(5, Math.min(100, Math.round(Number(url.searchParams.get('limit')) || 100)));
  if (!instIds.length) return reply({ derivatives: {}, fetchedAt: new Date().toISOString() });

  const cacheUrl = new URL(url.origin + url.pathname);
  cacheUrl.searchParams.set('instIds', [...instIds].sort().join(','));
  cacheUrl.searchParams.set('pages', String(pages));
  cacheUrl.searchParams.set('limit', String(limit));

  return withWorkerCache(cacheUrl, refresh, async () => {
    try {
      const derivatives = await exchange.fetchOkxDerivatives(instIds, { pages, limit });
      return reply({ exchange: 'okx', fetchedAt: new Date().toISOString(), derivatives }, 200, { 'Cache-Control': 'public, max-age=600' });
    } catch (err) {
      return reply({ error: `OKX 衍生品指标拉取失败：${err?.message || '请稍后重试'}` }, 502);
    }
  });
}

export async function handleOkxTiming(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const url = new URL(request.url);
  const instType = url.searchParams.get('instType') === 'SPOT' ? 'SPOT' : 'SWAP';
  const rawSymbol = url.searchParams.get('symbol') || url.searchParams.get('instId');
  const instId = toOkxInstId(rawSymbol, instType);
  const refresh = url.searchParams.get('refresh') === '1';
  if (!instId) return reply({ error: '请提供有效的 OKX 标的代码（如 HYPE 或 ETH）。' }, 400);

  const cacheUrl = new URL(url.origin + url.pathname);
  cacheUrl.searchParams.set('instId', instId);

  return withWorkerCache(cacheUrl, refresh, async () => {
    try {
      const payload = await exchange.fetchEntryTiming(rawSymbol, { instType });
      const source = payload.exchange === 'binance' ? 'binance-worker' : 'okx-worker';
      return reply({ ...payload, available: true, source }, 200, { 'Cache-Control': 'public, max-age=60' });
    } catch (err) {
      if (err?.notFound) {
        return reply({
          available: false,
          notFound: true,
          symbol: instId.split('-')[0],
          instId,
          fetchedAt: new Date().toISOString(),
        }, 200, { 'Cache-Control': 'public, max-age=300' });
      }
      return reply({ error: `4H/1H 择时数据获取失败：${err?.message || '请稍后重试'}` }, err?.status || 502);
    }
  });
}

export async function handleBinanceFactors(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const { url, instType, assetClass, limit, bars, refresh, customSymbols } = parseUniverseQuery(request);
  const cacheUrl = new URL(url.origin + url.pathname);
  cacheUrl.searchParams.set('instType', instType);
  cacheUrl.searchParams.set('assetClass', assetClass);
  cacheUrl.searchParams.set('bar', '1d');
  cacheUrl.searchParams.set('limit', String(limit));
  cacheUrl.searchParams.set('bars', String(bars));
  if (customSymbols.length) cacheUrl.searchParams.set('symbols', customSymbols.join(','));

  return withWorkerCache(cacheUrl, refresh, async () => {
    try {
      const payload = await exchange.fetchBinanceUniverse({ instType, assetClass, limit, bars, customSymbols });
      return reply({ ...payload, source: 'binance-worker' });
    } catch (err) {
      return reply({ error: `Binance 行情获取失败：${err?.message || '请稍后重试'}` }, err?.status || 502);
    }
  });
}

export async function handleBinanceTiming(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const url = new URL(request.url);
  const instType = url.searchParams.get('instType') === 'SPOT' ? 'SPOT' : 'SWAP';
  const rawSymbol = url.searchParams.get('symbol') || url.searchParams.get('instId');
  const symbol = normalizeSymbol(rawSymbol);
  const refresh = url.searchParams.get('refresh') === '1';
  if (!symbol) return reply({ error: '请提供有效的币安标的代码（如 BTC 或 NVDA）。' }, 400);

  const pair = `${symbol}USDT`;
  const cacheUrl = new URL(url.origin + url.pathname);
  cacheUrl.searchParams.set('symbol', pair);
  cacheUrl.searchParams.set('instType', instType);

  return withWorkerCache(cacheUrl, refresh, async () => {
    try {
      const payload = await exchange.fetchBinanceTiming(symbol, { instType });
      return reply({ ...payload, available: true, source: 'binance-worker' }, 200, { 'Cache-Control': 'public, max-age=60' });
    } catch (err) {
      if (err?.notFound) {
        return reply({
          available: false,
          notFound: true,
          symbol,
          instId: pair,
          fetchedAt: new Date().toISOString(),
        }, 200, { 'Cache-Control': 'public, max-age=300' });
      }
      return reply({ error: `Binance 4H/1H 择时数据获取失败：${err?.message || '请稍后重试'}` }, err?.status || 502);
    }
  });
}

export async function handleBinanceFunding(request) {
  if (request.method !== 'GET') return reply({ error: '仅支持 GET 请求。' }, 405);
  const url = new URL(request.url);
  const pairs = [...new Set(parseRawList(url.searchParams.get('symbols')).filter(s => s.endsWith('USDT')))].slice(0, 36);
  const refresh = url.searchParams.get('refresh') === '1';
  const limit = Math.max(10, Math.min(500, Math.round(Number(url.searchParams.get('limit')) || 500)));
  if (!pairs.length) return reply({ funding: {}, fetchedAt: new Date().toISOString() });

  const cacheUrl = new URL(url.origin + url.pathname);
  cacheUrl.searchParams.set('symbols', [...pairs].sort().join(','));
  cacheUrl.searchParams.set('limit', String(limit));

  return withWorkerCache(cacheUrl, refresh, async () => {
    try {
      const funding = await exchange.fetchBinanceFunding(pairs, { limit });
      return reply({ exchange: 'binance', fetchedAt: new Date().toISOString(), funding }, 200, { 'Cache-Control': 'public, max-age=600' });
    } catch (err) {
      return reply({ error: `Binance 资金费率拉取失败：${err?.message || '请稍后重试'}` }, 502);
    }
  });
}
