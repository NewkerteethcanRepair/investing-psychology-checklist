// Standalone OKX market data loader for the AF_1118 5-factor module.
// Uses /api/factors/okx (Cloudflare Worker proxy + cache) first, and falls back
// to direct OKX public REST calls if the local Worker isn't running.

import { parseOkxCandles, parseOkxFundingHistory } from './factors.mjs';

const CACHE_PREFIX = 'alpha-factors:okx:v2:';
const CACHE_TTL_MS = 10 * 60 * 1000;
const OKX_DIRECT_HOSTS = ['https://www.okx.com', 'https://aws.okx.com'];
const STABLE_BASES = new Set(['USDT', 'USDC', 'FDUSD', 'DAI', 'TUSD', 'USDE', 'PYUSD', 'USDG', 'EUR', 'EURT']);

function cacheKey({ instType, bar, limit, bars, symbols }) {
  return `${CACHE_PREFIX}${instType}:${bar}:${limit}:${bars}:${(symbols || '').trim().toUpperCase()}`;
}

export function readCachedUniverse(params) {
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

function writeCachedUniverse(params, payload) {
  try {
    localStorage.setItem(cacheKey(params), JSON.stringify(payload));
  } catch {
    // Ignore quota errors in localStorage
  }
}

function normalizePayload(payload) {
  return {
    ...payload,
    coins: (payload.coins || []).map(coin => ({
      ...coin,
      candles: Array.isArray(coin.candles) && Array.isArray(coin.candles[0])
        ? parseOkxCandles(coin.candles)
        : (coin.candles || []),
      fundingHistory: parseOkxFundingHistory(coin.fundingHistory),
    })),
  };
}

async function fetchDirectFunding(host, instIds) {
  const funding = {};
  const swapIds = instIds.filter(id => id.endsWith('-USDT-SWAP'));
  if (!swapIds.length) return funding;
  const batchSize = 4;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  for (let i = 0; i < swapIds.length; i += batchSize) {
    const batch = swapIds.slice(i, i + batchSize);
    const settled = await Promise.all(batch.map(async instId => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(
            `${host}/api/v5/public/funding-rate-history?instId=${encodeURIComponent(instId)}&limit=100`
          );
          if (res.status === 429 && attempt === 0) {
            await pause(300);
            continue;
          }
          if (!res.ok) return [instId, []];
          const json = await res.json();
          if (json?.code !== '0' || !Array.isArray(json.data)) return [instId, []];
          return [instId, json.data.map(r => [r.fundingTime, r.realizedRate ?? r.fundingRate])];
        } catch {
          return [instId, []];
        }
      }
      return [instId, []];
    }));
    for (const [instId, rows] of settled) {
      if (rows.length) funding[instId] = rows;
    }
    if (i + batchSize < swapIds.length) await pause(140);
  }
  return funding;
}

async function attachFundingViaWorker(payload, refresh) {
  const swapIds = (payload.coins || []).map(c => c.instId).filter(id => id.endsWith('-USDT-SWAP'));
  if (!swapIds.length) return payload;
  try {
    const q = new URLSearchParams({ instIds: swapIds.join(',') });
    if (refresh) q.set('refresh', '1');
    const res = await fetch(`/api/factors/okx/funding?${q.toString()}`, { cache: 'no-store' });
    const json = await res.json().catch(() => null);
    const fundingMap = res.ok && json?.funding ? json.funding : {};
    return {
      ...payload,
      coins: payload.coins.map(coin => ({
        ...coin,
        fundingHistory: fundingMap[coin.instId] || coin.fundingHistory || [],
      })),
    };
  } catch {
    return payload;
  }
}

async function fetchDirectOkx({ instType, bar, limit, bars, symbols }) {
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';
  const customList = String(symbols || '')
    .split(/[\s,，、;；]+/)
    .map(s => s.trim().toUpperCase().replace(/[^A-Z0-9-]/g, ''))
    .filter(Boolean);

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
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const settled = await Promise.all(batch.map(async target => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(
            `${host}/api/v5/market/candles?instId=${encodeURIComponent(target.instId)}&bar=${encodeURIComponent(bar)}&limit=${bars}`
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

  if (!coins.length) throw new Error('OKX K 线数据为空');

  const fundingMap = instType === 'SWAP'
    ? await fetchDirectFunding(host, coins.map(c => c.instId))
    : {};

  return {
    source: 'okx-direct',
    instType,
    bar,
    bars,
    fetchedAt: new Date().toISOString(),
    requestedCount: targets.length,
    coins: coins.map(coin => ({
      ...coin,
      fundingHistory: fundingMap[coin.instId] || [],
    })),
  };
}

export async function loadOkxUniverse({
  instType = 'SWAP',
  bar = '1Dutc',
  limit = 30,
  bars = 150,
  symbols = '',
  refresh = false,
} = {}) {
  const params = { instType, bar, limit, bars, symbols };
  if (!refresh) {
    const cached = readCachedUniverse(params);
    if (cached) return normalizePayload({ ...cached, fromLocalCache: true });
  }

  const query = new URLSearchParams({
    instType,
    bar,
    limit: String(limit),
    bars: String(bars),
  });
  if (String(symbols || '').trim()) query.set('symbols', String(symbols).trim());
  if (refresh) query.set('refresh', '1');

  let workerError = null;
  try {
    const res = await fetch(`/api/factors/okx?${query.toString()}`, { cache: 'no-store' });
    const json = await res.json().catch(() => null);
    if (res.ok && json && Array.isArray(json.coins) && json.coins.length) {
      const enriched = instType === 'SWAP' ? await attachFundingViaWorker(json, refresh) : json;
      writeCachedUniverse(params, enriched);
      return normalizePayload({ ...enriched, fromLocalCache: false });
    }
    workerError = new Error(json?.error || `Worker HTTP ${res.status}`);
  } catch (err) {
    workerError = err;
  }

  // Fallback to direct public OKX REST API when local Worker is offline.
  try {
    const direct = await fetchDirectOkx(params);
    writeCachedUniverse(params, direct);
    return normalizePayload({ ...direct, fromLocalCache: false });
  } catch (directError) {
    throw new Error(
      `无法拉取 OKX 实时数据（Worker: ${workerError?.message || '未启动'}；直连: ${directError?.message || '网络不可达'}）。本地开发请运行 npm run worker 或检查网络。`
    );
  }
}
