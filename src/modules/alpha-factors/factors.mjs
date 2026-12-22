// Exact port of Pine Script "Alpha Factors: 5-Factor Panel (AF_1118)".
// Pure OHLCV calculations with zero DOM or network dependencies.

export const FACTOR_META = [
  {
    key: 'brk',
    code: 'BRK20',
    category: '动量',
    name: 'BRK20 距前高',
    enName: 'BRK20 vs prior high',
    description: '收盘价相对前 20 根最高价的偏离幅度，衡量突破与动量强弱。',
    format: 'percent',
  },
  {
    key: 'rm12',
    code: 'RM12',
    category: '趋势',
    name: 'RM12 区间迁移',
    enName: 'RM12 Range migration',
    description: '连续两根 K 线高低点同向迁移占并集区间的比例，12 根均值。',
    format: 'raw',
  },
  {
    key: 'seq',
    code: 'SEQ10',
    category: '行为',
    name: 'SEQ10 影线确认',
    enName: 'SEQ10 Wick follow-through',
    description: '前一根影线拒绝（按 ATR14 归一）被当日实体确认的 10 根多空净值。',
    format: 'raw',
  },
  {
    key: 'cmf',
    code: 'CMF20',
    category: '量价',
    name: 'CMF20 资金流',
    enName: 'CMF20 Money flow',
    description: '20 根 Chaikin 资金流，衡量收盘位置加权的成交量净流向。',
    format: 'raw',
  },
  {
    key: 'dti',
    code: 'DTI2060',
    category: '防御',
    name: 'DTI 20/60 尾部改善',
    enName: 'DTI 20/60 Tail improvement',
    description: '近 20 根最差 20% 跌幅均值相对前 60 根的改善幅度（按前 60 根波动率标准化）。',
    format: 'raw',
  },
  {
    key: 'resmom',
    code: 'RESMOM20',
    category: '残差动量',
    name: 'RESMOM20 残差动量',
    enName: 'RESMOM20 Residual momentum',
    description: '近 20 日剔除基准（加密对 BTC / 股票对指数均值）Beta 后的纯自身累计超额收益。',
    format: 'percent',
    extension: true,
  },
  {
    key: 'carry',
    code: 'CARRY3D',
    category: '资金费率',
    name: 'CARRY3D 资金费率反向',
    enName: 'CARRY3D Funding carry',
    description: '近 3 日累计已结算资金费率取反（正值=空头付费/低拥挤，负值=多头拥挤），仅永续合约。',
    format: 'percent3',
    extension: true,
    swapOnly: true,
  },
];

function strictSum(series, index, length) {
  if (index < length - 1) return null;
  let total = 0;
  for (let age = 0; age < length; age++) {
    const value = series[index - age];
    if (!Number.isFinite(value)) return null;
    total += value;
  }
  return total;
}

// Matches Pine factorSum: normalizes exponential weights to sum to `length`,
// preserving the SEQ10 sum scale and CMF20 ratio invariance.
function factorSum(series, index, length, weightRecent, halfLifeBars) {
  if (!weightRecent) return strictSum(series, index, length);
  if (index < length - 1) return null;
  const hl = Number.isFinite(halfLifeBars) && halfLifeBars > 0 ? halfLifeBars : 5;
  let weighted = 0;
  let weightTotal = 0;
  for (let age = 0; age < length; age++) {
    const value = series[index - age];
    if (!Number.isFinite(value)) return null;
    const w = Math.pow(0.5, age / hl);
    weighted += w * value;
    weightTotal += w;
  }
  return weightTotal > 0 ? (weighted * length) / weightTotal : null;
}

function tailLossAt(logReturns, endIndex, length) {
  const start = endIndex - length + 1;
  if (start < 1) return null;
  const sample = [];
  for (let i = start; i <= endIndex; i++) {
    const r = logReturns[i];
    if (!Number.isFinite(r)) return null;
    sample.push(r);
  }
  sample.sort((a, b) => a - b);
  const count = Math.max(1, Math.ceil(length * 0.20));
  let total = 0;
  for (let j = 0; j < count; j++) total += sample[j];
  return Math.max(0, -total / count);
}

function stdAt(logReturns, endIndex, length) {
  const start = endIndex - length + 1;
  if (start < 1) return null;
  let mean = 0;
  for (let i = start; i <= endIndex; i++) {
    const r = logReturns[i];
    if (!Number.isFinite(r)) return null;
    mean += r;
  }
  mean /= length;
  let variance = 0;
  for (let i = start; i <= endIndex; i++) {
    const diff = logReturns[i] - mean;
    variance += diff * diff;
  }
  return Math.sqrt(variance / length);
}

/**
 * Normalize raw candles (ascending chronological order) and compute the full
 * AF_1118 5-factor time series.
 *
 * Each candle: { ts, open, high, low, close, volume, confirmed? }
 */
export function computeFactorSeries(rawCandles, options = {}) {
  const closedOnly = options.closedOnly !== false;
  const weightRecent = Boolean(options.weightRecent);
  const halfLifeBars = Number.isFinite(Number(options.halfLifeBars)) && Number(options.halfLifeBars) >= 0.5
    ? Number(options.halfLifeBars)
    : 5.0;

  const candles = (Array.isArray(rawCandles) ? rawCandles : [])
    .filter(bar => bar && Number.isFinite(bar.open) && Number.isFinite(bar.high) && Number.isFinite(bar.low) && Number.isFinite(bar.close))
    .filter(bar => !closedOnly || bar.confirmed !== false)
    .sort((a, b) => a.ts - b.ts);

  const n = candles.length;
  const tr = new Array(n).fill(null);
  const tr4 = new Array(n).fill(null);
  const migrationBar = new Array(n).fill(null);
  const bullRej = new Array(n).fill(null);
  const bearRej = new Array(n).fill(null);
  const bullSeqBar = new Array(n).fill(null);
  const bearSeqBar = new Array(n).fill(null);
  const volumes = new Array(n).fill(null);
  const flows = new Array(n).fill(null);
  const logReturns = new Array(n).fill(null);

  const out = new Array(n);

  for (let i = 0; i < n; i++) {
    const { ts, open, high, low, close, volume = 0 } = candles[i];
    const prev = i > 0 ? candles[i - 1] : null;
    const width = high - low;
    const validWidth = width === 0 ? null : width;

    // True Range (ta.tr(true)) & 4-day rolling True Range
    tr[i] = prev
      ? Math.max(width, Math.abs(high - prev.close), Math.abs(low - prev.close))
      : width;
    if (i >= 3) {
      let high4 = -Infinity;
      let low4 = Infinity;
      for (let j = i - 3; j <= i; j++) {
        if (candles[j].high > high4) high4 = candles[j].high;
        if (candles[j].low < low4) low4 = candles[j].low;
      }
      const prev4Close = i >= 4 ? candles[i - 4].close : null;
      tr4[i] = prev4Close !== null
        ? Math.max(high4 - low4, Math.abs(high4 - prev4Close), Math.abs(low4 - prev4Close))
        : (high4 - low4);
    }

    // 1. Breakout 20
    let prevHigh = null;
    let prevLow = null;
    let brk = null;
    if (i >= 20) {
      prevHigh = -Infinity;
      prevLow = Infinity;
      for (let j = i - 20; j < i; j++) {
        if (candles[j].high > prevHigh) prevHigh = candles[j].high;
        if (candles[j].low < prevLow) prevLow = candles[j].low;
      }
      brk = prevHigh !== 0 ? close / prevHigh - 1.0 : null;
    }

    // 2. Range Migration 12
    if (prev) {
      const highChange = high - prev.high;
      const lowChange = low - prev.low;
      const upward = Math.min(Math.max(highChange, 0), Math.max(lowChange, 0));
      const downward = Math.max(Math.min(highChange, 0), Math.min(lowChange, 0));
      const unionWidth = Math.max(high, prev.high) - Math.min(low, prev.low);
      migrationBar[i] = unionWidth > 0 ? (upward + downward) / unionWidth : null;
    }
    const rmSum = strictSum(migrationBar, i, 12);
    const rm12 = rmSum !== null ? rmSum / 12.0 : null;

    // 3. IBS Sequence (SEQ10)
    const atrSum = strictSum(tr, i, 14);
    const atrSimple = atrSum !== null ? atrSum / 14.0 : null;
    const atr4dSum = strictSum(tr4, i, 14);
    const atr4dSimple = atr4dSum !== null ? atr4dSum / 14.0 : null;
    if (validWidth !== null) {
      const ibs = (close - low) / validWidth;
      const body = Math.abs(close - open) / validWidth;
      const lower = (Math.min(open, close) - low) / validWidth;
      const upper = (high - Math.max(open, close)) / validWidth;
      const strength = atrSimple !== null && atrSimple !== 0 ? validWidth / atrSimple : null;
      if (strength !== null) {
        bullRej[i] = lower * ibs * strength;
        bearRej[i] = upper * (1.0 - ibs) * strength;
      }
      const bullBody = (close > open ? 1.0 : 0.0) * body;
      const bearBody = (close < open ? 1.0 : 0.0) * body;
      if (i > 0 && bullRej[i - 1] !== null && bearRej[i - 1] !== null) {
        bullSeqBar[i] = bullRej[i - 1] * bullBody;
        bearSeqBar[i] = bearRej[i - 1] * bearBody;
      }
    }
    const bullSeqSum = factorSum(bullSeqBar, i, 10, weightRecent, halfLifeBars);
    const bearSeqSum = factorSum(bearSeqBar, i, 10, weightRecent, halfLifeBars);
    const seq = bullSeqSum !== null && bearSeqSum !== null ? bullSeqSum - bearSeqSum : null;

    // 4. CMF20
    volumes[i] = Number.isFinite(volume) ? volume : null;
    flows[i] = validWidth !== null && Number.isFinite(volume)
      ? ((2.0 * close - high - low) / validWidth) * volume
      : null;
    const volSum = factorSum(volumes, i, 20, weightRecent, halfLifeBars);
    const flowSum = factorSum(flows, i, 20, weightRecent, halfLifeBars);
    const cmf = volSum !== null && flowSum !== null && volSum !== 0 ? flowSum / volSum : null;

    // 5. Downside Tail Improvement 20/60
    if (prev && prev.close > 0 && close > 0) {
      logReturns[i] = Math.log(close / prev.close);
    }
    let dti = null;
    if (i >= 80) {
      const recentTail = tailLossAt(logReturns, i, 20);
      const earlierTail = tailLossAt(logReturns, i - 20, 60);
      const earlierStd = stdAt(logReturns, i - 20, 60);
      if (recentTail !== null && earlierTail !== null && earlierStd !== null && earlierStd > 1e-12) {
        dti = (earlierTail - recentTail) / earlierStd;
      }
    }

    let rangePosition = 'unknown';
    if (prevHigh !== null && prevLow !== null) {
      if (close > prevHigh) rangePosition = 'above';
      else if (close < prevLow) rangePosition = 'below';
      else rangePosition = 'inside';
    }

    out[i] = {
      ts,
      open,
      high,
      low,
      close,
      volume,
      confirmed: candles[i].confirmed !== false,
      logRet: logReturns[i],
      atr14: atrSimple,
      atr14Pct: atrSimple !== null && close > 0 ? atrSimple / close : null,
      atr4d: atr4dSimple,
      atr4dPct: atr4dSimple !== null && close > 0 ? atr4dSimple / close : null,
      prevHigh,
      prevLow,
      rangePosition,
      brk,
      rm12,
      seq,
      cmf,
      dti,
      resmom: null,
      carry: null,
    };
  }

  return out;
}

/**
 * Compute 20-bar idiosyncratic residual momentum against a benchmark log-return map
 * (BTC for crypto; SPY/QQQ or equal-weight pool mean for stock perps).
 */
export function attachResidualMomentum(series, benchmarkLogRetByTs, length = 20) {
  if (!Array.isArray(series) || !benchmarkLogRetByTs) return;
  for (let i = 0; i < series.length; i++) {
    if (i < length) {
      series[i].resmom = null;
      continue;
    }
    const xs = [];
    const ys = [];
    let valid = true;
    for (let age = 0; age < length; age++) {
      const point = series[i - age];
      const y = point.logRet;
      const x = benchmarkLogRetByTs.get(point.ts);
      if (!Number.isFinite(y) || !Number.isFinite(x)) {
        valid = false;
        break;
      }
      xs.push(x);
      ys.push(y);
    }
    if (!valid) {
      series[i].resmom = null;
      continue;
    }
    let meanX = 0;
    let meanY = 0;
    for (let k = 0; k < length; k++) {
      meanX += xs[k];
      meanY += ys[k];
    }
    meanX /= length;
    meanY /= length;
    let cov = 0;
    let varX = 0;
    for (let k = 0; k < length; k++) {
      const dx = xs[k] - meanX;
      cov += dx * (ys[k] - meanY);
      varX += dx * dx;
    }
    const rawBeta = varX > 1e-12 ? cov / varX : 0;
    const beta = Math.max(-3, Math.min(5, rawBeta));
    let residualSum = 0;
    for (let k = 0; k < length; k++) {
      residualSum += ys[k] - beta * xs[k];
    }
    series[i].resmom = Math.exp(residualSum) - 1;
  }
}

/**
 * Parse OKX/Binance funding rate history rows or compact [ts, rate] tuples.
 */
export function parseFundingHistory(rows) {
  if (!Array.isArray(rows)) return [];
  const list = [];
  for (const row of rows) {
    let ts;
    let rate;
    if (Array.isArray(row) && row.length >= 2) {
      ts = Number(row[0]);
      rate = Number(row[1]);
    } else if (row && typeof row === 'object') {
      ts = Number(row.fundingTime ?? row.ts);
      rate = Number(row.realizedRate ?? row.fundingRate ?? row.rate);
    }
    if (Number.isFinite(ts) && Number.isFinite(rate)) {
      list.push({ ts, rate });
    }
  }
  return list.sort((a, b) => a.ts - b.ts);
}

/**
 * Compute strictly causal 72h contrarian funding carry (-sum of realized funding rates
 * within (closeTs - 72h, closeTs]) for a single exchange series.
 */
export function computeFundingCarryAtTs(timestamps, fundingHistory, barStepMs = 86400000, windowMs = 72 * 3600000) {
  const result = new Map();
  if (!Array.isArray(timestamps) || !Array.isArray(fundingHistory) || !fundingHistory.length) return result;
  let right = 0;
  let left = 0;
  let sum = 0;
  const n = fundingHistory.length;

  for (let i = 0; i < timestamps.length; i++) {
    const closeTs = timestamps[i] + barStepMs;
    const startTs = closeTs - windowMs;
    while (right < n && fundingHistory[right].ts <= closeTs) {
      sum += fundingHistory[right].rate;
      right++;
    }
    while (left < right && fundingHistory[left].ts <= startTs) {
      sum -= fundingHistory[left].rate;
      left++;
    }
    const count = right - left;
    result.set(timestamps[i], count >= 3 ? -sum : null);
  }
  return result;
}

/**
 * Parse OKX /api/v5/market/candles data rows (9 columns) or compact 7-column Worker tuples.
 */
export function parseOkxCandles(rows) {
  if (!Array.isArray(rows)) return [];
  const candles = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const ts = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    const rawConfirm = row.length >= 9 ? row[8] : row.length === 7 ? row[6] : '1';
    const confirmed = String(rawConfirm) !== '0';
    if (!Number.isFinite(ts) || !Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close)) {
      continue;
    }
    candles.push({
      ts,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
      confirmed,
    });
  }
  return candles.sort((a, b) => a.ts - b.ts);
}

/**
 * Parse Binance /klines rows ([openTime, open, high, low, close, volume, closeTime, ...])
 * or compact 7-column tuples ([openTime, open, high, low, close, volume, confirm]).
 */
export function parseBinanceCandles(rows, now = Date.now()) {
  if (!Array.isArray(rows)) return [];
  const candles = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const ts = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    let confirmed = true;
    if (row.length === 7 && (row[6] === '0' || row[6] === '1' || typeof row[6] === 'boolean')) {
      confirmed = String(row[6]) !== '0' && row[6] !== false;
    } else if (row.length >= 7) {
      const closeTime = Number(row[6]);
      if (Number.isFinite(closeTime) && closeTime > 1e11) {
        confirmed = closeTime <= now;
      }
    }
    if (!Number.isFinite(ts) || !Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close)) {
      continue;
    }
    candles.push({
      ts,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
      confirmed,
    });
  }
  return candles.sort((a, b) => a.ts - b.ts);
}
