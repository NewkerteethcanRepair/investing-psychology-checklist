// Pure symbol normalization, pool lookup, snapshot creation and formatting helpers
// shared between AlphaFactorPanel, Trade Entry Decision and Live Portfolio Risk.

import { FACTOR_META } from './factors.mjs';
import { STOCK_EQUITY_ORDER } from './okxMarket.mjs';

const STOCK_SET = new Set(STOCK_EQUITY_ORDER);

export const DEFAULT_FACTOR_EVAL_OPTS = Object.freeze({
  closedOnly: false,
  weightRecent: true,
  halfLifeBars: 5.0,
  horizon: 5,
  lookback: 180,
  sortBy: 'tstat',
});

/**
 * Normalizes a free-text asset input (e.g. "btc", "BTC/USDT", "BTC-USDT-SWAP",
 * "BTCUSDT", "nvda", "$SOL") into an uppercase ticker base symbol.
 * Returns "" for empty or non-ASCII / non-ticker labels (e.g. Chinese names).
 */
export function normalizeFactorSymbol(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  // Reject strings containing non-ASCII characters (e.g. Chinese stock names or notes).
  if (/[^\x20-\x7E]/.test(trimmed)) return '';
  // Take first token if user wrote trailing notes like "BTC perp".
  const firstToken = trimmed.split(/\s+/)[0] || '';
  let upper = firstToken.toUpperCase().replace(/^\$+/, '');
  if (!upper) return '';

  // Strip common exchange pair suffixes: -USDT-SWAP, /USDT:USDT, -USD-SWAP, -PERP, /USDT, -USDT, /USD
  upper = upper
    .replace(/[:/](USDT|USDC|USD|BUSD|FDUSD)(?::(USDT|USDC|USD))?$/i, '')
    .replace(/-(USDT|USDC|USD)-SWAP$/i, '')
    .replace(/-(USDT|USDC|USD)-PERP$/i, '')
    .replace(/-(USDT|USDC|USD)$/i, '')
    .replace(/-SWAP$/i, '')
    .replace(/-PERP$/i, '');

  // Strip concatenated quote suffixes like BTCUSDT, ETHUSDC, SOLPERP (preserve short tickers like USDT/USD itself)
  if (/^[A-Z0-9]{2,}USDT$/.test(upper) && upper !== 'USDT') {
    upper = upper.slice(0, -4);
  } else if (/^[A-Z0-9]{2,}USDC$/.test(upper) && upper !== 'USDC') {
    upper = upper.slice(0, -4);
  } else if (/^[A-Z0-9]{2,}PERP$/.test(upper)) {
    upper = upper.slice(0, -4);
  }

  // Strip 1000/1000000 multiplier prefixes (e.g. 1000PEPE -> PEPE)
  const mult = upper.match(/^(1000|1000000)([A-Z][A-Z0-9]*)$/);
  if (mult) upper = mult[2];

  // Must look like a clean alphanumeric ticker symbol
  if (!/^[A-Z][A-Z0-9]{0,11}$/.test(upper)) return '';
  return upper;
}

export function classifyFactorAsset(rawSymbol) {
  const symbol = normalizeFactorSymbol(rawSymbol);
  if (!symbol) return '';
  return STOCK_SET.has(symbol) ? 'stock' : 'crypto';
}

export function factorMetaForClass(assetClass) {
  return assetClass === 'stock'
    ? FACTOR_META.filter(m => !m.extension)
    : FACTOR_META;
}

/**
 * Looks up a symbol across evaluated crypto & stock pools.
 * By default skips demo pools unless allowDemo is true so real trading forms
 * never silently display simulated numbers.
 */
export function lookupFactorInPools(pools, rawAsset, { allowDemo = false } = {}) {
  const symbol = normalizeFactorSymbol(rawAsset);
  if (!symbol || !pools) return null;

  const preferredClass = classifyFactorAsset(symbol);
  const order = preferredClass === 'stock' ? ['stock', 'crypto'] : ['crypto', 'stock'];

  for (const cls of order) {
    const pool = pools[cls];
    if (!pool || !Array.isArray(pool.coins) || !pool.coins.length) continue;
    const isDemo = pool.source === 'demo';
    if (isDemo && !allowDemo) continue;
    const coin = pool.coins.find(c => normalizeFactorSymbol(c.symbol) === symbol);
    if (!coin) continue;
    const factorStats = {};
    const mainIcs = [];
    const recent30Ics = [];
    for (const row of Array.isArray(pool.leaderboard) ? pool.leaderboard : []) {
      if (!row?.key) continue;
      factorStats[row.key] = {
        meanIC: Number.isFinite(row.meanIC) ? row.meanIC : null,
        recent30IC: Number.isFinite(row.recent30IC) ? row.recent30IC : null,
        recent30Status: row.recent30Status || 'insufficient',
        recent30Label: row.recent30Label || '',
        status: row.status || 'neutral',
        statusLabel: row.statusLabel || '',
      };
      if (Number.isFinite(row.meanIC)) mainIcs.push(row.meanIC);
      if (Number.isFinite(row.recent30IC)) recent30Ics.push(row.recent30IC);
    }
    const avg = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
    const meanICMain = avg(mainIcs);
    const meanIC30 = avg(recent30Ics);
    const poolRegime = meanIC30 === null
      ? null
      : {
        meanICMain,
        meanIC30,
        status: meanIC30 >= 0.05 ? 'tailwind' : meanIC30 <= -0.05 ? 'headwind' : 'neutral',
        label: meanIC30 >= 0.05 ? '近30日顺风' : meanIC30 <= -0.05 ? '近30日逆风' : '近30日中性',
      };

    return {
      symbol: coin.symbol,
      assetClass: cls,
      source: pool.source || '',
      isDemo,
      fetchedAt: pool.fetchedAt || '',
      latestTs: pool.latestTs || null,
      horizon: Number.isFinite(pool.horizon) ? pool.horizon : DEFAULT_FACTOR_EVAL_OPTS.horizon,
      lookback: Number.isFinite(pool.lookback) ? pool.lookback : DEFAULT_FACTOR_EVAL_OPTS.lookback,
      poolSize: pool.coins.length,
      factorMeta: factorMetaForClass(cls),
      factorStats,
      poolRegime,
      coin,
    };
  }
  return null;
}

/**
 * Builds a compact serializable factor snapshot to store alongside an entry decision.
 * Always returns null for demo / simulated data.
 */
export function buildFactorSnapshot(match, capturedAt = new Date().toISOString(), timing = null, timingEval = null) {
  if (!match || !match.coin || match.isDemo || match.source === 'demo') return null;
  const { coin, assetClass, factorMeta = factorMetaForClass(assetClass) } = match;
  const values = {};
  const ranks = {};
  const percentiles = {};

  for (const meta of factorMeta) {
    const val = coin[meta.key];
    if (Number.isFinite(val)) values[meta.key] = Number(val.toFixed(6));
    const rank = coin.ranks?.[meta.key];
    if (Number.isFinite(rank)) ranks[meta.key] = rank;
    const pct = coin.percentiles?.[meta.key];
    if (Number.isFinite(pct)) percentiles[meta.key] = Number(pct.toFixed(1));
  }

  return {
    symbol: coin.symbol,
    assetClass,
    compositeScore: Number.isFinite(coin.compositeScore) ? Number(coin.compositeScore.toFixed(1)) : null,
    af1118Score: Number.isFinite(coin.af1118Score) ? Number(coin.af1118Score.toFixed(1)) : null,
    atr1dPct: Number.isFinite(coin.atr14Pct) ? Number(coin.atr14Pct.toFixed(5)) : null,
    rangePosition: coin.rangePosition || null,
    latestTs: match.latestTs || null,
    poolSize: match.poolSize || null,
    capturedAt,
    values,
    ranks,
    percentiles,
    ...(timing ? {
      timing: {
        instId: timing.instId,
        price: timing.price,
        trend4h: timing.trend4h,
        ema20_4h: timing.ema20_4h,
        atr4hPct: timing.atr4hPct,
        stretch4hAtr: timing.stretch4hAtr,
        trigger1hLong: timing.trigger1hLong,
        trigger1hShort: timing.trigger1hShort,
        btcTrend4h: timing.btcTrend4h,
        verdict: timingEval?.verdict || null,
        verdictLabel: timingEval?.verdictLabel || '',
      },
    } : {}),
  };
}

/**
 * Only capture live factor snapshot for real-time / recent entries, never when
 * backfilling an older historical trade (which would stamp today's factors onto a past date).
 */
export function shouldCaptureFactorSnapshot({ after = false, occurred = '', at = '', now = Date.now() } = {}) {
  if (!after) return true;
  if (!String(occurred || '').trim()) return true;
  const eventMs = Date.parse(occurred);
  const nowMs = typeof now === 'number' ? now : Date.parse(now || at || '') || Date.now();
  if (!Number.isFinite(eventMs)) return false;
  const ageMs = nowMs - eventMs;
  // Allow up to 36 hours in the past (same day / yesterday evening entry logged next day)
  return ageMs >= -60 * 60 * 1000 && ageMs <= 36 * 60 * 60 * 1000;
}

export function factorDirectionHint(match, direction) {
  if (!match?.coin || !direction) return null;
  const score = match.coin.compositeScore;
  if (!Number.isFinite(score)) return null;
  if (direction === '做多' && score <= 30) {
    return {
      tone: 'warning',
      short: '与做多方向偏弱',
      text: `当前为做多，但日线因子综合分偏弱（${score.toFixed(1)}），确认是逆势/左侧计划吗？`,
    };
  }
  if (direction === '做空' && score >= 70) {
    return {
      tone: 'warning',
      short: '与做空方向偏强',
      text: `当前为做空，但日线因子综合分偏强（${score.toFixed(1)}），确认是逆势/摸顶计划吗？`,
    };
  }
  return null;
}

export function scoreTagType(score) {
  if (!Number.isFinite(score)) return 'info';
  if (score >= 70) return 'success';
  if (score <= 30) return 'danger';
  return 'info';
}

export function rangeTagType(pos) {
  if (pos === 'above') return 'success';
  if (pos === 'below') return 'danger';
  return 'info';
}

export function rangeLabel(pos) {
  if (pos === 'above') return '高于前20日高点';
  if (pos === 'below') return '低于前20日低点';
  if (pos === 'inside') return '20日区间内';
  return '';
}

export function formatFactorCompact(value, format) {
  if (!Number.isFinite(value)) return '—';
  if (format === 'percent') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(1) + '%';
  }
  if (format === 'percent3') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(2) + '%';
  }
  return value.toFixed(3);
}

export function formatFactorDetailed(value, format) {
  if (!Number.isFinite(value)) return 'N/A';
  if (format === 'percent') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(2) + '%';
  }
  if (format === 'percent3') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(3) + '%';
  }
  return value.toFixed(4);
}
