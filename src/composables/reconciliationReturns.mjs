const amountPattern = /^\$?\s*([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*(?:USDT|USD|U|美元|刀)?$/i;
const signedStopPattern = /^(?:(锁盈|锁定盈利|保底盈利|止盈|盈利|亏损|预计亏损|止损)\s*)?([+-])?\s*\$?\s*([+-])?\s*((?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*(?:USDT|USD|U|美元|刀)?$/i;
const directionSign = { win: 1, loss: -1, flat: 0 };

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
    !['add', 'reduce', 'stop', 'takeProfit'].includes(decisionCheck.action);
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

export function rememberInitialAmounts(check, previous) {
  check.initialRiskAtStop = (previous && initialRiskAmount(previous)) ?? initialRiskAmount(check);
  check.initialProfitAtTake = (previous && initialProfitAmount(previous)) ?? initialProfitAmount(check);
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
