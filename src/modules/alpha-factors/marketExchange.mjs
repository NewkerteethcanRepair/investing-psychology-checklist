// Shared deep Market Exchange Adapter used by both Cloudflare Worker and browser fallback.
// Pure ESM with injected transport (fetchImpl, sleep, now) at the seam for direct mock testing.

export const OKX_HOSTS = ['https://www.okx.com', 'https://aws.okx.com'];
export const BINANCE_FUTURES_HOSTS = ['https://fapi.binance.com', 'https://fapi1.binance.com', 'https://fapi2.binance.com'];
export const BINANCE_SPOT_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

export const STABLE_BASES = new Set([
  'USDT', 'USDC', 'FDUSD', 'DAI', 'TUSD', 'USDE', 'PYUSD', 'USDG', 'EUR', 'EURT',
  'BUSD', 'USDP', 'RLUSD', 'USDS', 'SUSDS', 'SUSDE', 'USD1', 'USDT0', 'BSCUSD',
  'USDD', 'FRAX', 'CRVUSD', 'GHO', 'USDF', 'USDY', 'OUSG', 'BUIDL',
  'WBTC', 'STETH', 'WETH', 'WEETH', 'WSTETH', 'CBBTC', 'CBETH', 'RETH', 'EZETH',
  'RSETH', 'LBTC', 'FBTC', 'TBTC', 'SOLVBTC', 'WBNB', 'BNSOL', 'JITOSOL', 'MSOL',
]);

// Known tokenized stock / equity / index / TradFi contracts listed on OKX & Binance SWAP.
export const STOCK_EQUITY_ORDER = [
  'NVDA', 'AAPL', 'MSFT', 'AMZN', 'GOOG', 'GOOGL', 'META', 'TSLA', 'AVGO', 'TSM',
  'NFLX', 'AMD', 'ORCL', 'PLTR', 'MU', 'INTC', 'COIN', 'MSTR', 'HOOD', 'CRCL',
  'ARM', 'SMCI', 'BABA', 'PDD', 'JD', 'NIO', 'SPY', 'QQQ', 'SPX', 'NDX',
  'ANTHROPIC', 'OPENAI', 'SPACEX', 'GME', 'AMC', 'UBER', 'DIS', 'JPM', 'WMT', 'COST',
  'MCD', 'KO', 'RIOT', 'MARA', 'CLSK', 'SNAP',
  'LLY', 'V', 'MA', 'UNH', 'CRM', 'ASML', 'QCOM', 'ADBE', 'CSCO', 'MRVL',
  'CRWD', 'PANW', 'SHOP', 'PYPL', 'SOFI', 'RDDT', 'RKLB', 'APP', 'SNDK', 'XYZ',
  'SOXL', 'SOXS', 'TQQQ', 'SQQQ', 'IWM', 'DIA', 'ARKK', 'SMH', 'TLT', 'EEM',
  'FXI', 'KWEB', 'UVXY', 'TSLL', 'NVDL', 'MSTU',
];
export const STOCK_EQUITY_SET = new Set(STOCK_EQUITY_ORDER);

export const COMMODITY_SET = new Set(['XAU', 'XAG', 'PAXG', 'XAUT', 'WTI', 'USO', 'GLD', 'SLV', 'OIL']);

export const MEME_BASES = new Set([
  'SHIB', 'PEPE', 'WIF', 'BONK', 'FLOKI', 'TRUMP', 'MELANIA', 'PENGU',
  'FARTCOIN', 'PNUT', 'POPCAT', 'BRETT', 'MOG', 'MEW', 'NEIRO', 'TURBO', 'MEME',
  'BOME', 'PEOPLE', 'BABYDOGE', 'NOT', 'DOGS', 'ACT', 'GOAT', 'MOODENG', 'CHILLGUY',
  'LUNC', 'USTC', 'CAT', 'NEIROETH', 'SATS', 'RATS', 'ORDI',
]);

export const FALLBACK_CRYPTO_MCAP_ORDER = [
  'BTC', 'ETH', 'XRP', 'BNB', 'SOL', 'TRX', 'DOGE', 'ADA', 'SUI', 'LINK', 'XLM',
  'AVAX', 'HBAR', 'BCH', 'TON', 'LTC', 'DOT', 'HYPE', 'UNI', 'NEAR', 'AAVE',
  'APT', 'ICP', 'ETC', 'POL', 'CRO', 'VET', 'RENDER', 'ARB', 'FIL', 'ATOM',
  'ALGO', 'OP', 'FET', 'INJ', 'TIA', 'STX', 'IMX', 'SEI', 'WLD', 'GRT',
  'MKR', 'LDO', 'JUP', 'ENA', 'ONDO', 'PENDLE', 'RUNE', 'ENS', 'PYTH', 'STRK',
];

const STOCK_RANK = new Map(STOCK_EQUITY_ORDER.map((sym, idx) => [sym, idx]));
const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Canonical base-ticker normalizer (e.g. "btc", "BTC/USDT", "BTC-USDT-SWAP",
 * "ETHUSDT", "$nvda", "1000PEPE-USDT-SWAP" -> "BTC", "ETH", "NVDA", "PEPE").
 * Returns "" for empty or non-ASCII labels (e.g. Chinese asset names).
 */
export function normalizeSymbol(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || /[^\x20-\x7E]/.test(trimmed)) return '';
  const firstToken = trimmed.split(/\s+/)[0] || '';
  let upper = firstToken.toUpperCase().replace(/^\$+/, '');
  if (!upper) return '';

  upper = upper
    .replace(/[:/](USDT|USDC|USD|BUSD|FDUSD)(?::(USDT|USDC|USD))?$/i, '')
    .replace(/-(USDT|USDC|USD)-SWAP$/i, '')
    .replace(/-(USDT|USDC|USD)-PERP$/i, '')
    .replace(/-(USDT|USDC|USD)$/i, '')
    .replace(/-SWAP$/i, '')
    .replace(/-PERP$/i, '');

  if (/^[A-Z0-9]{2,}USDT$/.test(upper) && upper !== 'USDT') upper = upper.slice(0, -4);
  else if (/^[A-Z0-9]{2,}USDC$/.test(upper) && upper !== 'USDC') upper = upper.slice(0, -4);
  else if (/^[A-Z0-9]{2,}PERP$/.test(upper)) upper = upper.slice(0, -4);

  const mult = upper.match(/^(1000|1000000)([A-Z][A-Z0-9]*)$/);
  if (mult) upper = mult[2];

  if (!/^[A-Z][A-Z0-9]{0,11}$/.test(upper)) return '';
  return upper;
}

export function classifyAsset(rawSymbol) {
  const sym = normalizeSymbol(rawSymbol);
  if (!sym) return '';
  return STOCK_EQUITY_SET.has(sym) ? 'stock' : 'crypto';
}

export function parseCustomSymbols(raw) {
  return [...new Set(
    String(raw || '')
      .split(/[\s,，、;；]+/)
      .map(normalizeSymbol)
      .filter(Boolean)
  )];
}

export function matchesAssetClass(base, assetClass, excludeMeme = true) {
  if (!base || STABLE_BASES.has(base)) return false;
  if (assetClass === 'stock') return STOCK_EQUITY_SET.has(base);
  if (excludeMeme && MEME_BASES.has(base)) return false;
  return !STOCK_EQUITY_SET.has(base) && !COMMODITY_SET.has(base);
}

export function toOkxInstId(rawSymbol, instType = 'SWAP') {
  const base = normalizeSymbol(rawSymbol);
  if (!base) return '';
  return instType === 'SPOT' ? `${base}-USDT` : `${base}-USDT-SWAP`;
}

export function normalizeBinancePair(pair) {
  if (!pair || !pair.endsWith('USDT') || pair.includes('_')) return null;
  const rawBase = pair.slice(0, -4);
  if (!rawBase) return null;
  const multMatch = rawBase.match(/^(1000|1000000)([A-Z][A-Z0-9]*)$/);
  if (multMatch) return { base: multMatch[2], scale: Number(multMatch[1]) };
  return { base: rawBase, scale: 1 };
}

export function selectOkxTickers(tickers, instType, assetClass, limit, customSymbols = [], excludeMeme = true) {
  const suffix = instType === 'SWAP' ? '-USDT-SWAP' : '-USDT';
  const byInstId = new Map();
  const candidates = [];

  for (const t of Array.isArray(tickers) ? tickers : []) {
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
    if (matchesAssetClass(base, assetClass, excludeMeme)) candidates.push(item);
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
    return candidates
      .sort((a, b) => (STOCK_RANK.get(a.symbol) ?? 999) - (STOCK_RANK.get(b.symbol) ?? 999))
      .slice(0, limit);
  }

  return candidates
    .sort((a, b) => (b.volCcy24h || 0) - (a.volCcy24h || 0))
    .slice(0, limit);
}

export function selectBinanceTickers(tickers, assetClass, limit, customSymbols = [], excludeMeme = true) {
  const byBase = new Map();

  for (const t of Array.isArray(tickers) ? tickers : []) {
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
      const base = normalizeSymbol(raw);
      if (!base || seen.has(base)) continue;
      seen.add(base);
      const found = byBase.get(base);
      if (found) picked.push(found);
    }
    return picked.slice(0, limit);
  }

  const deduped = [...byBase.values()].filter(item => matchesAssetClass(item.symbol, assetClass, excludeMeme));
  if (assetClass === 'stock') {
    return deduped
      .sort((a, b) => (STOCK_RANK.get(a.symbol) ?? 999) - (STOCK_RANK.get(b.symbol) ?? 999))
      .slice(0, limit);
  }

  return deduped
    .sort((a, b) => (b.volCcy24h || 0) - (a.volCcy24h || 0))
    .slice(0, limit);
}

export function compactOkxCandles(rows) {
  return (Array.isArray(rows) ? rows : []).map(r => [r[0], r[1], r[2], r[3], r[4], r[5], r[8] ?? '1']);
}

export function compactBinanceCandles(rows, scale = 1, nowMs = Date.now()) {
  return (Array.isArray(rows) ? rows : []).map(r => {
    const closeTime = Number(r[6]);
    const confirmed = Number.isFinite(closeTime) && closeTime <= nowMs ? '1' : '0';
    const hasTakerQuote = r.length >= 11 && Number(r[7]) > 0 && Number.isFinite(Number(r[10])) && Number(r[10]) >= 0;
    const takerTail = hasTakerQuote ? [String(r[7]), String(r[10])] : [];
    if (scale === 1) {
      return [String(r[0]), String(r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5]), confirmed, ...takerTail];
    }
    return [
      String(r[0]),
      String(Number(r[1]) / scale),
      String(Number(r[2]) / scale),
      String(Number(r[3]) / scale),
      String(Number(r[4]) / scale),
      String(Number(r[5]) * scale),
      confirmed,
      ...takerTail,
    ];
  });
}

export function createMarketExchange({
  fetchImpl = (...args) => globalThis.fetch(...args),
  sleep = defaultSleep,
  now = () => Date.now(),
  headers = undefined,
} = {}) {
  const reqInit = headers ? { headers } : undefined;

  async function fetchOkxJson(path, preferredHostIndex = 0) {
    const order = preferredHostIndex === 0 ? [0, 1] : [1, 0];
    let lastError = null;
    for (let idx = 0; idx < order.length; idx++) {
      const hostIndex = order[idx];
      const url = OKX_HOSTS[hostIndex] + path;
      // Retry 429 once on the primary host, then try the fallback host once (<=3 subrequests total).
      const maxAttempts = idx === 0 ? 2 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const res = await fetchImpl(url, reqInit);
          if (res.status === 429 && attempt + 1 < maxAttempts) {
            await sleep(450);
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
          return { data: json.data, hostIndex, host: OKX_HOSTS[hostIndex] };
        } catch (err) {
          lastError = err;
          break;
        }
      }
    }
    throw lastError || new Error('无法连接 OKX 公开行情接口');
  }

  async function fetchBinanceJson(hosts, path) {
    let lastError = null;
    for (const host of hosts) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetchImpl(host + path, reqInit);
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

  async function fetchOkxUniverse({
    instType = 'SWAP',
    assetClass = 'crypto',
    limit = 30,
    bars = 300,
    customSymbols = [],
    excludeMeme = true,
    batchSize = 4,
    batchDelayMs = 220,
  } = {}) {
    const { data: tickers, hostIndex, host } = await fetchOkxJson(`/api/v5/market/tickers?instType=${instType}`);
    const targets = selectOkxTickers(tickers, instType, assetClass, limit, customSymbols, excludeMeme);
    if (!targets.length) {
      const err = new Error(assetClass === 'stock' ? '未在 OKX 找到匹配的股票合约。' : '未在 OKX 找到匹配的 USDT 交易对。');
      err.status = 404;
      throw err;
    }

    const coinsByInst = new Map();
    const failedTargets = [];
    let currentHostIndex = hostIndex;
    for (let i = 0; i < targets.length; i += batchSize) {
      const slice = targets.slice(i, i + batchSize);
      const settled = await Promise.all(slice.map(async target => {
        try {
          const path = `/api/v5/market/candles?instId=${encodeURIComponent(target.instId)}&bar=1Dutc&limit=${bars}`;
          const { data, hostIndex: usedHost } = await fetchOkxJson(path, currentHostIndex);
          currentHostIndex = usedHost;
          const candles = compactOkxCandles(data);
          return candles.length ? { ok: true, item: { ...target, candles } } : { ok: false, target };
        } catch {
          return { ok: false, target };
        }
      }));
      for (const res of settled) {
        if (res.ok) coinsByInst.set(res.item.instId, res.item);
        else failedTargets.push(res.target);
      }
      if (i + batchSize < targets.length && batchDelayMs > 0) await sleep(batchDelayMs);
    }

    const coins = targets.map(t => coinsByInst.get(t.instId)).filter(Boolean);
    if (!coins.length) {
      const err = new Error('OKX 日线 K 线拉取失败，请稍后重试。');
      err.status = 502;
      throw err;
    }
    return {
      exchange: 'okx',
      instType,
      assetClass,
      bar: '1Dutc',
      bars,
      host: OKX_HOSTS[currentHostIndex] || host,
      requestedCount: targets.length,
      missingSymbols: failedTargets.map(t => t.symbol),
      fetchedAt: new Date(now()).toISOString(),
      coins,
    };
  }

  async function fetchOkxFunding(instIds = [], { preferredHostIndex = 0, pages = 3, limit = 100, batchSize = 4, batchDelayMs = 150 } = {}) {
    const unique = [...new Set(instIds.filter(id => typeof id === 'string' && id.endsWith('-USDT-SWAP')))];
    const pageLimit = Math.max(10, Math.min(100, Math.round(Number(limit) || 100)));
    const funding = {};
    let hostIndex = preferredHostIndex;
    for (let i = 0; i < unique.length; i += batchSize) {
      const slice = unique.slice(i, i + batchSize);
      const settled = await Promise.all(slice.map(async instId => {
        const byTs = new Map();
        let afterParam = '';
        for (let page = 0; page < pages; page++) {
          try {
            const path = `/api/v5/public/funding-rate-history?instId=${encodeURIComponent(instId)}&limit=${pageLimit}${afterParam ? `&after=${afterParam}` : ''}`;
            const { data, hostIndex: usedHost } = await fetchOkxJson(path, hostIndex);
            hostIndex = usedHost;
            if (!Array.isArray(data) || !data.length) break;
            let oldestTs = Infinity;
            for (const r of data) {
              const ts = String(r.fundingTime || '');
              const tsNum = Number(ts);
              const rate = r.realizedRate ?? r.fundingRate;
              if (!ts || !Number.isFinite(tsNum) || rate == null) continue;
              if (tsNum < oldestTs) oldestTs = tsNum;
              if (!byTs.has(ts)) byTs.set(ts, [ts, String(rate)]);
            }
            if (data.length < Math.min(90, pageLimit) || !Number.isFinite(oldestTs)) break;
            afterParam = String(oldestTs);
          } catch {
            break;
          }
        }
        return [instId, [...byTs.values()].sort((a, b) => Number(a[0]) - Number(b[0]))];
      }));
      for (const [instId, rows] of settled) {
        if (rows.length) funding[instId] = rows;
      }
      if (i + batchSize < unique.length && batchDelayMs > 0) await sleep(batchDelayMs);
    }
    return funding;
  }

  async function fetchOkxRubikSeries(endpoint, instId, mapRow, { pages = 2, limit = 100, preferredHostIndex = 0 } = {}) {
    const pageLimit = Math.max(5, Math.min(100, Math.round(Number(limit) || 100)));
    const byTs = new Map();
    let hostIndex = preferredHostIndex;
    let endParam = '';
    for (let page = 0; page < pages; page++) {
      const qs = `instId=${encodeURIComponent(instId)}&period=1D&limit=${pageLimit}${endParam ? `&end=${endParam}` : ''}`;
      try {
        const { data, hostIndex: usedHost } = await fetchOkxJson(`${endpoint}?${qs}`, hostIndex);
        hostIndex = usedHost;
        if (!data.length) break;
        let oldestTs = Infinity;
        for (const row of data) {
          const mapped = mapRow(row);
          if (!mapped) continue;
          const tsNum = Number(mapped[0]);
          if (Number.isFinite(tsNum) && tsNum < oldestTs) oldestTs = tsNum;
          if (!byTs.has(mapped[0])) byTs.set(mapped[0], mapped);
        }
        if (data.length < Math.min(90, pageLimit) || !Number.isFinite(oldestTs)) break;
        endParam = String(oldestTs);
      } catch {
        break;
      }
    }
    const rows = [...byTs.values()].sort((a, b) => Number(a[0]) - Number(b[0]));
    return { rows, hostIndex };
  }

  async function fetchOkxDerivatives(instIds = [], { preferredHostIndex = 0, pages = 2, limit = 100, batchSize = 2, batchDelayMs = 220 } = {}) {
    const unique = [...new Set(instIds.filter(id => typeof id === 'string' && id.endsWith('-USDT-SWAP')))];
    const derivatives = {};
    let hostIndex = preferredHostIndex;
    const mapOi = r => {
      if (!Array.isArray(r) || r.length < 2) return null;
      const val = r[2] ?? r[1];
      return r[0] && Number(val) > 0 ? [String(r[0]), String(val)] : null;
    };
    const mapRatio = r => (Array.isArray(r) && r.length >= 2 && r[0] && Number(r[1]) > 0 ? [String(r[0]), String(r[1])] : null);
    const mapTakerVol = r => {
      if (!Array.isArray(r) || r.length < 3 || !r[0]) return null;
      const sell = Number(r[1]);
      const buy = Number(r[2]);
      return Number.isFinite(sell) && Number.isFinite(buy) && sell >= 0 && buy >= 0 && sell + buy > 0
        ? [String(r[0]), String(r[1]), String(r[2])]
        : null;
    };

    for (let i = 0; i < unique.length; i += batchSize) {
      const slice = unique.slice(i, i + batchSize);
      const settled = await Promise.all(slice.map(async instId => {
        const [oiRes, topPosRes, allAcctRes, takerVolRes] = await Promise.all([
          fetchOkxRubikSeries('/api/v5/rubik/stat/contracts/open-interest-history', instId, mapOi, { pages, limit, preferredHostIndex: hostIndex }),
          fetchOkxRubikSeries('/api/v5/rubik/stat/contracts/long-short-position-ratio-contract-top-trader', instId, mapRatio, { pages, limit, preferredHostIndex: hostIndex }),
          fetchOkxRubikSeries('/api/v5/rubik/stat/contracts/long-short-account-ratio-contract', instId, mapRatio, { pages, limit, preferredHostIndex: hostIndex }),
          fetchOkxRubikSeries('/api/v5/rubik/stat/taker-volume-contract', instId, mapTakerVol, { pages, limit, preferredHostIndex: hostIndex }),
        ]);
        hostIndex = oiRes.hostIndex;
        return [instId, { oi: oiRes.rows, topPos: topPosRes.rows, allAcct: allAcctRes.rows, takerVol: takerVolRes.rows }];
      }));
      for (const [instId, item] of settled) {
        if (item.oi.length || item.topPos.length || item.allAcct.length || item.takerVol.length) {
          derivatives[instId] = item;
        }
      }
      if (i + batchSize < unique.length && batchDelayMs > 0) await sleep(batchDelayMs);
    }
    return derivatives;
  }

  async function fetchOkxTiming(rawSymbol, { instType = 'SWAP' } = {}) {
    const primaryInstId = toOkxInstId(rawSymbol, instType);
    if (!primaryInstId) {
      const err = new Error('请提供有效的 OKX 标的代码（如 HYPE 或 ETH）。');
      err.status = 400;
      throw err;
    }
    const symbol = primaryInstId.split('-')[0];
    const tryInst = async (instId, btcInstId) => {
      const tasks = [
        fetchOkxJson(`/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=4H&limit=60`),
        fetchOkxJson(`/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=1H&limit=60`),
        ...(symbol !== 'BTC'
          ? [fetchOkxJson(`/api/v5/market/candles?instId=${encodeURIComponent(btcInstId)}&bar=4H&limit=60`)]
          : []),
      ];
      const settled = await Promise.allSettled(tasks);
      return {
        instId,
        candles4h: settled[0]?.status === 'fulfilled' ? compactOkxCandles(settled[0].value.data) : [],
        candles1h: settled[1]?.status === 'fulfilled' ? compactOkxCandles(settled[1].value.data) : [],
        btcCandles4h: settled[2]?.status === 'fulfilled' ? compactOkxCandles(settled[2].value.data) : [],
      };
    };

    let result = await tryInst(primaryInstId, instType === 'SPOT' ? 'BTC-USDT' : 'BTC-USDT-SWAP');
    if (instType === 'SWAP' && !result.candles4h.length && !result.candles1h.length) {
      const spotInstId = toOkxInstId(symbol, 'SPOT');
      const spotResult = await tryInst(spotInstId, 'BTC-USDT');
      if (spotResult.candles4h.length || spotResult.candles1h.length) result = spotResult;
    }
    if (!result.candles4h.length && !result.candles1h.length) {
      const err = new Error(`OKX 未找到 ${primaryInstId} 的 4H/1H 行情。`);
      err.status = 404;
      err.notFound = true;
      err.instId = primaryInstId;
      throw err;
    }
    return {
      exchange: 'okx',
      symbol,
      instId: result.instId,
      fetchedAt: new Date(now()).toISOString(),
      candles4h: result.candles4h,
      candles1h: result.candles1h,
      btcCandles4h: result.btcCandles4h,
    };
  }

  async function fetchBinanceUniverse({
    instType = 'SWAP',
    assetClass = 'crypto',
    limit = 30,
    bars = 300,
    customSymbols = [],
    excludeMeme = true,
    batchSize = 6,
    batchDelayMs = 80,
  } = {}) {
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

    const targets = selectBinanceTickers(tickers, assetClass, limit, customSymbols, excludeMeme);
    if (!targets.length) {
      const err = new Error(assetClass === 'stock' ? '未在 Binance 找到匹配的股票合约。' : '未在 Binance 找到匹配的 USDT 交易对。');
      err.status = 404;
      throw err;
    }

    const coins = [];
    const nowMs = now();
    const prefix = isFutures ? '/fapi/v1/klines' : '/api/v3/klines';
    for (let i = 0; i < targets.length; i += batchSize) {
      const slice = targets.slice(i, i + batchSize);
      const settled = await Promise.all(slice.map(async target => {
        try {
          const path = `${prefix}?symbol=${encodeURIComponent(target.instId)}&interval=1d&limit=${bars}`;
          const { data } = await fetchBinanceJson([usedHost], path);
          return { ...target, candles: compactBinanceCandles(data, target.scale || 1, nowMs) };
        } catch {
          return null;
        }
      }));
      for (const item of settled) {
        if (item && item.candles.length) coins.push(item);
      }
      if (i + batchSize < targets.length && batchDelayMs > 0) await sleep(batchDelayMs);
    }

    if (!coins.length) {
      const err = new Error('Binance 日线 K 线拉取失败，请稍后重试。');
      err.status = 502;
      throw err;
    }
    return {
      exchange: 'binance',
      instType: isFutures ? 'SWAP' : 'SPOT',
      assetClass,
      fallbackSpot,
      bar: '1d',
      bars,
      host: usedHost,
      requestedCount: targets.length,
      fetchedAt: new Date(now()).toISOString(),
      coins,
    };
  }

  async function fetchBinanceFunding(pairs = [], { limit = 500, batchSize = 6, batchDelayMs = 80 } = {}) {
    const unique = [...new Set(pairs.filter(p => typeof p === 'string' && p.endsWith('USDT')))];
    const reqLimit = Math.max(10, Math.min(500, Math.round(Number(limit) || 500)));
    const funding = {};
    for (let i = 0; i < unique.length; i += batchSize) {
      const slice = unique.slice(i, i + batchSize);
      const settled = await Promise.all(slice.map(async pair => {
        try {
          const { data } = await fetchBinanceJson(
            BINANCE_FUTURES_HOSTS,
            `/fapi/v1/fundingRate?symbol=${encodeURIComponent(pair)}&limit=${reqLimit}`
          );
          return [pair, data.map(r => [String(r.fundingTime), String(r.fundingRate)])];
        } catch {
          return [pair, []];
        }
      }));
      for (const [pair, rows] of settled) {
        if (rows.length) funding[pair] = rows;
      }
      if (i + batchSize < unique.length && batchDelayMs > 0) await sleep(batchDelayMs);
    }
    return funding;
  }

  async function fetchBinanceTiming(rawSymbol, { instType = 'SWAP' } = {}) {
    const symbol = normalizeSymbol(rawSymbol);
    if (!symbol) {
      const err = new Error('请提供有效的标的代码（如 AVGO 或 ETH）。');
      err.status = 400;
      throw err;
    }
    const pair = `${symbol}USDT`;
    const isFutures = instType === 'SWAP';
    const tryTier = async (hosts, prefix) => {
      const tasks = [
        fetchBinanceJson(hosts, `${prefix}?symbol=${encodeURIComponent(pair)}&interval=4h&limit=60`),
        fetchBinanceJson(hosts, `${prefix}?symbol=${encodeURIComponent(pair)}&interval=1h&limit=60`),
        ...(symbol !== 'BTC'
          ? [fetchBinanceJson(hosts, `${prefix}?symbol=BTCUSDT&interval=4h&limit=60`)]
          : []),
      ];
      const settled = await Promise.allSettled(tasks);
      const nowMs = now();
      return {
        candles4h: settled[0]?.status === 'fulfilled' ? compactBinanceCandles(settled[0].value.data, 1, nowMs) : [],
        candles1h: settled[1]?.status === 'fulfilled' ? compactBinanceCandles(settled[1].value.data, 1, nowMs) : [],
        btcCandles4h: settled[2]?.status === 'fulfilled' ? compactBinanceCandles(settled[2].value.data, 1, nowMs) : [],
      };
    };

    let result = isFutures
      ? await tryTier(BINANCE_FUTURES_HOSTS, '/fapi/v1/klines')
      : await tryTier(BINANCE_SPOT_HOSTS, '/api/v3/klines');
    if (isFutures && !result.candles4h.length && !result.candles1h.length) {
      result = await tryTier(BINANCE_SPOT_HOSTS, '/api/v3/klines');
    }
    if (!result.candles4h.length && !result.candles1h.length) {
      const err = new Error(`Binance 未找到 ${pair} 的 4H/1H 行情。`);
      err.status = 404;
      err.notFound = true;
      err.instId = pair;
      throw err;
    }
    return {
      exchange: 'binance',
      symbol,
      instId: pair,
      fetchedAt: new Date(now()).toISOString(),
      ...result,
    };
  }

  async function fetchEntryTiming(rawSymbol, { instType = 'SWAP' } = {}) {
    try {
      return await fetchOkxTiming(rawSymbol, { instType });
    } catch (okxErr) {
      if (okxErr?.status === 400) throw okxErr;
      try {
        return await fetchBinanceTiming(rawSymbol, { instType });
      } catch (bnErr) {
        if (okxErr?.notFound && bnErr?.notFound) {
          const err = new Error(`OKX 与 Binance 均未找到 ${normalizeSymbol(rawSymbol)} 的 4H/1H 行情。`);
          err.status = 404;
          err.notFound = true;
          err.instId = okxErr.instId || bnErr.instId;
          throw err;
        }
        throw okxErr?.notFound ? bnErr : okxErr;
      }
    }
  }

  return {
    fetchOkxUniverse,
    fetchOkxFunding,
    fetchOkxDerivatives,
    fetchOkxTiming,
    fetchBinanceTiming,
    fetchEntryTiming,
    fetchBinanceUniverse,
    fetchBinanceFunding,
  };
}
