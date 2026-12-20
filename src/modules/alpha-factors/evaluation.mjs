// Cross-sectional factor ranking & rolling factor effectiveness (Rank IC, ICIR, Long-Short spread).
// Pure computation module — no DOM or network access.

import {
  FACTOR_META,
  attachFundingCarry,
  attachResidualMomentum,
  computeFactorSeries,
  parseOkxFundingHistory,
} from './factors.mjs';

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

function sampleStdDev(arr) {
  if (arr.length < 2) return null;
  const m = mean(arr);
  const variance = arr.reduce((sum, x) => sum + (x - m) * (x - m), 0) / (arr.length - 1);
  return Math.sqrt(variance);
}

// Tie-safe equal-weight mean of the top or bottom `bucketSize` items sorted by `factorVal`.
// Prevents hidden array-order (e.g., volume) bias when multiple coins share identical factor values.
function bucketMean(sortedPairs, bucketSize, fromTop = true) {
  const n = sortedPairs.length;
  if (!n || bucketSize <= 0) return null;
  const ordered = fromTop ? sortedPairs : [...sortedPairs].reverse();
  const limit = Math.min(bucketSize, n);
  const boundaryVal = ordered[limit - 1].factorVal;

  let strictlyInsideSum = 0;
  let strictlyInsideCount = 0;
  let tieSum = 0;
  let tieCount = 0;

  for (let i = 0; i < n; i++) {
    const { factorVal, fwdRet } = ordered[i];
    const strictlyBetter = fromTop ? factorVal > boundaryVal : factorVal < boundaryVal;
    if (strictlyBetter) {
      strictlyInsideSum += fwdRet;
      strictlyInsideCount++;
    } else if (factorVal === boundaryVal) {
      tieSum += fwdRet;
      tieCount++;
    } else {
      break;
    }
  }

  const slotsLeft = limit - strictlyInsideCount;
  if (slotsLeft <= 0 || tieCount === 0) return strictlyInsideSum / limit;
  const tieMean = tieSum / tieCount;
  return (strictlyInsideSum + slotsLeft * tieMean) / limit;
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
  const confirmedTsCounts = new Map();

  for (const coin of Array.isArray(rawCoins) ? rawCoins : []) {
    const series = computeFactorSeries(coin.candles, { closedOnly, weightRecent, halfLifeBars });
    if (!series.length) continue;
    const byTs = new Map();
    for (const point of series) {
      byTs.set(point.ts, point);
      tsCounts.set(point.ts, (tsCounts.get(point.ts) || 0) + 1);
      if (point.confirmed !== false) {
        confirmedTsCounts.set(point.ts, (confirmedTsCounts.get(point.ts) || 0) + 1);
      }
    }
    prepared.push({
      instId: coin.instId,
      symbol: coin.symbol || String(coin.instId || '').split('-')[0],
      last: Number.isFinite(Number(coin.last)) ? Number(coin.last) : series[series.length - 1].close,
      volCcy24h: Number.isFinite(Number(coin.volCcy24h)) ? Number(coin.volCcy24h) : null,
      change24h: Number.isFinite(Number(coin.change24h)) ? Number(coin.change24h) : null,
      fundingHistory: parseOkxFundingHistory(coin.fundingHistory),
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

  // Infer candle step duration robustly (minimum positive diff across recent bars)
  // so a single missing bar never shifts funding-rate window alignment.
  let barStepMs = Infinity;
  for (const coin of prepared) {
    const len = coin.series.length;
    const start = Math.max(1, len - 10);
    for (let i = start; i < len; i++) {
      const diff = coin.series[i].ts - coin.series[i - 1].ts;
      if (diff > 0 && diff < barStepMs) barStepMs = diff;
    }
  }
  if (!Number.isFinite(barStepMs)) barStepMs = 86400000;

  // Build benchmark log-return map for RESMOM20: prefer BTC, else equal-weight universe mean.
  const btcCoin = prepared.find(c => c.symbol === 'BTC');
  const benchmarkLogRetByTs = new Map();
  if (btcCoin) {
    for (const point of btcCoin.series) {
      if (Number.isFinite(point.logRet)) benchmarkLogRetByTs.set(point.ts, point.logRet);
    }
  } else {
    const retBuckets = new Map();
    for (const coin of prepared) {
      for (const point of coin.series) {
        if (!Number.isFinite(point.logRet)) continue;
        if (!retBuckets.has(point.ts)) retBuckets.set(point.ts, []);
        retBuckets.get(point.ts).push(point.logRet);
      }
    }
    for (const [ts, rets] of retBuckets.entries()) {
      benchmarkLogRetByTs.set(ts, mean(rets));
    }
  }

  for (const coin of prepared) {
    attachResidualMomentum(coin.series, benchmarkLogRetByTs, 20);
    if (coin.fundingHistory.length) {
      attachFundingCarry(coin.series, coin.fundingHistory, barStepMs);
    }
  }

  // Build aligned timeline for display (latest bar) and strictly-confirmed timeline for historical IC/returns.
  const minCoinsPerDate = Math.max(3, Math.ceil(prepared.length * 0.4));
  const timeline = [...tsCounts.entries()]
    .filter(([, count]) => count >= minCoinsPerDate)
    .map(([ts]) => ts)
    .sort((a, b) => a - b);
  const evalTimeline = [...confirmedTsCounts.entries()]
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
      resmom: latest.resmom,
      carry: latest.carry,
      latestFundingRate: coin.fundingHistory.length ? coin.fundingHistory[coin.fundingHistory.length - 1].rate : null,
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

  // 2. Rolling factor effectiveness over the last `lookback` strictly-confirmed evaluable dates
  const evalEndIndex = evalTimeline.length - 1 - horizon;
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
      const tsNow = evalTimeline[t];
      const tsFwd = evalTimeline[t + horizon];
      const pairs = [];

      for (const coin of prepared) {
        const pNow = coin.byTs.get(tsNow);
        const pFwd = coin.byTs.get(tsFwd);
        if (!pNow || !pFwd || pNow.confirmed === false || pFwd.confirmed === false) continue;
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
      const topRet = bucketMean(pairs, bucketSize, true);
      const botRet = bucketMean(pairs, bucketSize, false);
      const top5Ret = bucketMean(pairs, Math.min(5, pairs.length), true);
      const ls = topRet - botRet;

      topReturns.push(topRet);
      bottomReturns.push(botRet);
      top5Returns.push(top5Ret);
      lsReturns.push(ls);
      // Overlap-adjusted portfolio growth (1 / horizon rebalanced each step).
      cumLsNav *= Math.max(0.01, 1 + ls / horizon);
    }

    const meanIC = mean(ics);
    const stdIC = sampleStdDev(ics);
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
