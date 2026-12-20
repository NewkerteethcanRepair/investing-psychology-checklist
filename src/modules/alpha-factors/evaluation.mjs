// Cross-sectional AF_1118 5-factor ranking, multi-exchange fusion (OKX + Binance),
// and Newey-West overlap-adjusted rolling factor effectiveness (Rank IC, t-stat, p-value, Long-Short).
// Pure computation module — no DOM or network access.

import { FACTOR_META, computeFactorSeries } from './factors.mjs';

const FACTOR_KEYS = FACTOR_META.map(m => m.key);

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

// Log-gamma (Lanczos approximation) for exact regularized incomplete beta & Student-t p-values.
function logGamma(z) {
  const coeffs = [
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < coeffs.length; i++) {
    x += coeffs[i] / (shifted + i + 1);
  }
  const t = shifted + coeffs.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}

function betaContinuedFraction(a, b, x) {
  const maxIter = 200;
  const eps = 3e-12;
  const fpMin = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

function regularizedBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b;
}

export function studentTTwoTailedP(tStat, df) {
  if (!Number.isFinite(tStat) || !Number.isFinite(df) || df < 1) return null;
  const absT = Math.abs(tStat);
  if (absT === 0) return 1;
  const x = df / (df + absT * absT);
  return Math.min(1, Math.max(0, regularizedBeta(x, df / 2, 0.5)));
}

/**
 * Newey-West (HAC, Bartlett kernel) one-sample t-test for the mean of an IC series
 * with overlapping forward horizon `horizon` (maxLag = horizon - 1).
 * Reduces identically to standard Student-t when horizon = 1.
 */
export function neweyWestTTest(series, horizon = 1) {
  const n = series.length;
  if (n < 3) return { tStat: null, pValue: null, se: null, lags: 0 };
  const m = mean(series);
  const u = series.map(v => v - m);
  const maxLag = Math.max(0, Math.min(n - 2, Math.round(horizon) - 1));

  let gamma0 = 0;
  for (let t = 0; t < n; t++) gamma0 += u[t] * u[t];
  gamma0 /= n;

  let lrv = gamma0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let gamma = 0;
    for (let t = lag; t < n; t++) gamma += u[t] * u[t - lag];
    gamma /= n;
    const weight = 1 - lag / (maxLag + 1);
    lrv += 2 * weight * gamma;
  }

  // Small-sample correction n / (n - 1) matches sample variance identically at maxLag = 0.
  const adjustedLrv = Math.max(0, (lrv * n) / (n - 1));
  const se = Math.sqrt(adjustedLrv / n);
  if (!(se > 1e-12)) {
    if (Math.abs(m) < 1e-12) return { tStat: 0, pValue: 1, se: 0, lags: maxLag };
    return { tStat: m > 0 ? 99.99 : -99.99, pValue: 0, se: 0, lags: maxLag };
  }
  const tStat = m / se;
  const pValue = studentTTwoTailedP(tStat, n - 1);
  return { tStat, pValue, se, lags: maxLag };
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

function classifyFactorRegime(meanIC, avgLsReturn, periods, horizon) {
  const minPeriods = Math.max(10, horizon * 2);
  if (meanIC === null || periods < minPeriods) {
    return { status: 'nodata', statusLabel: '样本不足' };
  }
  if (meanIC >= 0.03 && (avgLsReturn === null || avgLsReturn > 0)) {
    return { status: 'strong', statusLabel: '顺风强势' };
  }
  if (meanIC >= 0.015) {
    return { status: 'positive', statusLabel: '偏强运行' };
  }
  if (meanIC > -0.02) {
    return { status: 'neutral', statusLabel: '常规震荡' };
  }
  return { status: 'headwind', statusLabel: '阶段逆风' };
}

/**
 * Compute AF_1118 factors independently on each available exchange (avoiding contract vs coin
 * volume unit distortion in CMF20), then fuse by equal-weight mean at every aligned UTC date.
 */
function buildFusedCoinSeries(coin, factorOptions) {
  const exchangeEntries = [];
  if (coin.exchanges && typeof coin.exchanges === 'object') {
    for (const [exName, rawCandles] of Object.entries(coin.exchanges)) {
      if (!Array.isArray(rawCandles) || !rawCandles.length) continue;
      const series = computeFactorSeries(rawCandles, factorOptions);
      if (!series.length) continue;
      const byTs = new Map(series.map(p => [p.ts, p]));
      exchangeEntries.push({ name: exName, series, byTs });
    }
  } else if (Array.isArray(coin.candles) && coin.candles.length) {
    const series = computeFactorSeries(coin.candles, factorOptions);
    if (series.length) {
      const byTs = new Map(series.map(p => [p.ts, p]));
      exchangeEntries.push({ name: coin.exchange || 'okx', series, byTs });
    }
  }

  if (!exchangeEntries.length) return { series: [], exchangeNames: [] };
  if (exchangeEntries.length === 1) {
    const single = exchangeEntries[0];
    return {
      exchangeNames: [single.name],
      series: single.series.map(p => ({
        ...p,
        byExchange: {
          [single.name]: {
            close: p.close,
            brk: p.brk,
            rm12: p.rm12,
            seq: p.seq,
            cmf: p.cmf,
            dti: p.dti,
          },
        },
      })),
    };
  }

  const allTs = new Set();
  for (const ex of exchangeEntries) {
    for (const p of ex.series) allTs.add(p.ts);
  }
  const sortedTs = [...allTs].sort((a, b) => a - b);
  const fused = [];

  for (const ts of sortedTs) {
    const points = [];
    const byExchange = {};
    for (const ex of exchangeEntries) {
      const p = ex.byTs.get(ts);
      if (!p) continue;
      points.push(p);
      byExchange[ex.name] = {
        close: p.close,
        brk: p.brk,
        rm12: p.rm12,
        seq: p.seq,
        cmf: p.cmf,
        dti: p.dti,
      };
    }
    if (!points.length) continue;
    const close = mean(points.map(p => p.close).filter(Number.isFinite));
    const prevHighVals = points.map(p => p.prevHigh).filter(Number.isFinite);
    const prevLowVals = points.map(p => p.prevLow).filter(Number.isFinite);
    const prevHigh = prevHighVals.length ? mean(prevHighVals) : null;
    const prevLow = prevLowVals.length ? mean(prevLowVals) : null;

    let rangePosition = 'unknown';
    if (prevHigh !== null && prevLow !== null && Number.isFinite(close)) {
      if (close > prevHigh) rangePosition = 'above';
      else if (close < prevLow) rangePosition = 'below';
      else rangePosition = 'inside';
    }

    const row = {
      ts,
      close,
      prevHigh,
      prevLow,
      rangePosition,
      confirmed: points.every(p => p.confirmed !== false),
      exchangeCount: points.length,
      byExchange,
    };

    for (const key of FACTOR_KEYS) {
      const vals = points.map(p => p[key]).filter(Number.isFinite);
      row[key] = vals.length ? mean(vals) : null;
    }

    fused.push(row);
  }

  return {
    series: fused,
    exchangeNames: exchangeEntries.map(ex => ex.name),
  };
}

/**
 * Evaluate the AF_1118 5 factors across a single- or dual-exchange universe.
 *
 * @param {Array<{instId?: string, symbol: string, last?: number, volCcy24h?: number, change24h?: number, candles?: Array, exchanges?: {okx?: Array, binance?: Array}}>} rawCoins
 * @param {object} options
 * @param {boolean} [options.closedOnly=true]
 * @param {boolean} [options.weightRecent=false]
 * @param {number} [options.halfLifeBars=5]
 * @param {number} [options.horizon=7] Forward return bars (T+1, T+5, T+7)
 * @param {number} [options.lookback=120] Rolling evaluation window in bars
 * @param {string} [options.sortBy='tstat'] 'tstat' | 'ic' | 'ls' | 'top5' | 'icir'
 */
export function evaluateFactorUniverse(rawCoins, options = {}) {
  const closedOnly = options.closedOnly !== false;
  const weightRecent = Boolean(options.weightRecent);
  const halfLifeBars = Number.isFinite(Number(options.halfLifeBars)) && Number(options.halfLifeBars) >= 0.5
    ? Number(options.halfLifeBars)
    : 5.0;
  const horizon = Math.max(1, Math.min(20, Math.round(Number(options.horizon) || 7)));
  const lookback = Math.max(5, Math.min(220, Math.round(Number(options.lookback) || 120)));
  const sortBy = ['ic', 'ls', 'top5', 'icir', 'tstat'].includes(options.sortBy) ? options.sortBy : 'ic';

  const factorOptions = { closedOnly, weightRecent, halfLifeBars };
  const prepared = [];
  const tsCounts = new Map();
  const confirmedTsCounts = new Map();

  for (const coin of Array.isArray(rawCoins) ? rawCoins : []) {
    const { series, exchangeNames } = buildFusedCoinSeries(coin, factorOptions);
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
      instId: coin.instId || coin.symbol,
      symbol: coin.symbol || String(coin.instId || '').split('-')[0],
      last: Number.isFinite(Number(coin.last)) ? Number(coin.last) : series[series.length - 1].close,
      volCcy24h: Number.isFinite(Number(coin.volCcy24h)) ? Number(coin.volCcy24h) : null,
      change24h: Number.isFinite(Number(coin.change24h)) ? Number(coin.change24h) : null,
      exchanges: exchangeNames,
      series,
      byTs,
    });
  }

  if (!prepared.length) {
    return {
      latestTs: null,
      coinCount: 0,
      dualExchangeCount: 0,
      horizon,
      lookback,
      leaderboard: [],
      coins: [],
    };
  }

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
      exchanges: coin.exchanges,
      dualExchange: coin.exchanges.length >= 2,
      byExchange: latest.byExchange || {},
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

  // 2. Rolling factor regime & health monitoring over the last `lookback` strictly-confirmed dates
  const evalEndIndex = evalTimeline.length - 1 - horizon;
  const evalStartIndex = Math.max(0, evalEndIndex - lookback + 1);
  const recent30Start = Math.max(0, evalEndIndex - 30 + 1);

  const leaderboard = FACTOR_META.map(meta => {
    const ics = [];
    const recent30Ics = [];
    const lsReturns = [];
    const topReturns = [];
    const bottomReturns = [];
    const top5Returns = [];
    let cumLsNav = 1.0;
    let peakLsNav = 1.0;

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
        if (t >= recent30Start) recent30Ics.push(ic);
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
      cumLsNav *= Math.max(0.01, 1 + ls / horizon);
      if (cumLsNav > peakLsNav) peakLsNav = cumLsNav;
    }

    const meanIC = mean(ics);
    const stdIC = sampleStdDev(ics);
    const icir = meanIC !== null && stdIC !== null && stdIC > 1e-12 ? meanIC / stdIC : null;
    const { tStat, pValue, lags: nwLags } = neweyWestTTest(ics, horizon);
    const icWinRate = ics.length ? ics.filter(x => x > 0).length / ics.length : null;
    const avgLsReturn = mean(lsReturns);
    const avgTopReturn = mean(topReturns);
    const avgBottomReturn = mean(bottomReturns);
    const avgTop5Return = mean(top5Returns);
    const cumLsReturn = lsReturns.length ? cumLsNav - 1 : null;
    const currentDrawdown = lsReturns.length && peakLsNav > 0 ? cumLsNav / peakLsNav - 1 : null;
    const recent30IC = mean(recent30Ics);
    const icMomentum = recent30IC !== null && meanIC !== null ? recent30IC - meanIC : null;
    const { status, statusLabel } = classifyFactorRegime(meanIC, avgLsReturn, ics.length, horizon);

    return {
      ...meta,
      periods: ics.length,
      meanIC,
      icir,
      tStat,
      pValue,
      nwLags,
      icWinRate,
      avgLsReturn,
      cumLsReturn,
      currentDrawdown,
      avgTopReturn,
      avgBottomReturn,
      avgTop5Return,
      recent30IC,
      icMomentum,
      status,
      statusLabel,
      topSymbols: topSymbolsByFactor[meta.key] || [],
    };
  });

  const metricForSort = item => {
    if (sortBy === 'tstat') return item.tStat ?? -Infinity;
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
    dualExchangeCount: coinRows.filter(c => c.dualExchange).length,
    horizon,
    lookback,
    leaderboard,
    coins: coinRows,
  };
}
