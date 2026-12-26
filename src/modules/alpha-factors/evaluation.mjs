// Cross-sectional 7-factor (AF_1118 5 core + RESMOM20 + CARRY3D) dual-exchange (OKX + Binance)
// ranking and Newey-West overlap-adjusted statistical & regime monitoring engine.
// Strictly isolates asset classes (crypto vs stock) and never sum-accumulates volumes across exchanges.

import {
  FACTOR_META,
  attachResidualMomentum,
  computeFactorSeries,
  computeFundingCarryAtTs,
  computeOiDivergenceAtTs,
  computeSmartMoneyAtTs,
  parseFundingHistory,
  parseTimeValueSeries,
} from './factors.mjs';

const CORE_KEYS = FACTOR_META.filter(m => !m.extension).map(m => m.key);

export const OBSERVATION_FACTOR_KEYS = Object.freeze(['cmf', 'dti']);
const OBSERVATION_SET = new Set(OBSERVATION_FACTOR_KEYS);

export const ADAPTIVE_MAX_WEIGHT = 0.40;

export const SCORE_WEIGHT_MODES = Object.freeze({
  adaptive: {
    key: 'adaptive',
    label: '实盘有效加权（推荐 · 按 NW t 值）',
    shortLabel: '实盘有效',
    description: '按历史已收盘窗口 NW t 值动态配权（辅近 30 日顺逆风微调）：负 t 值/负 IC 因子自动归 0% 仅观察，单因子权重封顶 40% 防单点失效；无正因子时自动回退天气配比',
  },
  regime: {
    key: 'regime',
    label: '大盘天气自适应',
    shortLabel: '天气自适应',
    description: '按实时基准趋势（20/50日均线）、池内宽度与波动率自动切换先验权重：顺风偏动量趋势，弱势/高波自动拉高 DTI 与防御因子，不写死 0%',
  },
  core: {
    key: 'core',
    label: '核心聚焦（CMF/DTI 仅观察）',
    shortLabel: '核心聚焦',
    description: 'CMF20 与 DTI 20/60 降为仅观察（0% 权重，保留原始值与 IC 监控），综合分仅按核心因子等权计算',
  },
  damped: {
    key: 'damped',
    label: '核心加权（CMF/DTI 降权 0.25×）',
    shortLabel: '核心加权',
    description: '核心因子 1.0×，CMF20 与 DTI 20/60 降为 0.25× 轻权参考',
  },
  equal: {
    key: 'equal',
    label: '原版等权（全因子均权）',
    shortLabel: '原版等权',
    description: '全部因子按 1.0× 原版池内等权分位计算综合分',
  },
});

export const REGIME_RAW_WEIGHTS = Object.freeze({
  trend: Object.freeze({
    brk: 1.3,
    rm12: 1.3,
    seq: 1.0,
    cmf: 0.35,
    dti: 0.35,
    resmom: 1.3,
    carry: 0.9,
    oidiv: 1.1,
    smartls: 0.9,
    volc: 0.5,
  }),
  balanced: Object.freeze({
    brk: 1.0,
    rm12: 1.0,
    seq: 1.1,
    cmf: 0.5,
    dti: 0.75,
    resmom: 1.0,
    carry: 1.1,
    oidiv: 1.2,
    smartls: 1.2,
    volc: 1.0,
  }),
  defensive: Object.freeze({
    brk: 0.5,
    rm12: 0.7,
    seq: 1.3,
    cmf: 0.75,
    dti: 1.5,
    resmom: 0.8,
    carry: 1.4,
    oidiv: 1.3,
    smartls: 1.3,
    volc: 1.3,
  }),
});

export function normalizeScoreMode(mode) {
  return Object.hasOwn(SCORE_WEIGHT_MODES, mode) ? mode : 'adaptive';
}

function applyMaxWeightCap(rawMap, maxCap) {
  const keys = Object.keys(rawMap);
  const active = keys.filter(k => rawMap[k] > 0);
  const out = Object.fromEntries(keys.map(k => [k, 0]));
  if (!active.length) return out;
  const cap = Math.max(maxCap, 1 / active.length);
  let remainingWeight = 1;
  let pool = [...active];

  while (pool.length) {
    const poolSum = pool.reduce((sum, k) => sum + rawMap[k], 0);
    if (!(poolSum > 0)) break;
    let cappedAny = false;
    const nextPool = [];
    for (const k of pool) {
      const w = (rawMap[k] / poolSum) * remainingWeight;
      if (w > cap + 1e-12) {
        out[k] = cap;
        remainingWeight -= cap;
        cappedAny = true;
      } else {
        nextPool.push(k);
      }
    }
    if (!cappedAny) {
      for (const k of pool) {
        out[k] = (rawMap[k] / poolSum) * remainingWeight;
      }
      break;
    }
    pool = nextPool;
  }
  return out;
}

export function resolveFactorWeights(
  activeKeys = [],
  scoreMode = 'adaptive',
  marketWeather = null,
  leaderboard = null,
  { horizon = 5, maxWeight = ADAPTIVE_MAX_WEIGHT } = {},
) {
  const mode = normalizeScoreMode(scoreMode);
  const regimeKey = marketWeather?.state && Object.hasOwn(REGIME_RAW_WEIGHTS, marketWeather.state)
    ? marketWeather.state
    : 'balanced';
  const regimeTable = REGIME_RAW_WEIGHTS[regimeKey];

  if (mode === 'adaptive') {
    const statByKey = new Map((Array.isArray(leaderboard) ? leaderboard : []).map(item => [item.key, item]));
    const minPeriods = Math.max(10, Math.round(horizon) * 2);
    const positiveRaw = {};
    let positiveCount = 0;

    for (const key of activeKeys) {
      const stat = statByKey.get(key);
      const eligible = Boolean(
        stat
        && stat.periods >= minPeriods
        && Number.isFinite(stat.tStat)
        && Number.isFinite(stat.meanIC)
        && stat.tStat > 0
        && stat.meanIC > 0,
      );
      if (eligible) {
        const recentMult = Number.isFinite(stat.recent30IC)
          ? (stat.recent30IC >= 0.05 ? 1.15 : stat.recent30IC <= -0.05 ? 0.75 : 1.0)
          : 1.0;
        positiveRaw[key] = stat.tStat * recentMult;
        positiveCount++;
      } else {
        positiveRaw[key] = 0;
      }
    }

    if (positiveCount > 0) {
      const effectiveCap = positiveCount >= 3
        ? maxWeight
        : positiveCount === 2
          ? Math.max(maxWeight, 0.65)
          : 1.0;
      const normalizedWeights = applyMaxWeightCap(positiveRaw, effectiveCap);
      const rawWeights = {};
      for (const key of activeKeys) {
        rawWeights[key] = normalizedWeights[key] * activeKeys.length;
      }
      return {
        scoreMode: mode,
        regimeState: null,
        adaptiveFallback: false,
        rawWeights,
        normalizedWeights,
      };
    }

    // No positive-t factors in lookback window: fall back safely to regime weather weights.
    const fbRaw = {};
    let fbTotal = 0;
    for (const key of activeKeys) {
      const w = Number.isFinite(regimeTable[key]) ? regimeTable[key] : 1;
      fbRaw[key] = w;
      fbTotal += w;
    }
    const fbNorm = {};
    for (const key of activeKeys) {
      fbNorm[key] = fbTotal > 0 ? fbRaw[key] / fbTotal : 0;
    }
    return {
      scoreMode: mode,
      regimeState: regimeKey,
      adaptiveFallback: true,
      rawWeights: fbRaw,
      normalizedWeights: fbNorm,
    };
  }

  const rawWeights = {};
  let total = 0;
  for (const key of activeKeys) {
    let w = 1;
    if (mode === 'regime') {
      w = Number.isFinite(regimeTable[key]) ? regimeTable[key] : 1;
    } else if (OBSERVATION_SET.has(key)) {
      if (mode === 'core') w = 0;
      else if (mode === 'damped') w = 0.25;
    }
    rawWeights[key] = w;
    total += w;
  }
  const normalizedWeights = {};
  for (const key of activeKeys) {
    normalizedWeights[key] = total > 0 ? rawWeights[key] / total : 0;
  }
  return {
    scoreMode: mode,
    regimeState: mode === 'regime' ? regimeKey : null,
    adaptiveFallback: false,
    rawWeights,
    normalizedWeights,
  };
}

function emaLast(values, period) {
  if (!Array.isArray(values) || values.length < period || period < 1) return null;
  const k = 2 / (period + 1);
  let ema = 0;
  for (let i = 0; i < period; i++) ema += values[i];
  ema /= period;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

/**
 * Detect real-time 1D market weather (zero 180D IC lag) from benchmark EMA20/50 trend,
 * pool breadth (% above 20D EMA), and pool 1D ATR% vs its trailing 60D baseline.
 */
export function detectMarketWeather(prepared, latestTs, assetClass = 'crypto') {
  if (!Array.isArray(prepared) || !prepared.length) return null;
  const cls = assetClass === 'stock' ? 'stock' : 'crypto';
  const btcCoin = cls === 'crypto' ? prepared.find(c => c.symbol === 'BTC') : null;

  let benchmarkLabel = btcCoin ? 'BTC' : (cls === 'stock' ? '股票池等权指数' : '加密池等权指数');
  let benchCloses = [];
  if (btcCoin) {
    benchCloses = btcCoin.series
      .filter(p => (latestTs ? p.ts <= latestTs : true) && Number.isFinite(p.close) && p.close > 0)
      .map(p => p.close);
  } else {
    const retBuckets = new Map();
    for (const coin of prepared) {
      for (const p of coin.series) {
        if (latestTs && p.ts > latestTs) continue;
        if (!Number.isFinite(p.logRet)) continue;
        if (!retBuckets.has(p.ts)) retBuckets.set(p.ts, []);
        retBuckets.get(p.ts).push(p.logRet);
      }
    }
    const sortedTs = [...retBuckets.keys()].sort((a, b) => a - b);
    let idxVal = 100;
    benchCloses = [idxVal];
    for (const ts of sortedTs) {
      const avgRet = mean(retBuckets.get(ts));
      if (Number.isFinite(avgRet)) {
        idxVal *= Math.exp(avgRet);
        benchCloses.push(idxVal);
      }
    }
  }

  const benchClose = benchCloses.length ? benchCloses[benchCloses.length - 1] : null;
  const ema20 = benchCloses.length >= 20 ? emaLast(benchCloses, 20) : null;
  const ema50 = benchCloses.length >= 50 ? emaLast(benchCloses, 50) : null;

  let benchmarkTrend = 'range';
  if (Number.isFinite(benchClose) && Number.isFinite(ema20)) {
    if (benchClose > ema20 && (ema50 === null || ema20 >= ema50)) benchmarkTrend = 'up';
    else if (benchClose < ema20 && (ema50 === null || ema20 <= ema50)) benchmarkTrend = 'down';
  }

  // Pool breadth: fraction of assets currently above their own 20D EMA.
  let aboveCount = 0;
  let breadthTotal = 0;
  const latestAtrs = [];
  const baselineAtrs = [];
  for (const coin of prepared) {
    const validSeries = coin.series.filter(p => (latestTs ? p.ts <= latestTs : true) && Number.isFinite(p.close) && p.close > 0);
    if (!validSeries.length) continue;
    const latestPoint = validSeries[validSeries.length - 1];
    if (validSeries.length >= 20) {
      const cEma20 = emaLast(validSeries.map(p => p.close), 20);
      if (Number.isFinite(cEma20)) {
        breadthTotal++;
        if (latestPoint.close > cEma20) aboveCount++;
      }
    }
    if (Number.isFinite(latestPoint.atr14Pct) && latestPoint.atr14Pct > 0) {
      latestAtrs.push(latestPoint.atr14Pct);
    }
    const recentAtrVals = validSeries
      .slice(-60)
      .map(p => p.atr14Pct)
      .filter(v => Number.isFinite(v) && v > 0);
    if (recentAtrVals.length >= 10) {
      baselineAtrs.push(mean(recentAtrVals));
    }
  }

  const aboveEma20Ratio = breadthTotal > 0 ? aboveCount / breadthTotal : null;
  const poolAtr1dPct = latestAtrs.length ? mean(latestAtrs) : null;
  const baselineAtr1dPct = baselineAtrs.length ? mean(baselineAtrs) : null;
  const volRatio = Number.isFinite(poolAtr1dPct) && Number.isFinite(baselineAtr1dPct) && baselineAtr1dPct > 1e-6
    ? poolAtr1dPct / baselineAtr1dPct
    : null;

  const absHighVol = Number.isFinite(poolAtr1dPct) && (cls === 'crypto' ? poolAtr1dPct >= 0.065 : poolAtr1dPct >= 0.045);
  const highVol = (Number.isFinite(volRatio) && volRatio >= 1.25) || absHighVol;

  let state = 'balanced';
  if (benchmarkTrend === 'down' || (aboveEma20Ratio !== null && aboveEma20Ratio <= 0.35) || highVol) {
    state = 'defensive';
  } else if (benchmarkTrend === 'up' && !highVol && (aboveEma20Ratio === null || aboveEma20Ratio >= 0.55)) {
    state = 'trend';
  }

  const stateMeta = {
    trend: {
      label: '趋势顺风',
      tagType: 'success',
      tiltText: '动量/趋势主导，DTI/CMF 保持 0.35× 轻底权',
    },
    balanced: {
      label: '常规震荡',
      tagType: 'info',
      tiltText: '动量与防御均衡配置，DTI 0.75× / SEQ·CARRY 1.1×',
    },
    defensive: {
      label: '弱势/高波防御',
      tagType: 'warning',
      tiltText: '拉高 DTI 1.5× / CARRY 1.4× / SEQ 1.3×，压低 BRK20 0.5× 防假突破',
    },
  }[state];

  const trendText = benchmarkTrend === 'up'
    ? `${benchmarkLabel} 站上 20/50日线`
    : benchmarkTrend === 'down'
      ? `${benchmarkLabel} 跌破均线偏弱`
      : `${benchmarkLabel} 均线缠绕震荡`;
  const breadthText = aboveEma20Ratio !== null ? `池内 ${Math.round(aboveEma20Ratio * 100)}% 标的在 20日线上方` : '';
  const volText = Number.isFinite(poolAtr1dPct)
    ? `1D 均波幅 ${(poolAtr1dPct * 100).toFixed(1)}%${highVol ? '（偏高）' : '（正常）'}`
    : '';
  const summary = [trendText, breadthText, volText, stateMeta.tiltText].filter(Boolean).join(' · ');

  return {
    state,
    label: stateMeta.label,
    tagType: stateMeta.tagType,
    benchmark: benchmarkLabel,
    benchmarkTrend,
    aboveEma20Ratio,
    poolAtr1dPct,
    baselineAtr1dPct,
    volRatio,
    highVol,
    summary,
  };
}

function weightedPercentileMean(percentiles, keys, rawWeights) {
  let weightedSum = 0;
  let weightTotal = 0;
  for (const k of keys) {
    const val = percentiles?.[k];
    const w = Number(rawWeights?.[k] ?? 0);
    if (!Number.isFinite(val) || !(w > 0)) continue;
    weightedSum += val * w;
    weightTotal += w;
  }
  return weightTotal > 0 ? weightedSum / weightTotal : null;
}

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

// Log-gamma (Lanczos approximation) for exact Student-t two-tailed p-values.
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

function bucketMean(sortedPairs, bucketSize, fromTop = true, field = 'fwdRet') {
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
    const pair = ordered[i];
    const { factorVal } = pair;
    const metric = pair[field];
    if (!Number.isFinite(metric)) continue;
    const strictlyBetter = fromTop ? factorVal > boundaryVal : factorVal < boundaryVal;
    if (strictlyBetter) {
      strictlyInsideSum += metric;
      strictlyInsideCount++;
    } else if (factorVal === boundaryVal) {
      tieSum += metric;
      tieCount++;
    } else {
      break;
    }
  }

  const slotsLeft = limit - strictlyInsideCount;
  if (slotsLeft <= 0 || tieCount === 0) return strictlyInsideCount > 0 ? strictlyInsideSum / strictlyInsideCount : null;
  const tieMean = tieSum / tieCount;
  return (strictlyInsideSum + slotsLeft * tieMean) / limit;
}

function classifyFactorState(meanIC, avgLsReturn, tStat, pValue, periods, horizon) {
  const minPeriods = Math.max(10, horizon * 2);
  if (meanIC === null || periods < minPeriods) {
    return { status: 'nodata', statusLabel: '样本不足' };
  }
  if (pValue !== null && pValue < 0.05 && tStat >= 1.96 && meanIC > 0) {
    return { status: 'strong', statusLabel: '显著顺风' };
  }
  if (pValue !== null && pValue < 0.05 && tStat <= -1.96 && meanIC < 0) {
    return { status: 'reversed', statusLabel: '显著逆风' };
  }
  if (meanIC >= 0.025 && (avgLsReturn === null || avgLsReturn > 0)) {
    return { status: 'positive', statusLabel: '顺风偏强' };
  }
  if (meanIC <= -0.025) {
    return { status: 'headwind', statusLabel: '阶段逆风' };
  }
  return { status: 'neutral', statusLabel: '常规震荡' };
}

function jacobiEigenvalues(symMatrix) {
  const n = symMatrix.length;
  if (n === 0) return [];
  if (n === 1) return [symMatrix[0][0]];
  const M = symMatrix.map(row => [...row]);
  for (let iter = 0; iter < 300; iter++) {
    let p = 0;
    let q = 1;
    let maxOff = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const val = Math.abs(M[i][j]);
        if (val > maxOff) {
          maxOff = val;
          p = i;
          q = j;
        }
      }
    }
    if (maxOff < 1e-10) break;
    const theta = 0.5 * Math.atan2(2 * M[p][q], M[q][q] - M[p][p]);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const app = M[p][p];
    const aqq = M[q][q];
    const apq = M[p][q];
    M[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    M[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    M[p][q] = 0;
    M[q][p] = 0;
    for (let r = 0; r < n; r++) {
      if (r === p || r === q) continue;
      const arp = M[r][p];
      const arq = M[r][q];
      M[r][p] = c * arp - s * arq;
      M[p][r] = M[r][p];
      M[r][q] = s * arp + c * arq;
      M[q][r] = M[r][q];
    }
  }
  return M.map((row, idx) => row[idx]).sort((a, b) => b - a);
}

/**
 * Compute daily-averaged cross-sectional Spearman rank correlation matrix across
 * active factors over the trailing `lookback` strictly-confirmed dates, along with
 * PCA effective independent factor count (participation ratio) and high-redundancy diagnostics.
 */
export function computeFactorCorrelation(prepared, evalTimeline, activeFactorMeta, {
  lookback = 180,
  leaderboard = [],
  minCoins = 5,
} = {}) {
  const k = Array.isArray(activeFactorMeta) ? activeFactorMeta.length : 0;
  const dates = Array.isArray(evalTimeline) ? evalTimeline.slice(-Math.max(1, lookback)) : [];
  if (!k || !Array.isArray(prepared) || !prepared.length || !dates.length) {
    return null;
  }

  const keys = activeFactorMeta.map(m => m.key);
  const validDays = new Array(k).fill(0);
  const pairSums = Array.from({ length: k }, () => new Array(k).fill(0));
  const pairCounts = Array.from({ length: k }, () => new Array(k).fill(0));

  for (let d = 0; d < dates.length; d++) {
    const ts = dates[d];
    const confirmedPoints = [];
    for (let c = 0; c < prepared.length; c++) {
      const p = prepared[c].byTs.get(ts);
      if (p && p.confirmed !== false) confirmedPoints.push(p);
    }
    const m = confirmedPoints.length;
    if (m < minCoins) continue;

    // Precompute centered rank vectors once per date for factors with complete coverage.
    const fullRanks = new Array(k).fill(null);
    const fullNorms = new Array(k).fill(0);
    const factorCounts = new Array(k).fill(0);
    for (let i = 0; i < k; i++) {
      const ki = keys[i];
      const vals = new Array(m);
      let cnt = 0;
      for (let c = 0; c < m; c++) {
        const v = confirmedPoints[c][ki];
        if (Number.isFinite(v)) {
          vals[c] = v;
          cnt++;
        } else {
          vals[c] = null;
        }
      }
      factorCounts[i] = cnt;
      if (cnt >= minCoins) validDays[i]++;
      if (cnt === m) {
        const rks = averageRanks(vals);
        const meanR = (m + 1) / 2;
        let sq = 0;
        for (let c = 0; c < m; c++) {
          const diff = rks[c] - meanR;
          rks[c] = diff;
          sq += diff * diff;
        }
        if (sq > 1e-12) {
          fullRanks[i] = rks;
          fullNorms[i] = Math.sqrt(sq);
        }
      }
    }

    for (let i = 0; i < k; i++) {
      if (factorCounts[i] < minCoins) continue;
      const ki = keys[i];
      const ri = fullRanks[i];
      for (let j = i + 1; j < k; j++) {
        if (factorCounts[j] < minCoins) continue;
        const rj = fullRanks[j];
        let r = null;
        if (ri && rj) {
          let dot = 0;
          for (let c = 0; c < m; c++) dot += ri[c] * rj[c];
          r = dot / (fullNorms[i] * fullNorms[j]);
        } else {
          const kj = keys[j];
          const xs = [];
          const ys = [];
          for (let c = 0; c < m; c++) {
            const vi = confirmedPoints[c][ki];
            const vj = confirmedPoints[c][kj];
            if (Number.isFinite(vi) && Number.isFinite(vj)) {
              xs.push(vi);
              ys.push(vj);
            }
          }
          if (xs.length >= minCoins) {
            r = spearmanRankIC(xs, ys);
          }
        }
        if (r !== null) {
          pairSums[i][j] += r;
          pairCounts[i][j]++;
        }
      }
    }
  }

  const matrix = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => {
    if (i === j) return { corr: validDays[i] >= 3 ? 1 : null, days: validDays[i] };
    const a = Math.min(i, j);
    const b = Math.max(i, j);
    const cnt = pairCounts[a][b];
    return { corr: cnt >= 3 ? pairSums[a][b] / cnt : null, days: cnt };
  }));

  const highPairs = [];
  const negativePairs = [];
  const offDiagAbs = [];
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const cell = matrix[i][j];
      if (cell.corr === null) continue;
      offDiagAbs.push(Math.abs(cell.corr));
      if (cell.corr >= 0.60) {
        highPairs.push({
          keyA: activeFactorMeta[i].key,
          codeA: activeFactorMeta[i].code,
          nameA: activeFactorMeta[i].name,
          keyB: activeFactorMeta[j].key,
          codeB: activeFactorMeta[j].code,
          nameB: activeFactorMeta[j].name,
          corr: cell.corr,
          days: cell.days,
          severity: cell.corr >= 0.70 ? 'danger' : 'warning',
        });
      } else if (cell.corr <= -0.50) {
        negativePairs.push({
          keyA: activeFactorMeta[i].key,
          codeA: activeFactorMeta[i].code,
          nameA: activeFactorMeta[i].name,
          keyB: activeFactorMeta[j].key,
          codeB: activeFactorMeta[j].code,
          nameB: activeFactorMeta[j].name,
          corr: cell.corr,
          days: cell.days,
        });
      }
    }
  }
  highPairs.sort((a, b) => b.corr - a.corr);
  negativePairs.sort((a, b) => a.corr - b.corr);

  // Connected components for pairs with corr >= 0.65 (high-redundancy clusters)
  const lbByKey = new Map((Array.isArray(leaderboard) ? leaderboard : []).map(item => [item.key, item]));
  const visited = new Array(k).fill(false);
  const clusters = [];
  for (let i = 0; i < k; i++) {
    if (visited[i]) continue;
    const stack = [i];
    visited[i] = true;
    const comp = [];
    while (stack.length) {
      const cur = stack.pop();
      comp.push(cur);
      for (let nxt = 0; nxt < k; nxt++) {
        if (!visited[nxt] && matrix[cur][nxt].corr !== null && matrix[cur][nxt].corr >= 0.65) {
          visited[nxt] = true;
          stack.push(nxt);
        }
      }
    }
    if (comp.length >= 2) {
      let sumR = 0;
      let cntR = 0;
      for (let a = 0; a < comp.length; a++) {
        for (let b = a + 1; b < comp.length; b++) {
          const val = matrix[comp[a]][comp[b]].corr;
          if (val !== null) {
            sumR += val;
            cntR++;
          }
        }
      }
      const members = comp.map(idx => {
        const meta = activeFactorMeta[idx];
        const stat = lbByKey.get(meta.key);
        return {
          key: meta.key,
          code: meta.code,
          name: meta.name,
          tStat: stat?.tStat ?? null,
          meanIC: stat?.meanIC ?? null,
        };
      });
      const rankedMembers = [...members].sort((a, b) => (b.tStat ?? -Infinity) - (a.tStat ?? -Infinity));
      clusters.push({
        members,
        avgCorr: cntR > 0 ? sumR / cntR : null,
        bestKeep: rankedMembers[0] || null,
      });
    }
  }
  clusters.sort((a, b) => (b.avgCorr ?? 0) - (a.avgCorr ?? 0));

  // Effective independent factors (PCA participation ratio on active submatrix)
  const activeIndices = [];
  for (let i = 0; i < k; i++) {
    if (validDays[i] >= 3) activeIndices.push(i);
  }
  let effectiveN = null;
  let pc1Share = null;
  if (activeIndices.length >= 2) {
    const subMat = activeIndices.map(i => activeIndices.map(j => {
      if (i === j) return 1;
      const val = matrix[i][j].corr;
      return Number.isFinite(val) ? val : 0;
    }));
    const posEigs = jacobiEigenvalues(subMat).map(v => Math.max(0, v)).filter(v => v > 1e-12);
    const sumEig = posEigs.reduce((acc, v) => acc + v, 0);
    const sumSqEig = posEigs.reduce((acc, v) => acc + v * v, 0);
    if (sumEig > 1e-12 && sumSqEig > 1e-12) {
      effectiveN = (sumEig * sumEig) / sumSqEig;
      pc1Share = posEigs[0] / sumEig;
    }
  }

  return {
    lookback,
    datesEvaluated: dates.length,
    factors: activeFactorMeta.map((m, i) => ({
      key: m.key,
      code: m.code,
      name: m.name,
      category: m.category,
      validDays: validDays[i],
    })),
    activeValidCount: activeIndices.length,
    matrix,
    effectiveN,
    pc1Share,
    avgAbsCorr: mean(offDiagAbs),
    highPairs,
    severeCount: highPairs.filter(p => p.severity === 'danger').length,
    negativePairs,
    clusters,
  };
}

function buildFusedCoinSeries(coin, factorOptions, assetClass = 'crypto') {
  const isCrypto = assetClass === 'crypto';
  const buildEntry = (exName, rawCandles) => {
    const series = computeFactorSeries(rawCandles, factorOptions);
    if (!series.length) return null;
    const byTs = new Map(series.map(p => [p.ts, p]));
    const timestamps = series.map(p => p.ts);
    const fHist = isCrypto ? parseFundingHistory(coin.fundingByExchange?.[exName] || coin.fundingHistory) : [];
    const carryByTs = fHist.length ? computeFundingCarryAtTs(timestamps, fHist, 86400000) : new Map();

    const rawDeriv = isCrypto ? (coin.derivativesByExchange?.[exName] || coin.derivatives || null) : null;
    const oiHist = rawDeriv ? parseTimeValueSeries(rawDeriv.oi, 1) : [];
    const topPosHist = rawDeriv ? parseTimeValueSeries(rawDeriv.topPos, 1) : [];
    const allAcctHist = rawDeriv ? parseTimeValueSeries(rawDeriv.allAcct, 1) : [];
    const oidivByTs = oiHist.length ? computeOiDivergenceAtTs(series, oiHist, 86400000, 5) : new Map();
    const smartlsByTs = topPosHist.length
      ? computeSmartMoneyAtTs(timestamps, topPosHist, allAcctHist, 86400000, 20)
      : new Map();

    return {
      name: exName,
      series,
      byTs,
      carryByTs,
      oidivByTs,
      smartlsByTs,
      fundingHistory: fHist,
      topPosHistory: topPosHist,
      allAcctHistory: allAcctHist,
    };
  };

  const exchangeEntries = [];
  if (coin.exchanges && typeof coin.exchanges === 'object') {
    for (const [exName, rawCandles] of Object.entries(coin.exchanges)) {
      if (!Array.isArray(rawCandles) || !rawCandles.length) continue;
      const entry = buildEntry(exName, rawCandles);
      if (entry) exchangeEntries.push(entry);
    }
  } else if (Array.isArray(coin.candles) && coin.candles.length) {
    const entry = buildEntry(coin.exchange || 'okx', coin.candles);
    if (entry) exchangeEntries.push(entry);
  }

  if (!exchangeEntries.length) {
    return {
      series: [],
      exchangeNames: [],
      latestFundingRate: null,
      latestTopPosRatio: null,
      latestAllAcctRatio: null,
    };
  }

  const latestRates = exchangeEntries
    .map(ex => (ex.fundingHistory.length ? ex.fundingHistory[ex.fundingHistory.length - 1].rate : null))
    .filter(Number.isFinite);
  const latestFundingRate = latestRates.length ? mean(latestRates) : null;

  const latestTopPos = exchangeEntries
    .map(ex => (ex.topPosHistory.length ? ex.topPosHistory[ex.topPosHistory.length - 1].value : null))
    .filter(Number.isFinite);
  const latestTopPosRatio = latestTopPos.length ? mean(latestTopPos) : null;

  const latestAllAcct = exchangeEntries
    .map(ex => (ex.allAcctHistory.length ? ex.allAcctHistory[ex.allAcctHistory.length - 1].value : null))
    .filter(Number.isFinite);
  const latestAllAcctRatio = latestAllAcct.length ? mean(latestAllAcct) : null;

  const allTs = new Set();
  for (const ex of exchangeEntries) {
    for (const p of ex.series) allTs.add(p.ts);
  }
  const sortedTs = [...allTs].sort((a, b) => a - b);
  const fused = [];

  for (let idx = 0; idx < sortedTs.length; idx++) {
    const ts = sortedTs[idx];
    const points = [];
    const carryVals = [];
    const oidivVals = [];
    const smartlsVals = [];
    const volcVals = [];
    const byExchange = {};
    for (const ex of exchangeEntries) {
      const p = ex.byTs.get(ts);
      if (!p) continue;
      const exCarry = ex.carryByTs.has(ts) ? ex.carryByTs.get(ts) : null;
      const exOidiv = ex.oidivByTs.has(ts) ? ex.oidivByTs.get(ts) : null;
      const exSmartls = ex.smartlsByTs.has(ts) ? ex.smartlsByTs.get(ts) : null;
      const exVolc = isCrypto && Number.isFinite(p.volc) ? p.volc : null;
      if (Number.isFinite(exCarry)) carryVals.push(exCarry);
      if (Number.isFinite(exOidiv)) oidivVals.push(exOidiv);
      if (Number.isFinite(exSmartls)) smartlsVals.push(exSmartls);
      if (Number.isFinite(exVolc)) volcVals.push(exVolc);
      points.push(p);
      byExchange[ex.name] = {
        close: p.close,
        brk: p.brk,
        rm12: p.rm12,
        seq: p.seq,
        cmf: p.cmf,
        dti: p.dti,
        carry: exCarry,
        oidiv: exOidiv,
        smartls: exSmartls,
        volc: exVolc,
      };
    }
    if (!points.length) continue;
    const close = mean(points.map(p => p.close).filter(Number.isFinite));
    const highVals = points.map(p => p.high).filter(Number.isFinite);
    const lowVals = points.map(p => p.low).filter(Number.isFinite);
    const atrPctVals = points.map(p => p.atr14Pct).filter(Number.isFinite);
    const atr4dPctVals = points.map(p => p.atr4dPct).filter(Number.isFinite);
    const high = highVals.length ? mean(highVals) : close;
    const low = lowVals.length ? mean(lowVals) : close;
    const atr14Pct = atrPctVals.length ? mean(atrPctVals) : null;
    const atr4dPct = atr4dPctVals.length ? mean(atr4dPctVals) : null;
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

    const prevFused = fused.length ? fused[fused.length - 1] : null;
    const logRet = prevFused && prevFused.close > 0 && close > 0 ? Math.log(close / prevFused.close) : null;

    const row = {
      ts,
      high,
      low,
      close,
      atr14Pct,
      atr4dPct,
      logRet,
      prevHigh,
      prevLow,
      rangePosition,
      confirmed: points.every(p => p.confirmed !== false),
      exchangeCount: points.length,
      byExchange,
      resmom: null,
      carry: carryVals.length ? mean(carryVals) : null,
      oidiv: oidivVals.length ? mean(oidivVals) : null,
      smartls: smartlsVals.length ? mean(smartlsVals) : null,
      volc: volcVals.length ? mean(volcVals) : null,
    };

    for (const key of CORE_KEYS) {
      const vals = points.map(p => p[key]).filter(Number.isFinite);
      row[key] = vals.length ? mean(vals) : null;
    }

    fused.push(row);
  }

  return {
    series: fused,
    exchangeNames: exchangeEntries.map(ex => ex.name),
    latestFundingRate,
    latestTopPosRatio,
    latestAllAcctRatio,
  };
}

/**
 * Evaluate the 7 factors (AF_1118 5 core + RESMOM20 + CARRY3D) across a single asset-class universe
 * (strictly crypto OR stock — never mixed).
 */
export function evaluateFactorUniverse(rawCoins, options = {}) {
  const assetClass = options.assetClass === 'stock' ? 'stock' : 'crypto';
  const closedOnly = options.closedOnly !== false;
  const weightRecent = Boolean(options.weightRecent);
  const halfLifeBars = Number.isFinite(Number(options.halfLifeBars)) && Number(options.halfLifeBars) >= 0.5
    ? Number(options.halfLifeBars)
    : 5.0;
  const horizon = Math.max(1, Math.min(20, Math.round(Number(options.horizon) || 5)));
  const lookback = Math.max(5, Math.min(220, Math.round(Number(options.lookback) || 180)));
  const sortBy = ['ic', 'tstat', 'ls', 'top5', 'icir'].includes(options.sortBy) ? options.sortBy : 'ic';
  const scoreMode = normalizeScoreMode(options.scoreMode);

  const factorOptions = { closedOnly, weightRecent, halfLifeBars };
  const prepared = [];
  const tsCounts = new Map();
  const confirmedTsCounts = new Map();

  for (const coin of Array.isArray(rawCoins) ? rawCoins : []) {
    const { series, exchangeNames, latestFundingRate, latestTopPosRatio, latestAllAcctRatio } = buildFusedCoinSeries(coin, factorOptions, assetClass);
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
      mcapRank: Number.isFinite(coin.mcapRank) ? coin.mcapRank : null,
      mcapUsd: Number.isFinite(coin.mcapUsd) ? coin.mcapUsd : null,
      last: Number.isFinite(Number(coin.last)) ? Number(coin.last) : series[series.length - 1].close,
      volCcy24h: Number.isFinite(Number(coin.volCcy24h)) ? Number(coin.volCcy24h) : null,
      volByExchange: coin.volByExchange || {},
      change24h: Number.isFinite(Number(coin.change24h)) ? Number(coin.change24h) : null,
      exchanges: exchangeNames,
      latestFundingRate,
      latestTopPosRatio,
      latestAllAcctRatio,
      series,
      byTs,
    });
  }

  if (!prepared.length) {
    return {
      assetClass,
      latestTs: null,
      coinCount: 0,
      dualExchangeCount: 0,
      horizon,
      lookback,
      scoreMode,
      scoreModeLabel: SCORE_WEIGHT_MODES[scoreMode].label,
      adaptiveFallback: false,
      marketWeather: null,
      factorWeights: {},
      leaderboard: [],
      correlation: null,
      coins: [],
    };
  }

  const activeFactorMeta = assetClass === 'stock'
    ? FACTOR_META.filter(m => !m.extension)
    : FACTOR_META;
  const activeFactorKeys = activeFactorMeta.map(m => m.key);
  const equalRawWeights = Object.fromEntries(activeFactorKeys.map(k => [k, 1]));

  // Build BTC benchmark log-return map for RESMOM20 (crypto pool only; stock pool uses pure AF_1118 5 factors).
  if (assetClass === 'crypto') {
    const benchmarkCoin = prepared.find(c => c.symbol === 'BTC') || null;
    const benchmarkLogRetByTs = new Map();
    if (benchmarkCoin) {
      for (const point of benchmarkCoin.series) {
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
    }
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
  const marketWeather = detectMarketWeather(prepared, latestTs, assetClass);

  // 1. Latest cross-section per asset
  const coinRows = prepared.map(coin => {
    const latest = coin.byTs.get(latestTs) || coin.series[coin.series.length - 1];
    const idx = coin.series.indexOf(latest);
    const prevClose = idx > 0 ? coin.series[idx - 1].close : null;
    const barChange = prevClose > 0 ? (latest.close / prevClose - 1) : null;
    return {
      instId: coin.instId,
      symbol: coin.symbol,
      mcapRank: coin.mcapRank,
      mcapUsd: coin.mcapUsd,
      exchanges: coin.exchanges,
      dualExchange: coin.exchanges.length >= 2,
      byExchange: latest.byExchange || {},
      last: coin.last,
      close: latest.close,
      atr14Pct: latest.atr14Pct ?? null,
      atr4dPct: latest.atr4dPct ?? null,
      ts: latest.ts,
      volCcy24h: coin.volCcy24h,
      volByExchange: coin.volByExchange,
      change24h: coin.change24h ?? barChange,
      latestFundingRate: coin.latestFundingRate,
      latestTopPosRatio: coin.latestTopPosRatio,
      latestAllAcctRatio: coin.latestAllAcctRatio,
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
      oidiv: latest.oidiv,
      smartls: latest.smartls,
      volc: latest.volc,
      ranks: {},
      percentiles: {},
      totals: {},
      af1118Score: null,
      compositeScore: null,
      equalScore: null,
    };
  });

  const topSymbolsByFactor = {};
  for (const meta of activeFactorMeta) {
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

  // 2. Rolling factor evaluation over the last `lookback` strictly-confirmed dates
  const evalEndIndex = evalTimeline.length - 1 - horizon;
  const evalStartIndex = Math.max(0, evalEndIndex - lookback + 1);
  const recent30Start = Math.max(0, evalEndIndex - 30 + 1);

  const leaderboard = activeFactorMeta.map(meta => {
    const ics = [];
    const recent30Ics = [];
    const lsReturns = [];
    const topReturns = [];
    const bottomReturns = [];
    const top5Returns = [];
    const topMaeList = [];
    const top5MaeList = [];
    const top5Hit4List = [];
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
        let minLow = pFwd.low ?? pFwd.close;
        for (let step = 1; step <= horizon; step++) {
          const bar = coin.byTs.get(evalTimeline[t + step]);
          const barLow = bar && bar.confirmed !== false ? (bar.low ?? bar.close) : null;
          if (Number.isFinite(barLow) && barLow > 0 && barLow < minLow) minLow = barLow;
        }
        const fwdMae = Number.isFinite(minLow) && minLow > 0 ? Math.min(0, minLow / pNow.close - 1) : 0;
        pairs.push({ factorVal, fwdRet, fwdMae, hit4: fwdMae <= -0.04 ? 1 : 0 });
      }

      if (pairs.length < 5) continue;
      const ic = spearmanRankIC(pairs.map(p => p.factorVal), pairs.map(p => p.fwdRet));
      if (ic !== null) {
        ics.push(ic);
        if (t >= recent30Start) recent30Ics.push(ic);
      }

      pairs.sort((a, b) => b.factorVal - a.factorVal);
      const bucketSize = Math.max(1, Math.floor(pairs.length * 0.2));
      const top5Size = Math.min(5, pairs.length);
      const topRet = bucketMean(pairs, bucketSize, true, 'fwdRet');
      const botRet = bucketMean(pairs, bucketSize, false, 'fwdRet');
      const top5Ret = bucketMean(pairs, top5Size, true, 'fwdRet');
      const topMae = bucketMean(pairs, bucketSize, true, 'fwdMae');
      const top5Mae = bucketMean(pairs, top5Size, true, 'fwdMae');
      const top5Hit4 = bucketMean(pairs, top5Size, true, 'hit4');
      const ls = topRet - botRet;

      topReturns.push(topRet);
      bottomReturns.push(botRet);
      top5Returns.push(top5Ret);
      if (Number.isFinite(topMae)) topMaeList.push(topMae);
      if (Number.isFinite(top5Mae)) top5MaeList.push(top5Mae);
      if (Number.isFinite(top5Hit4)) top5Hit4List.push(top5Hit4);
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
    const avgTopMae = mean(topMaeList);
    const avgTop5Mae = mean(top5MaeList);
    const top5Hit4Rate = mean(top5Hit4List);
    const cumLsReturn = lsReturns.length ? cumLsNav - 1 : null;
    const currentDrawdown = lsReturns.length && peakLsNav > 0 ? cumLsNav / peakLsNav - 1 : null;
    const recent30IC = mean(recent30Ics);
    const recent30Regime = recent30IC === null
      ? { status: 'insufficient', label: '样本不足' }
      : recent30IC >= 0.05
        ? { status: 'tailwind', label: '顺风' }
        : recent30IC <= -0.05
          ? { status: 'headwind', label: '逆风' }
          : { status: 'neutral', label: '中性' };
    const { status, statusLabel } = classifyFactorState(meanIC, avgLsReturn, tStat, pValue, ics.length, horizon);

    return {
      ...meta,
      weight: 0,
      rawWeight: 1,
      observationOnly: false,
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
      avgTopMae,
      avgTop5Mae,
      top5Hit4Rate,
      recent30IC,
      recent30Status: recent30Regime.status,
      recent30Label: recent30Regime.label,
      status,
      statusLabel,
      topSymbols: topSymbolsByFactor[meta.key] || [],
    };
  });

  // 3. Resolve factor weights (strictly causal: uses confirmed historical leaderboard stats for 'adaptive')
  const { rawWeights, normalizedWeights, adaptiveFallback } = resolveFactorWeights(
    activeFactorKeys,
    scoreMode,
    marketWeather,
    leaderboard,
    { horizon },
  );

  for (const item of leaderboard) {
    item.weight = normalizedWeights[item.key] ?? 0;
    item.rawWeight = rawWeights[item.key] ?? 1;
    item.observationOnly = (rawWeights[item.key] ?? 1) === 0;
  }

  for (const row of coinRows) {
    row.af1118Score = weightedPercentileMean(row.percentiles, CORE_KEYS, rawWeights)
      ?? weightedPercentileMean(row.percentiles, CORE_KEYS, equalRawWeights);
    row.compositeScore = weightedPercentileMean(row.percentiles, activeFactorKeys, rawWeights);
    row.equalScore = weightedPercentileMean(row.percentiles, activeFactorKeys, equalRawWeights);
    // Low overall momentum rank, yet behavioral rejection (SEQ10) + contrarian/defensive signal already strong.
    const seqStrong = Number.isFinite(row.percentiles.seq) && row.percentiles.seq >= 70;
    const contrarianStrong = assetClass === 'crypto'
      ? ((Number.isFinite(row.percentiles.carry) && row.percentiles.carry >= 70)
        || (Number.isFinite(row.percentiles.smartls) && row.percentiles.smartls >= 70)
        || (Number.isFinite(row.percentiles.oidiv) && row.percentiles.oidiv >= 70)
        || (!Number.isFinite(row.percentiles.carry) && Number.isFinite(row.percentiles.dti) && row.percentiles.dti >= 70))
      : ((Number.isFinite(row.percentiles.dti) && row.percentiles.dti >= 70)
        || (Number.isFinite(row.percentiles.cmf) && row.percentiles.cmf >= 70));
    row.reversalWatch = Number.isFinite(row.compositeScore) && row.compositeScore < 55 && seqStrong && contrarianStrong;
  }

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

  const correlation = computeFactorCorrelation(prepared, evalTimeline, activeFactorMeta, {
    lookback,
    leaderboard,
  });

  return {
    assetClass,
    latestTs,
    coinCount: coinRows.length,
    dualExchangeCount: coinRows.filter(c => c.dualExchange).length,
    horizon,
    lookback,
    scoreMode,
    scoreModeLabel: SCORE_WEIGHT_MODES[scoreMode].label,
    adaptiveFallback,
    marketWeather,
    factorWeights: normalizedWeights,
    leaderboard,
    correlation,
    coins: coinRows,
  };
}
