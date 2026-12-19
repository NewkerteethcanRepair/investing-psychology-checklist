import { readExpectedDollars } from './reconciliationReturns.mjs';

export function parsePrice(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  const text = String(raw ?? '').normalize('NFKC').trim().replace(/^\$/, '').replaceAll(',', '');
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function parsePercentChange(raw) {
  const text = String(raw ?? '').normalize('NFKC').trim().replace('−', '-');
  const match = text.match(/^[+-]?(\d+(?:\.\d+)?)%$/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value / 100 : null;
}

// Signed PnL when a live/adjusted stop triggers: < 0 loss, 0 breakeven, > 0 locked profit.
export function computeStopPnl({ direction = '', notional, entryPrice, stop = '' } = {}) {
  const size = Number(notional);
  if (!Number.isFinite(size) || size <= 0) return null;
  const raw = String(stop ?? '').normalize('NFKC').trim().replaceAll('−', '-');
  if (!raw) return null;
  const pctMatch = raw.match(/^([+-])?(\d+(?:\.\d+)?)%$/);
  if (pctMatch) {
    const [, sign = '', rawPct] = pctMatch;
    const pct = Number(rawPct) / 100;
    if (!Number.isFinite(pct)) return null;
    if (pct === 0) return 0;
    return sign === '+' ? size * pct : -size * pct;
  }
  const entry = parsePrice(entryPrice);
  const stopPrice = parsePrice(raw);
  if (entry === null || stopPrice === null) return null;
  if (stopPrice === entry) return 0;
  if (direction === '做多') return size * (stopPrice - entry) / entry;
  if (direction === '做空') return size * (entry - stopPrice) / entry;
  return null;
}

function priceDistance(entryPrice, targetRaw, direction, isStop) {
  const pct = parsePercentChange(targetRaw);
  if (pct !== null) return { pct, warning: '' };
  const targetPrice = parsePrice(targetRaw);
  if (!(entryPrice > 0) || targetPrice === null) return { pct: null, warning: '' };
  if (targetPrice === entryPrice) {
    return { pct: null, warning: isStop ? '止损价与入场价相同' : '止盈价与入场价相同' };
  }
  const long = direction === '做多';
  const short = direction === '做空';
  if (isStop) {
    if (long && targetPrice > entryPrice) return { pct: null, warning: '做多止损价通常应低于入场价' };
    if (short && targetPrice < entryPrice) return { pct: null, warning: '做空止损价通常应高于入场价' };
  } else {
    if (long && targetPrice < entryPrice) return { pct: null, warning: '做多止盈价通常应高于入场价' };
    if (short && targetPrice > entryPrice) return { pct: null, warning: '做空止盈价通常应低于入场价' };
  }
  return { pct: Math.abs(targetPrice - entryPrice) / entryPrice, warning: '' };
}

export function computeEntryPreview({
  direction = '',
  investment,
  leverage,
  entryPrice,
  stop = '',
  takeProfit = '',
  riskAtStop = '',
  profitAtTake = '',
  equity,
  singleRiskPct,
} = {}) {
  const margin = Number.isFinite(Number(investment)) && Number(investment) > 0 ? Number(investment) : null;
  const lev = Number.isFinite(Number(leverage)) && Number(leverage) >= 1 ? Number(leverage) : 1;
  const notional = margin !== null ? margin * lev : null;
  const entry = parsePrice(entryPrice);

  const stopInfo = priceDistance(entry, stop, direction, true);
  const tpInfo = priceDistance(entry, takeProfit, direction, false);

  const autoRisk = notional !== null && stopInfo.pct !== null ? notional * stopInfo.pct : null;
  const autoProfit = notional !== null && tpInfo.pct !== null ? notional * tpInfo.pct : null;

  const manualRisk = readExpectedDollars(riskAtStop);
  const manualProfit = readExpectedDollars(profitAtTake);
  const effectiveRisk = manualRisk ?? autoRisk;
  const effectiveProfit = manualProfit ?? autoProfit;

  let inferredStopPrice = null;
  if (!String(stop ?? '').trim() && entry !== null && notional !== null && manualRisk > 0 && (direction === '做多' || direction === '做空')) {
    const pct = manualRisk / notional;
    if (direction === '做多' && pct < 1) inferredStopPrice = entry * (1 - pct);
    else if (direction === '做空') inferredStopPrice = entry * (1 + pct);
  }

  const equityNum = Number.isFinite(Number(equity)) && Number(equity) > 0 ? Number(equity) : null;
  const singlePct = Number.isFinite(Number(singleRiskPct)) && Number(singleRiskPct) > 0 ? Number(singleRiskPct) : null;
  const riskBudget = equityNum !== null && singlePct !== null ? equityNum * singlePct / 100 : null;
  const maxNotional = riskBudget !== null && stopInfo.pct > 0 ? riskBudget / stopInfo.pct : null;
  const maxMargin = maxNotional !== null ? maxNotional / lev : null;

  const rr = effectiveRisk > 0 && effectiveProfit > 0 ? effectiveProfit / effectiveRisk : null;
  const riskPctOfEquity = effectiveRisk > 0 && equityNum !== null ? (effectiveRisk / equityNum) * 100 : null;
  const exceedsSingleRisk = effectiveRisk !== null && riskBudget !== null && effectiveRisk > riskBudget * 1.0001;

  return {
    margin,
    leverage: lev,
    notional,
    entryPrice: entry,
    stopPct: stopInfo.pct,
    tpPct: tpInfo.pct,
    autoRisk,
    autoProfit,
    effectiveRisk,
    effectiveProfit,
    inferredStopPrice,
    rr,
    equity: equityNum,
    singleRiskPct: singlePct,
    riskBudget,
    maxNotional,
    maxMargin,
    riskPctOfEquity,
    exceedsSingleRisk,
    warnings: [stopInfo.warning, tpInfo.warning].filter(Boolean),
  };
}
