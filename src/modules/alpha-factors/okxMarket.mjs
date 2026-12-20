// Standalone OKX market data loader for the AF_1118 5-factor module.
// Uses /api/factors/okx (Cloudflare Worker proxy + cache) first, and falls back
// to direct OKX public REST calls if the local Worker isn't running.

import { parseOkxCandles } from './factors.mjs';

const CACHE_PREFIX = 'alpha-factors:okx:v1:';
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
    })),
  };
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
  const batchSize = 5;
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const settled = await Promise.all(batch.map(async target => {
      try {
        const res = await fetch(
          `${host}/api/v5/market/candles?instId=${encodeURIComponent(target.instId)}&bar=${encodeURIComponent(bar)}&limit=${bars}`
        );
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
    }));
    for (const item of settled) {
      if (item && item.candles.length) coins.push(item);
    }
  }

  if (!coins.length) throw new Error('OKX K 线数据为空');

  return {
    source: 'okx-direct',
    instType,
    bar,
    bars,
    fetchedAt: new Date().toISOString(),
    requestedCount: targets.length,
    coins,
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
      writeCachedUniverse(params, json);
      return normalizePayload({ ...json, fromLocalCache: false });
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
