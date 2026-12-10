const amountPattern = /^\$?\s*([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*(?:USD|USDT|美元|刀)?$/i;
const directionSign = { win: 1, loss: -1, flat: 0 };

export function readExpectedDollars(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.abs(value) : null;
  const text = String(value ?? '').normalize('NFKC').trim().replace(/^(?:约|≈|~)\s*/, '').replace('−', '-');
  const match = text.match(amountPattern);
  if (!match) return null;
  const magnitude = Math.abs(Number(match[1].replaceAll(',', '')));
  return Number.isFinite(magnitude) ? magnitude : null;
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
