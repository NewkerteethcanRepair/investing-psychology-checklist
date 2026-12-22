// 4H Position (anti-chase & volatility) + 1H Trigger (pullback stabilization)
// entry-timing engine for 1D-selected swing candidates (OKX/Binance SWAP).
// Pure OHLC calculations with zero DOM or network dependencies.

const round = (value, digits = 4) => {
  if (!Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

function cleanCandles(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter(c => c && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.ts - b.ts);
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

function atrLast(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length <= period) return null;
  const tr = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    tr.push(Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close),
    ));
  }
  if (tr.length < period) return null;
  let atr = 0;
  for (let i = 0; i < period; i++) atr += tr[i];
  atr /= period;
  for (let i = period; i < tr.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
  }
  return atr;
}

function analyze4hTrend(candles, livePrice) {
  const closed = candles.filter(c => c.confirmed !== false);
  const base = closed.length >= 20 ? closed : candles;
  if (base.length < 20) {
    return { trend: null, ema20: null, ema50: null, atr14: null, atrPct: null, stretchAtr: null };
  }
  const closes = base.map(c => c.close);
  const price = Number.isFinite(livePrice) && livePrice > 0 ? livePrice : closes[closes.length - 1];
  const ema20 = emaLast(closes, 20);
  const ema50 = closes.length >= 50 ? emaLast(closes, 50) : null;
  const atr14 = atrLast(base, 14);
  const atrPct = Number.isFinite(atr14) && price > 0 ? atr14 / price : null;
  const stretchAtr = Number.isFinite(ema20) && Number.isFinite(atr14) && atr14 > 0
    ? (price - ema20) / atr14
    : null;

  let trend = 'range';
  if (Number.isFinite(ema20) && Number.isFinite(ema50)) {
    if (price > ema20 && ema20 > ema50) trend = 'up';
    else if (price < ema20 && ema20 < ema50) trend = 'down';
  } else if (Number.isFinite(ema20)) {
    trend = price > ema20 ? 'up' : price < ema20 ? 'down' : 'range';
  }

  return {
    trend,
    ema20: round(ema20, 6),
    ema50: round(ema50, 6),
    atr14: round(atr14, 6),
    atrPct: round(atrPct, 5),
    stretchAtr: round(stretchAtr, 2),
  };
}

/**
 * Compute objective 4H position + 1H trigger metrics for a single symbol.
 */
export function computeEntryTiming({
  symbol = '',
  instId = '',
  candles4h = [],
  candles1h = [],
  btcCandles4h = [],
  fetchedAt = new Date().toISOString(),
} = {}) {
  const bars4h = cleanCandles(candles4h);
  const bars1h = cleanCandles(candles1h);
  const btc4h = cleanCandles(btcCandles4h);

  const livePrice = bars1h[bars1h.length - 1]?.close ?? bars4h[bars4h.length - 1]?.close ?? null;
  if (!Number.isFinite(livePrice) || livePrice <= 0) return null;

  const h4 = analyze4hTrend(bars4h, livePrice);

  // 1H layer (trigger & tight swing stop anchor)
  const closed1h = bars1h.filter(c => c.confirmed !== false);
  const base1h = closed1h.length >= 20 ? closed1h : bars1h;
  const closes1h = base1h.map(c => c.close);
  const ema20_1h = closes1h.length >= 20 ? emaLast(closes1h, 20) : null;
  const atr14_1h = atrLast(base1h, 14);
  const atr1hPct = Number.isFinite(atr14_1h) && livePrice > 0 ? atr14_1h / livePrice : null;

  const recent1h = base1h.slice(-6);
  const swingLow1h = recent1h.length ? Math.min(...recent1h.map(b => b.low)) : null;
  const swingHigh1h = recent1h.length ? Math.max(...recent1h.map(b => b.high)) : null;
  const last1h = base1h[base1h.length - 1] || null;
  const recent4 = base1h.slice(-4);

  let trigger1hLong = 'unknown';
  let trigger1hShort = 'unknown';
  if (last1h && Number.isFinite(ema20_1h)) {
    const width = Math.max(1e-12, last1h.high - last1h.low);
    const ibs = (last1h.close - last1h.low) / width;
    const dippedNearEma = recent4.some(b => b.low <= ema20_1h * 1.005);
    const bouncedNearEma = recent4.some(b => b.high >= ema20_1h * 0.995);
    const bullBar = last1h.close > last1h.open || ibs >= 0.55;
    const bearBar = last1h.close < last1h.open || ibs <= 0.45;

    if (Number.isFinite(h4.stretchAtr) && h4.stretchAtr >= 1.5) {
      trigger1hLong = 'extended';
    } else if (livePrice < ema20_1h) {
      trigger1hLong = 'pulling_back';
    } else if (dippedNearEma && last1h.close >= ema20_1h && bullBar) {
      trigger1hLong = 'reclaimed';
    } else {
      trigger1hLong = 'above_ema';
    }

    if (Number.isFinite(h4.stretchAtr) && h4.stretchAtr <= -1.5) {
      trigger1hShort = 'extended';
    } else if (livePrice > ema20_1h) {
      trigger1hShort = 'pulling_back';
    } else if (bouncedNearEma && last1h.close <= ema20_1h && bearBar) {
      trigger1hShort = 'reclaimed';
    } else {
      trigger1hShort = 'below_ema';
    }
  }

  const stopBuffer = Number.isFinite(atr14_1h) ? atr14_1h * 0.2 : 0;
  const swingStopLong = Number.isFinite(swingLow1h) ? round(Math.max(0, swingLow1h - stopBuffer), 6) : null;
  const swingStopShort = Number.isFinite(swingHigh1h) ? round(swingHigh1h + stopBuffer, 6) : null;
  const swingStopLongPct = Number.isFinite(swingStopLong) && swingStopLong < livePrice
    ? round((livePrice - swingStopLong) / livePrice, 5)
    : null;
  const swingStopShortPct = Number.isFinite(swingStopShort) && swingStopShort > livePrice
    ? round((swingStopShort - livePrice) / livePrice, 5)
    : null;

  const btc = symbol !== 'BTC' && btc4h.length >= 20 ? analyze4hTrend(btc4h, null) : null;

  return {
    symbol,
    instId,
    fetchedAt,
    price: round(livePrice, 6),
    trend4h: h4.trend,
    ema20_4h: h4.ema20,
    ema50_4h: h4.ema50,
    atr4hPct: h4.atrPct,
    stretch4hAtr: h4.stretchAtr,
    pullbackLow4h: Number.isFinite(h4.ema20) && Number.isFinite(h4.atr14) ? round(h4.ema20 - 0.35 * h4.atr14, 6) : null,
    pullbackHigh4h: Number.isFinite(h4.ema20) && Number.isFinite(h4.atr14) ? round(h4.ema20 + 0.5 * h4.atr14, 6) : null,
    ema20_1h: round(ema20_1h, 6),
    atr1hPct: round(atr1hPct, 5),
    trigger1hLong,
    trigger1hShort,
    swingStopLong,
    swingStopShort,
    swingStopLongPct,
    swingStopShortPct,
    btcTrend4h: btc?.trend ?? null,
    btcStretch4hAtr: btc?.stretchAtr ?? null,
  };
}

export function formatTimingPrice(price) {
  if (!Number.isFinite(price)) return '—';
  const digits = price >= 1000 ? 2 : price >= 1 ? 3 : 5;
  return price.toLocaleString('en-US', { maximumFractionDigits: digits });
}

const pct1 = ratio => (Number.isFinite(ratio) ? `${(ratio * 100).toFixed(1)}%` : '—');

/**
 * Evaluate 4H position + 1H trigger + leverage/stop vs normal volatility.
 */
export function evaluateEntryTiming(timing, {
  direction = '',
  leverage = null,
  entryPrice = null,
  stopPrice = null,
  atr1dPct = null,
  score1d = null,
} = {}) {
  if (!timing) return null;
  const dir = direction === '做空' ? 'short' : direction === '做多' ? 'long' : '';
  const lev = Number.isFinite(Number(leverage)) && Number(leverage) > 0 ? Number(leverage) : null;
  const entry = Number.isFinite(Number(entryPrice)) && Number(entryPrice) > 0 ? Number(entryPrice) : null;
  const stop = Number.isFinite(Number(stopPrice)) && Number(stopPrice) > 0 ? Number(stopPrice) : null;
  const userStopPct = entry && stop ? Math.abs(entry - stop) / entry : null;

  const stretch = timing.stretch4hAtr;
  const atr4h = timing.atr4hPct;
  const normalDipPct = Number.isFinite(atr4h) ? atr4h * 1.5 : null;
  const marginHitAtNormalDip = Number.isFinite(normalDipPct) && lev ? normalDipPct * lev : null;

  const items = [];
  let worstLevel = 'ok'; // ok < warn < danger
  const bump = level => {
    const order = { ok: 0, warn: 1, danger: 2 };
    if (order[level] > order[worstLevel]) worstLevel = level;
  };

  // 1. 4H Position (anti-chase)
  const pullbackHint = Number.isFinite(timing.ema20_4h)
    ? `4H EMA20 约 ${formatTimingPrice(timing.ema20_4h)}`
    : '';
  if (dir === 'long' || !dir) {
    if (Number.isFinite(stretch) && stretch >= 2.2) {
      bump('danger');
      items.push({
        key: 'pos4h',
        label: '4H 位置',
        level: 'danger',
        text: `距 4H EMA20 已拉远 +${stretch} ATR（过热追高区，${pullbackHint}），勿市价追多`,
      });
    } else if (Number.isFinite(stretch) && stretch >= 1.4) {
      bump('warn');
      items.push({
        key: 'pos4h',
        label: '4H 位置',
        level: 'warn',
        text: `距 4H EMA20 +${stretch} ATR（偏远，建议挂单等回踩 ${pullbackHint}）`,
      });
    } else if (Number.isFinite(stretch) && stretch <= -1.5 && dir === 'long') {
      bump('warn');
      items.push({
        key: 'pos4h',
        label: '4H 位置',
        level: 'warn',
        text: `处于 4H EMA20 下方 ${stretch} ATR（左侧弱势位，确认是否接飞刀）`,
      });
    } else if (Number.isFinite(stretch)) {
      items.push({
        key: 'pos4h',
        label: '4H 位置',
        level: 'ok',
        text: `距 4H EMA20 ${stretch >= 0 ? '+' : ''}${stretch} ATR（正常可评估区，${pullbackHint}）`,
      });
    }
  } else {
    if (Number.isFinite(stretch) && stretch <= -2.2) {
      bump('danger');
      items.push({
        key: 'pos4h',
        label: '4H 位置',
        level: 'danger',
        text: `已跌离 4H EMA20 达 ${stretch} ATR（追空过热区，${pullbackHint}），易暴力反弹`,
      });
    } else if (Number.isFinite(stretch) && stretch <= -1.4) {
      bump('warn');
      items.push({
        key: 'pos4h',
        label: '4H 位置',
        level: 'warn',
        text: `偏离 4H EMA20 ${stretch} ATR（偏远，建议等反弹 ${pullbackHint} 再空）`,
      });
    } else if (Number.isFinite(stretch) && stretch >= 1.5) {
      bump('warn');
      items.push({
        key: 'pos4h',
        label: '4H 位置',
        level: 'warn',
        text: `处于 4H EMA20 上方 +${stretch} ATR（左侧摸顶位，等 1H 走弱确认）`,
      });
    } else if (Number.isFinite(stretch)) {
      items.push({
        key: 'pos4h',
        label: '4H 位置',
        level: 'ok',
        text: `距 4H EMA20 ${stretch >= 0 ? '+' : ''}${stretch} ATR（正常可评估区，${pullbackHint}）`,
      });
    }
  }

  // 2. 1H Trigger (pullback stabilization)
  const trigger = dir === 'short' ? timing.trigger1hShort : timing.trigger1hLong;
  const stopRef = dir === 'short' ? timing.swingStopShort : timing.swingStopLong;
  const stopRefPct = dir === 'short' ? timing.swingStopShortPct : timing.swingStopLongPct;
  const stopRefText = Number.isFinite(stopRef) && Number.isFinite(stopRefPct)
    ? `，1H 近6根${dir === 'short' ? '高' : '低'}点止损参考 ${formatTimingPrice(stopRef)}（约 ${pct1(stopRefPct)}）`
    : '';

  if (trigger === 'reclaimed') {
    items.push({
      key: 'trig1h',
      label: '1H 节奏',
      level: 'ok',
      text: `1H 回踩后已企稳站${dir === 'short' ? '回 EMA20 下方' : '回 EMA20 上方'}${stopRefText}`,
    });
  } else if (trigger === 'pulling_back') {
    bump('warn');
    items.push({
      key: 'trig1h',
      label: '1H 节奏',
      level: 'warn',
      text: `1H 仍在${dir === 'short' ? '反弹' : '回踩'}中（尚未站回 1H EMA20 ${formatTimingPrice(timing.ema20_1h)}），建议等 1H 收线企稳再动手`,
    });
  } else if (trigger === 'extended') {
    bump('warn');
    items.push({
      key: 'trig1h',
      label: '1H 节奏',
      level: 'warn',
      text: `1H 仍在高位延伸，未出现有效回踩；追单止损空间大${stopRefText}`,
    });
  } else if (trigger === 'above_ema' || trigger === 'below_ema') {
    items.push({
      key: 'trig1h',
      label: '1H 节奏',
      level: 'ok',
      text: `1H 顺向运行于 EMA20 ${dir === 'short' ? '下方' : '上方'}${stopRefText}`,
    });
  }

  // 3. Volatility + Leverage / Stop-Distance Check (directly prevents 3x noise stop-outs)
  const volParts = [];
  if (Number.isFinite(atr4h)) volParts.push(`4H ATR ${pct1(atr4h)}`);
  if (Number.isFinite(atr1dPct)) volParts.push(`1D ATR ${pct1(atr1dPct)}`);
  const volSummary = volParts.join(' · ');

  if (Number.isFinite(userStopPct) && Number.isFinite(atr4h) && userStopPct < atr4h * 1.0) {
    bump('danger');
    items.push({
      key: 'vol',
      label: '波动与止损',
      level: 'danger',
      text: `你设的止损仅 ${pct1(userStopPct)}，小于 1 倍 4H 正常波动（${volSummary}），极易被正常洗盘扫损`,
    });
  } else if (Number.isFinite(marginHitAtNormalDip) && lev >= 2 && marginHitAtNormalDip >= 0.10) {
    const level = (marginHitAtNormalDip >= 0.14 || (Number.isFinite(stretch) && Math.abs(stretch) >= 1.4)) ? 'danger' : 'warn';
    bump(level);
    const safeLev = normalDipPct > 0 ? Math.max(1, Math.floor((0.06 / normalDipPct) * 2) / 2) : null;
    items.push({
      key: 'vol',
      label: '波动与杠杆',
      level,
      text: `${lev}× 杠杆下，单次正常 4H 回踩（1.5×ATR ≈ ${pct1(normalDipPct)}）就会造成约 -${(marginHitAtNormalDip * 100).toFixed(0)}% 保证金浮亏${safeLev && safeLev < lev ? `；建议降至 ≤ ${safeLev}×` : ''}或等回踩支撑再进`,
    });
  } else if (volSummary) {
    items.push({
      key: 'vol',
      label: '波动参考',
      level: 'ok',
      text: `${volSummary} · 正常 4H 回踩约 ${pct1(normalDipPct)}（波段止损建议留足此宽度）`,
    });
  }

  // 4. BTC 4H Market Headwind Check
  if (dir === 'long' && timing.btcTrend4h === 'down') {
    bump('warn');
    items.push({
      key: 'btc',
      label: '大盘 4H',
      level: 'warn',
      text: 'BTC 4H 当前偏空，大盘逆风下 1D 强势山寨也易跟随急跌',
    });
  } else if (dir === 'short' && timing.btcTrend4h === 'up') {
    bump('warn');
    items.push({
      key: 'btc',
      label: '大盘 4H',
      level: 'warn',
      text: 'BTC 4H 当前偏多，逆大盘做空谨防强势轧空',
    });
  }

  // Overall verdict
  const isOverheated = dir === 'short'
    ? (Number.isFinite(stretch) && stretch <= -1.4)
    : (Number.isFinite(stretch) && stretch >= 1.4);

  let verdict = 'ready';
  let verdictLabel = '4H/1H 位置较舒适';
  let tagType = 'success';

  if (worstLevel === 'danger') {
    verdict = 'avoid';
    verdictLabel = isOverheated ? '过热防追 · 勿市价高杠杆' : '波动/止损偏紧 · 高扫损风险';
    tagType = 'danger';
  } else if (worstLevel === 'warn') {
    verdict = isOverheated || trigger === 'pulling_back' ? 'wait' : 'caution';
    verdictLabel = isOverheated
      ? '1D 虽强但 4H 偏热 · 等回踩'
      : trigger === 'pulling_back'
        ? '回踩中 · 等 1H 企稳再扣扳机'
        : '谨慎控仓 · 注意波动或大盘';
    tagType = 'warning';
  } else if (Number.isFinite(score1d) && score1d >= 70 && dir === 'long') {
    verdictLabel = '1D 强势 + 4H/1H 位置舒适';
  }

  return {
    verdict,
    verdictLabel,
    tagType,
    items,
    pullbackPrice: timing.ema20_4h,
    swingStopPrice: stopRef,
    swingStopPct: stopRefPct,
    normalDipPct,
    userStopPct,
    marginHitAtNormalDip,
  };
}

/**
 * Compact, plain-language 4H/1H entry hint for ranking table cells & quick action summaries.
 */
export function summarizeTimingHint(timing, {
  direction = '做多',
  atr1dPct = null,
  score1d = null,
} = {}) {
  if (!timing) return null;
  const evalResult = evaluateEntryTiming(timing, { direction, atr1dPct, score1d });
  if (!evalResult) return null;

  const dir = direction === '做空' ? 'short' : 'long';
  const stretch = timing.stretch4hAtr;
  const trigger = dir === 'short' ? timing.trigger1hShort : timing.trigger1hLong;
  const isOverheated = dir === 'short'
    ? (Number.isFinite(stretch) && stretch <= -1.4)
    : (Number.isFinite(stretch) && stretch >= 1.4);

  let badge = '可关注';
  if (evalResult.verdict === 'avoid') {
    badge = isOverheated ? '过热别追' : '波动偏大';
  } else if (evalResult.verdict === 'wait') {
    badge = isOverheated ? '等回踩' : '等1H企稳';
  } else if (evalResult.verdict === 'caution') {
    badge = timing.btcTrend4h === (dir === 'short' ? 'up' : 'down') ? '大盘逆风' : '谨慎控仓';
  }

  let subText = '';
  if (isOverheated && Number.isFinite(timing.ema20_4h)) {
    subText = `回踩看 ${formatTimingPrice(timing.ema20_4h)}`;
  } else if (trigger === 'pulling_back' && Number.isFinite(timing.ema20_1h)) {
    subText = `站回 ${formatTimingPrice(timing.ema20_1h)} 再看`;
  } else if (Number.isFinite(evalResult.swingStopPrice) && Number.isFinite(evalResult.swingStopPct)) {
    subText = `参考损 ${formatTimingPrice(evalResult.swingStopPrice)} (-${pct1(evalResult.swingStopPct)})`;
  } else if (Number.isFinite(evalResult.normalDipPct)) {
    subText = `4H波幅约 ${pct1(evalResult.normalDipPct)}`;
  }

  const pullbackZone = Number.isFinite(timing.pullbackLow4h) && Number.isFinite(timing.pullbackHigh4h)
    ? `${formatTimingPrice(timing.pullbackLow4h)} ~ ${formatTimingPrice(timing.pullbackHigh4h)}`
    : '';
  const safeLev = Number.isFinite(evalResult.normalDipPct) && evalResult.normalDipPct > 0
    ? Math.max(1, Math.min(5, Math.floor((0.08 / evalResult.normalDipPct) * 2) / 2))
    : null;
  const tooltip = [
    evalResult.verdictLabel,
    ...evalResult.items.map(item => `${item.label}：${item.text}`),
  ].join('；');

  return {
    badge,
    tagType: evalResult.tagType,
    verdict: evalResult.verdict,
    verdictLabel: evalResult.verdictLabel,
    subText,
    pullbackZone,
    pullbackPrice: timing.ema20_4h,
    swingStopPrice: evalResult.swingStopPrice,
    swingStopPct: evalResult.swingStopPct,
    normalDipPct: evalResult.normalDipPct,
    safeLev,
    tooltip,
    evalResult,
  };
}

/**
 * Deterministic synthetic 4H + 1H timing data for ?demo=1 preview mode.
 */
export function buildDemoTiming(symbol, basePrice = 100) {
  let seed = 0;
  for (const ch of String(symbol || 'BTC')) seed = (seed * 31 + ch.charCodeAt(0)) % 997;
  const price0 = Number.isFinite(Number(basePrice)) && Number(basePrice) > 0 ? Number(basePrice) : 100;
  const now = Date.now();
  const vol = 0.018 + (seed % 5) * 0.004;
  const mode = seed % 3; // 0: extended, 1: reclaimed pullback, 2: pulling back

  const makeSeries = (count, stepMs, stepVol) => {
    const out = [];
    let p = price0 * (mode === 0 ? 0.86 : 0.96);
    for (let i = 0; i < count; i++) {
      const ts = now - (count - i) * stepMs;
      const frac = i / (count - 1);
      let drift = 0.002;
      if (mode === 0 && frac > 0.8) drift = 0.012;
      else if (mode === 1 && frac > 0.78 && frac < 0.94) drift = -0.006;
      else if (mode === 1 && frac >= 0.94) drift = 0.008;
      else if (mode === 2 && frac > 0.85) drift = -0.008;
      const open = p;
      const close = open * (1 + drift + Math.sin(i * 1.3 + seed) * stepVol * 0.35);
      const high = Math.max(open, close) * (1 + stepVol * 0.45);
      const low = Math.min(open, close) * (1 - stepVol * 0.45);
      out.push({ ts, open, high, low, close, volume: 1000, confirmed: i < count - 1 });
      p = close;
    }
    return out;
  };

  return computeEntryTiming({
    symbol,
    instId: `${symbol}-USDT-SWAP`,
    candles4h: makeSeries(60, 4 * 3600000, vol),
    candles1h: makeSeries(60, 3600000, vol * 0.55),
    btcCandles4h: symbol === 'BTC' ? [] : makeSeries(60, 4 * 3600000, 0.014),
    fetchedAt: new Date(now).toISOString(),
  });
}
