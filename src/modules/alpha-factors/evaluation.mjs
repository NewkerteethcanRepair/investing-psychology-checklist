// Cross-sectional factor ranking & rolling factor effectiveness (Rank IC, ICIR, Long-Short spread).
// Pure computation module — no DOM or network access.

import { FACTOR_META, computeFactorSeries } from './factors.mjs';

function averageRanks(values) {
  const n = values.length;
  const indexed = values.map((v, idx) => ({ v, idx })).sort((a, b) => a.v - b.v);
  const ranks = new Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && indexed[j + 1].v === indexed[i].v) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[indexed[k].idx] = avgRank;
    i = j + 1;
  }
  return ranks;
}

export function spearmanRankIC(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const rx = averageRanks(xs);
  const ry = averageRanks(ys);
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i++) {
    meanX += rx[i];
    meanY += ry[i];
  }
  meanX /= n;
  meanY /= n;
  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i] - meanX;
    const dy = ry[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  const denom = Math.sqrt(varX * varY);
  return denom > 1e-12 ? cov / denom : null;
}

function mean(arr) {
  if (!arr.length) return null;
  return arr.reduce((sum, x) => sum + x, 0) / arr.length;
}

function stdDev(arr) {
  if (arr.length < 2) return null;
  const m = mean(arr);
  const variance = arr.reduce((sum, x) => sum + (x - m) * (x - m), 0) / arr.length;
  return Math.sqrt(variance);
}

function classifyFactorStatus(meanIC, avgLsReturn) {
  if (meanIC === null) return { status: 'nodata', statusLabel: '样本不足' };
  if (meanIC >= 0.04 && (avgLsReturn === null || avgLsReturn > 0)) {
    return { status: 'strong', statusLabel: '强势有效' };
  }
  if (meanIC >= 0.015) {
    return { status: 'positive', statusLabel: '偏有效' };
  }
  if (meanIC > -0.02) {
    return { status: 'decay', statusLabel: '近期钝化' };
  }
  return { status: 'reversed', statusLabel: '反转失效' };
}

/**
 * Evaluate the 5 AF_1118 factors across a universe of OKX coins.
 *
 * @param {Array<{instId: string, symbol?: string, last?: number, volCcy24h?: number, change24h?: number, candles: Array}>} rawCoins
 * @param {object} options
 * @param {boolean} [options.closedOnly=true]
 * @param {boolean} [options.weightRecent=false]
 * @param {number} [options.halfLifeBars=5]
 * @param {number} [options.horizon=1] Forward return bars (T+1, T+3, T+5)
 * @param {number} [options.lookback=30] Rolling evaluation window in bars
 * @param {string} [options.sortBy='ic'] 'ic' | 'ls' | 'top5' | 'icir'
 */
export function evaluateFactorUniverse(rawCoins, options = {}) {
  const closedOnly = options.closedOnly !== false;
  const weightRecent = Boolean(options.weightRecent);
  const halfLifeBars = Number.isFinite(Number(options.halfLifeBars)) && Number(options.halfLifeBars) >= 0.5
    ? Number(options.halfLifeBars)
    : 5.0;
  const horizon = Math.max(1, Math.min(20, Math.round(Number(options.horizon) || 1)));
  const lookback = Math.max(5, Math.min(90, Math.round(Number(options.lookback) || 30)));
  const sortBy = ['ic', 'ls', 'top5', 'icir'].includes(options.sortBy) ? options.sortBy : 'ic';

  const prepared = [];
  const tsCounts = new Map();

  for (const coin of Array.isArray(rawCoins) ? rawCoins : []) {
    const series = computeFactorSeries(coin.candles, { closedOnly, weightRecent, halfLifeBars });
    if (!series.length) continue;
    const byTs = new Map();
    for (const point of series) {
      byTs.set(point.ts, point);
      tsCounts.set(point.ts, (tsCounts.get(point.ts) || 0) + 1);
    }
    prepared.push({
      instId: coin.instId,
      symbol: coin.symbol || String(coin.instId || '').split('-')[0],
      last: Number.isFinite(Number(coin.last)) ? Number(coin.last) : series[series.length - 1].close,
      volCcy24h: Number.isFinite(Number(coin.volCcy24h)) ? Number(coin.volCcy24h) : null,
      change24h: Number.isFinite(Number(coin.change24h)) ? Number(coin.change24h) : null,
      series,
      byTs,
    });
  }

  if (!prepared.length) {
    return {
      latestTs: null,
      coinCount: 0,
      horizon,
      lookback,
      leaderboard: [],
      coins: [],
    };
  }

  // Build aligned timeline of timestamps present in at least 40% of the universe (min 3 coins).
  const minCoinsPerDate = Math.max(3, Math.ceil(prepared.length * 0.4));
  const timeline = [...tsCounts.entries()]
    .filter(([, count]) => count >= minCoinsPerDate)
    .map(([ts]) => ts)
    .sort((a, b) => a - b);

  const latestTs = timeline.length ? timeline[timeline.length - 1] : prepared[0].series[prepared[0].series.length - 1].ts;

  // 1. Latest cross-section per coin
  const coinRows = prepared.map(coin => {
    const latest = coin.byTs.get(latestTs) || coin.series[coin.series.length - 1];
    const idx = coin.series.indexOf(latest);
    const prevClose = idx > 0 ? coin.series[idx - 1].close : null;
    const barChange = prevClose > 0 ? (latest.close / prevClose - 1) : null;
    return {
      instId: coin.instId,
      symbol: coin.symbol,
      last: coin.last,
      close: latest.close,
      ts: latest.ts,
      volCcy24h: coin.volCcy24h,
      change24h: coin.change24h ?? barChange,
      barCount: coin.series.length,
      prevHigh: latest.prevHigh,
      prevLow: latest.prevLow,
      rangePosition: latest.rangePosition,
      brk: latest.brk,
      rm12: latest.rm12,
      seq: latest.seq,
      cmf: latest.cmf,
      dti: latest.dti,
      ranks: {},
      percentiles: {},
      totals: {},
      compositeScore: null,
    };
  });

  // Cross-sectional ranks & percentiles on latest snapshot
  const topSymbolsByFactor = {};
  for (const meta of FACTOR_META) {
    const valid = coinRows
      .filter(row => Number.isFinite(row[meta.key]))
      .sort((a, b) => b[meta.key] - a[meta.key]);
    const total = valid.length;
    valid.forEach((row, index) => {
      const rank = index + 1;
      row.ranks[meta.key] = rank;
      row.totals[meta.key] = total;
      row.percentiles[meta.key] = total > 1 ? ((total - rank) / (total - 1)) * 100 : 100;
    });
    topSymbolsByFactor[meta.key] = valid.slice(0, 3).map(row => row.symbol);
  }

  for (const row of coinRows) {
    const pcts = FACTOR_META.map(m => row.percentiles[m.key]).filter(Number.isFinite);
    row.compositeScore = pcts.length ? mean(pcts) : null;
  }

  // 2. Rolling factor effectiveness over the last `lookback` evaluable dates
  const evalEndIndex = timeline.length - 1 - horizon;
  const evalStartIndex = Math.max(0, evalEndIndex - lookback + 1);
  const recent7Start = Math.max(0, evalEndIndex - 7 + 1);

  const leaderboard = FACTOR_META.map(meta => {
    const ics = [];
    const recent7Ics = [];
    const lsReturns = [];
    const topReturns = [];
    const bottomReturns = [];
    const top5Returns = [];
    let cumLsNav = 1.0;

    for (let t = evalStartIndex; t <= evalEndIndex; t++) {
      const tsNow = timeline[t];
      const tsFwd = timeline[t + horizon];
      const pairs = [];

      for (const coin of prepared) {
        const pNow = coin.byTs.get(tsNow);
        const pFwd = coin.byTs.get(tsFwd);
        if (!pNow || !pFwd) continue;
        const factorVal = pNow[meta.key];
        if (!Number.isFinite(factorVal) || !(pNow.close > 0) || !(pFwd.close > 0)) continue;
        const fwdRet = pFwd.close / pNow.close - 1;
        pairs.push({ factorVal, fwdRet });
      }

      if (pairs.length < 5) continue;
      const ic = spearmanRankIC(pairs.map(p => p.factorVal), pairs.map(p => p.fwdRet));
      if (ic !== null) {
        ics.push(ic);
        if (t >= recent7Start) recent7Ics.push(ic);
      }

      pairs.sort((a, b) => b.factorVal - a.factorVal);
      const bucketSize = Math.max(1, Math.floor(pairs.length * 0.2));
      const topSlice = pairs.slice(0, bucketSize);
      const bottomSlice = pairs.slice(pairs.length - bucketSize);
      const top5Slice = pairs.slice(0, Math.min(5, pairs.length));

      const topRet = mean(topSlice.map(p => p.fwdRet));
      const botRet = mean(bottomSlice.map(p => p.fwdRet));
      const top5Ret = mean(top5Slice.map(p => p.fwdRet));
      const ls = topRet - botRet;

      topReturns.push(topRet);
      bottomReturns.push(botRet);
      top5Returns.push(top5Ret);
      lsReturns.push(ls);
      // Overlap-adjusted portfolio growth (1 / horizon rebalanced each step).
      cumLsNav *= Math.max(0.01, 1 + ls / horizon);
    }

    const meanIC = mean(ics);
    const stdIC = stdDev(ics);
    const icir = meanIC !== null && stdIC !== null && stdIC > 1e-12 ? meanIC / stdIC : null;
    const icWinRate = ics.length ? ics.filter(x => x > 0).length / ics.length : null;
    const avgLsReturn = mean(lsReturns);
    const avgTopReturn = mean(topReturns);
    const avgBottomReturn = mean(bottomReturns);
    const avgTop5Return = mean(top5Returns);
    const cumLsReturn = lsReturns.length ? cumLsNav - 1 : null;
    const recent7IC = mean(recent7Ics);
    const { status, statusLabel } = classifyFactorStatus(meanIC, avgLsReturn);

    return {
      ...meta,
      periods: ics.length,
      meanIC,
      icir,
      icWinRate,
      avgLsReturn,
      cumLsReturn,
      avgTopReturn,
      avgBottomReturn,
      avgTop5Return,
      recent7IC,
      status,
      statusLabel,
      topSymbols: topSymbolsByFactor[meta.key] || [],
    };
  });

  const metricForSort = item => {
    if (sortBy === 'ls') return item.avgLsReturn ?? -Infinity;
    if (sortBy === 'top5') return item.avgTop5Return ?? -Infinity;
    if (sortBy === 'icir') return item.icir ?? -Infinity;
    return item.meanIC ?? -Infinity;
  };

  leaderboard.sort((a, b) => metricForSort(b) - metricForSort(a));
  leaderboard.forEach((item, index) => {
    item.rank = index + 1;
  });

  return {
    latestTs,
    coinCount: coinRows.length,
    horizon,
    lookback,
    leaderboard,
    coins: coinRows,
  };
}
