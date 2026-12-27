const amountPattern = /^\$?\s*([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*(?:USDT|USD|U|美元|刀)?$/i;
const signedStopPattern = /^(?:(锁盈|锁定盈利|保底盈利|止盈|盈利|亏损|预计亏损|止损)\s*)?([+-])?\s*\$?\s*([+-])?\s*((?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*(?:USDT|USD|U|美元|刀)?$/i;
const directionSign = { win: 1, loss: -1, flat: 0 };
const nonEntryActions = new Set(['add', 'reduce', 'stop', 'takeProfit']);

export function normalizeAssetKey(asset) {
  return String(asset || '').trim().toUpperCase().replace(/[-_/ ]/g, '').replace(/USDT(?:SWAP)?$/, '');
}

export function readExpectedDollars(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.abs(value) : null;
  const text = String(value ?? '').normalize('NFKC').trim().replace(/^(?:约|≈|~)\s*/, '').replace('−', '-');
  const match = text.match(amountPattern);
  if (!match) return null;
  const magnitude = Math.abs(Number(match[1].replaceAll(',', '')));
  return Number.isFinite(magnitude) ? magnitude : null;
}

// Signed PnL if current SL triggers: negative = loss, 0 = breakeven, positive = locked profit (trailing stop).
// Unsigned values (e.g. "80 USDT" or 45) stay negative for full backward compatibility.
export function readSignedStopPnl(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value === 0 ? 0 : -Math.abs(value);
  }
  const text = String(value ?? '').normalize('NFKC').trim().replace(/^(?:约|≈|~)\s*/, '').replaceAll('−', '-');
  if (!text) return null;
  const match = text.match(signedStopPattern);
  if (!match) return null;
  const [, word = '', signBefore, signAfter, rawNumber] = match;
  if (signBefore && signAfter) return null;
  const sign = signBefore || signAfter || '';
  const magnitude = Number(rawNumber.replaceAll(',', ''));
  if (!Number.isFinite(magnitude)) return null;
  if (magnitude === 0) return 0;
  const profitWord = /^(?:锁盈|锁定盈利|保底盈利|止盈|盈利)$/.test(word);
  if (sign === '+' || (profitWord && sign !== '-')) return magnitude;
  return -magnitude;
}

// Single canonical interpretation of signed stop-loss PnL across portfolio risk,
// decision cards, exit adjustment history, summary text, and the stop editor dialog.
export function classifyStopPnl(rawValue, {
  fallbackStopPnl = null,
  hasStopLevel = false,
  corrected = false,
} = {}) {
  let explicit = null;
  if (corrected) {
    const dollars = readExpectedDollars(rawValue);
    if (dollars !== null) explicit = dollars > 0 ? -dollars : 0;
  } else {
    explicit = readSignedStopPnl(rawValue);
  }
  const stopPnl = explicit ?? (hasStopLevel && Number.isFinite(fallbackStopPnl) ? fallbackStopPnl : null);
  const autoComputed = explicit === null && stopPnl !== null;
  const status = stopPnl === null ? 'unprotected' : stopPnl > 0 ? 'locked' : stopPnl === 0 ? 'breakeven' : 'loss';
  const isLocked = status === 'locked';
  const isBreakeven = status === 'breakeven';
  const isLoss = status === 'loss';
  const risk = stopPnl === null ? null : Math.max(0, -stopPnl);
  const lockedProfit = stopPnl === null ? null : Math.max(0, stopPnl);
  const warning = stopPnl !== null ? '' : hasStopLevel ? '待补止损金额' : '未填止损';
  const label = corrected
    ? 'SL 预计亏损 · 已更正'
    : isLocked
      ? 'SL 保底锁盈'
      : isBreakeven
        ? 'SL 已保本'
        : 'SL 预计亏损';
  const shortLabel = isLocked ? '保底锁盈' : isBreakeven ? '已保本' : '预计亏损';
  const levelLabel = isLocked ? '保护止损位' : isBreakeven ? '保本止损位' : '止损位';
  return {
    stopPnl,
    status,
    isLocked,
    isBreakeven,
    isLoss,
    isUnprotected: status === 'unprotected',
    risk,
    lockedProfit,
    autoComputed,
    warning,
    label,
    shortLabel,
    levelLabel,
  };
}

export function isBreakevenStopAmount(raw) {
  const text = String(raw || '').trim();
  return Boolean(text) && readSignedStopPnl(text) === 0;
}

export function parseStopEditorState(change = {}) {
  const raw = String(change.amount || '').trim();
  if (change.mode === 'breakeven') {
    return { mode: 'locked', amount: '0 USDT' };
  }
  if (['loss', 'locked'].includes(change.mode)) {
    return { mode: change.mode, amount: raw };
  }
  if (!raw) return { mode: 'loss', amount: '' };
  const info = classifyStopPnl(raw);
  if (info.isBreakeven) return { mode: 'locked', amount: raw };
  if (info.isLocked) {
    return {
      mode: 'locked',
      amount: raw.replace(/^(?:约|≈|~)?\s*(?:锁盈|锁定盈利|保底盈利|止盈|盈利)?\s*\+\s*/, ''),
    };
  }
  return { mode: 'loss', amount: raw };
}

export function formatStopAmountForSave(change = {}) {
  const mode = change.mode || 'loss';
  const raw = String(change.amount || '').trim();
  if (!raw) return '';
  if (readSignedStopPnl(raw) === 0) return '0 USDT';
  const cleaned = raw.replace(/^[+-]\s*/, '');
  if (!cleaned) return '';
  return mode === 'locked' ? `+${cleaned}` : cleaned;
}

export function formatStopEstimateHint(value) {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (value > 0) return `按当前仓位估算：移动锁盈 +${abs} USDT（留空将自动按此估算）`;
  if (value === 0) return '按当前仓位估算：已保本 0.00 USDT';
  return `按当前仓位估算：预计亏损 ${abs} USDT（留空将自动按此估算）`;
}

export function applyStopEstimateToChange(stopChange, value) {
  if (!stopChange || !Number.isFinite(value)) return stopChange;
  const formatted = Number(Math.abs(value).toFixed(2)) + ' USDT';
  if (value > 0) {
    stopChange.mode = 'locked';
    stopChange.amount = formatted;
  } else if (value === 0) {
    stopChange.mode = 'locked';
    stopChange.amount = '0 USDT';
  } else {
    stopChange.mode = 'loss';
    stopChange.amount = formatted;
  }
  return stopChange;
}

export function readExpectedPnl(review) {
  const {expectedResult, expectedAmount} = review || {};
  if (!Object.hasOwn(directionSign, expectedResult)) return null;
  const amount = readExpectedDollars(expectedAmount);
  if (amount === null) return null;
  return amount * directionSign[expectedResult] || 0;
}

export const tradeDirections = { '做多': '做多', '做空': '做空' };
export const exitMethods = { stopExit: '止损离场', profitExit: '止盈离场', exit: '主动平仓', liquidation: '强制平仓', other: '其他退出' };

export function canRecordExit(trade) {
  const { decisionCheck = {}, processReview } = trade.psychology;
  return hasExecuted(processReview?.outcome) && !decisionCheck.parentTradeId &&
    !nonEntryActions.has(decisionCheck.action);
}

export function hasExecuted(outcome) {
  return ['followed', 'deviated', 'executed'].includes(outcome);
}

// The first plan can be partial. Keep the earliest usable amount for each side independently.
function firstAmount(...values) {
  return values.map(readExpectedDollars).find(value => value > 0);
}

export function initialRiskAmount(check) {
  return firstAmount(check.initialRiskAtStop, check.originalPlan?.riskAtStop, check.plan?.riskAtStop);
}

function initialProfitAmount(check) {
  return firstAmount(check.initialProfitAtTake, check.originalPlan?.profitAtTake, check.plan?.profitAtTake);
}

function comparisonTarget({decisionCheck, processReview}, win) {
  // An explicit blank correction must not bring back the original budget.
  if (!win && processReview && Object.hasOwn(processReview, 'correctedRiskAtStop')) {
    return {target: processReview.correctedRiskAtStop, fromExpectation: false};
  }
  const planned = win ? initialProfitAmount(decisionCheck) : initialRiskAmount(decisionCheck);
  if (planned) return {target: planned, fromExpectation: false};
  const expected = readExpectedPnl(processReview);
  const matches = win ? expected > 0 : expected < 0;
  return {target: matches ? Math.abs(expected) : null, fromExpectation: matches};
}

export function lossBudget(psychology) {
  return comparisonTarget(psychology, false).target;
}

// Canonical 1R risk budget shared by Close Archive cards, review reports, factor attribution,
// psychology analysis, and entry warnings so correctedRiskAtStop never drifts across views.
export function tradeRiskBudget(trade) {
  const p = trade?.psychology;
  if (!p?.decisionCheck) return null;
  const review = p.processReview;
  if (review && (review.archivedAt || Object.hasOwn(review, 'correctedRiskAtStop'))) {
    const budget = lossBudget(p);
    return Number.isFinite(budget) && budget > 0 ? budget : null;
  }
  const planned = initialRiskAmount(p.decisionCheck);
  return Number.isFinite(planned) && planned > 0 ? planned : null;
}

export function computeTradeR(trade, pnl) {
  if (!Number.isFinite(pnl)) return null;
  const risk = tradeRiskBudget(trade);
  return risk > 0 && Number.isFinite(pnl / risk) ? pnl / risk : null;
}

export function rememberInitialAmounts(check, previous) {
  check.initialRiskAtStop = (previous && initialRiskAmount(previous)) ?? initialRiskAmount(check);
  check.initialProfitAtTake = (previous && initialProfitAmount(previous)) ?? initialProfitAmount(check);
}

export function createOutcomeBucket(meta = {}) {
  return { ...meta, count: 0, wins: 0, losses: 0, flats: 0, net: 0, rSum: 0, rCount: 0 };
}

export function recordOutcome(bucket, pnl, tradeR = null) {
  bucket.count++;
  bucket.net += pnl;
  if (pnl > 0) bucket.wins++;
  else if (pnl < 0) bucket.losses++;
  else bucket.flats++;
  if (tradeR !== null && Number.isFinite(tradeR)) {
    bucket.rSum += tradeR;
    bucket.rCount++;
  }
}

export function finalizeOutcomeBucket(bucket, { winRatePct = true } = {}) {
  const ratio = bucket.count ? bucket.wins / bucket.count : 0;
  return {
    ...bucket,
    winRate: winRatePct ? Math.round(ratio * 100) : ratio,
    meanR: bucket.rCount ? bucket.rSum / bucket.rCount : null,
  };
}

// Canonical settled Close Archive projector shared across review and attribution reports.
export function settledCloseArchives(decisions, { from = '', to = '' } = {}) {
  const entries = (Array.isArray(decisions) ? decisions : []).filter(t => {
    const check = t?.psychology?.decisionCheck;
    if (!check || check.parentTradeId || nonEntryActions.has(check.action)) return false;
    return (!from || t.date >= from) && (!to || t.date <= to);
  });

  const settled = [];
  for (const trade of entries) {
    const review = trade.psychology?.processReview || {};
    const check = trade.psychology?.decisionCheck || {};
    const isFinal = Boolean(review.archivedAt) || trade.status === 'closed';
    if (!isFinal || ['skipped', 'cancelled'].includes(trade.status) || review.outcome === 'noTrade' || !Number.isFinite(review.actualPnl)) {
      continue;
    }
    const pnl = review.actualPnl;
    const risk = tradeRiskBudget(trade);
    const tradeR = risk > 0 && Number.isFinite(pnl / risk) ? pnl / risk : null;
    settled.push({ trade, check, review, pnl, risk, tradeR });
  }
  return { entries, settled };
}

export function compareExitToPlan(trade) {
  const {processReview} = trade.psychology;
  if (!processReview?.archivedAt || !canRecordExit(trade) || ['skipped', 'cancelled'].includes(trade.status)) return null;
  const actual = processReview.actualPnl;
  if (!Number.isFinite(actual)) return {kind: 'missingActual'};
  if (actual === 0) return {kind: 'flat'};
  const win = actual > 0;
  const {target, fromExpectation} = comparisonTarget(trade.psychology, win);
  if (!Number.isFinite(target) || target <= 0) return {kind: win ? 'missingTP' : 'missingSL'};
  const ratio = Math.abs(actual) / target;
  return {kind: win ? 'win' : 'loss', target, ratio, gap: Math.abs(actual) - target, fromExpectation};
}

function positivePrice(value) {
  const text = String(value ?? '').trim();
  return /^\d+(?:\.\d+)?$/.test(text) && Number(text) > 0 ? Number(text) : null;
}

function movedStopOut(trade) {
  return (trade.psychology.exitAdjustments?.items || []).some(item => {
    const stop = item.changes?.stop;
    const from = positivePrice(stop?.from);
    const to = positivePrice(stop?.to);
    if (!from || !to) return false;
    return trade.direction === '做多' ? to < from : trade.direction === '做空' && to > from;
  });
}

export function planDeviation(trades) {
  const groups = new Map();
  const rows = [];
  let excess = 0, widened = 0, over = 0, missing = 0, shortfall = 0;
  let losses = 0, wins = 0, widerExcess = 0;
  for (const trade of trades) {
    if (!trade.psychology?.decisionCheck) continue;
    const comparison = compareExitToPlan(trade);
    if (!comparison) continue;
    const review = trade.psychology.processReview;
    const key = review.execution || review.outcome;
    if (!groups.has(key)) groups.set(key, { key, count: 0, net: 0, over: 0, excess: 0, losses: 0 });
    const group = groups.get(key);
    if (!Number.isFinite(review.actualPnl)) { missing++; continue; }
    group.count++;
    group.net += review.actualPnl;
    const loss = comparison.kind === 'loss';
    const win = comparison.kind === 'win';
    const gap = loss ? comparison.gap : win ? -comparison.gap : null;
    const wider = movedStopOut(trade);
    if (wider) widened++;
    if (loss) {
      losses++;
      group.losses++;
    }
    if (win) wins++;
    if (loss && gap > 0) {
      if (wider) widerExcess += gap;
      over++;
      group.over++;
      excess += gap;
      group.excess += gap;
    }
    if (win && gap > 0) shortfall += gap;
    if (comparison.kind.startsWith('missing')) missing++;
    rows.push({ trade, key, comparison, gap, wider, actual: review.actualPnl });
  }
  rows.sort((a, b) => (b.gap ?? -Infinity) - (a.gap ?? -Infinity) || String(b.trade.date).localeCompare(String(a.trade.date)));
  return { groups: [...groups.values()].filter(g => g.count), rows, excess, over, widened, missing, shortfall, losses, wins, widerExcess };
}

export function summarizeExitComparisons(trades) {
  const counts = {win: 0, loss: 0, flat: 0, missingActual: 0, missingTP: 0, missingSL: 0};
  let eligible = 0, winSum = 0, lossSum = 0;
  let overBudgetCount = 0, overrunSum = 0;
  for (const trade of trades) {
    const comparison = compareExitToPlan(trade);
    if (!comparison) continue;
    eligible++;
    counts[comparison.kind]++;
    if (comparison.kind === 'win') winSum += comparison.ratio;
    if (comparison.kind === 'loss') {
      lossSum += comparison.ratio;
      if (comparison.gap > 0) {
        overBudgetCount++;
        overrunSum += comparison.gap / comparison.target;
      }
    }
  }
  return {
    ...counts, eligible, included: counts.win + counts.loss,
    meanTP: counts.win ? winSum / counts.win : null,
    meanSL: counts.loss ? lossSum / counts.loss : null,
    overBudgetCount,
    overBudgetRate: counts.loss ? overBudgetCount / counts.loss : null,
    meanLossOverrun: overBudgetCount ? overrunSum / overBudgetCount : counts.loss ? 0 : null,
    overallLossOverrun: counts.loss ? overrunSum / counts.loss : null,
  };
}

export function summarizeActualReturns(trades) {
  const summary = {eligible: 0, included: 0, wins: 0, losses: 0, flats: 0, net: 0};
  for (const trade of trades) {
    if (!canRecordExit(trade)) continue;
    summary.eligible++;
    const {actualPnl} = trade.psychology.processReview;
    if (!Number.isFinite(actualPnl)) continue;
    summary.included++;
    summary.net += actualPnl;
    if (actualPnl > 0) summary.wins++;
    else if (actualPnl < 0) summary.losses++;
    else summary.flats++;
  }
  return summary;
}
