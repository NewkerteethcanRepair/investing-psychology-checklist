import { hasExecuted } from './reconciliationReturns.mjs';

export const positionChangeActions = { add: '加仓', reduce: '减仓 / 部分止盈·止损' };

export const changesPosition = action => Object.hasOwn(positionChangeActions, action);
export const parentTradeId = trade => trade.psychology?.decisionCheck?.parentTradeId;

export function positionRecordDetails(trade) {
  const {decisionCheck: check, processReview, stage} = trade.psychology;
  const review = processReview || {};
  const executed = check.executedAt || hasExecuted(review.outcome);
  const skipped = !executed && review.outcome === 'noTrade';
  const legacySize = review.actualChangeSize ?? ((review.outcome === 'followed' || stage === 'after') ? check.changeSize : '');
  return {
    state: executed ? 'executed' : skipped ? 'skipped' : 'planned',
    size: (executed ? check.actualSize ?? legacySize : check.changeSize) ?? '',
  };
}

export function canAttachPositionReview(trade, reviewId) {
  const psychology = trade.psychology || {};
  return trade.id !== reviewId && !parentTradeId(trade) &&
    !['skipped', 'cancelled'].includes(trade.status) &&
    psychology.processReview?.outcome !== 'noTrade' &&
    (!psychology.decisionCheck?.action || ['entry', 'reentry'].includes(psychology.decisionCheck.action));
}

export function listParentTrades(trades, reviewId) {
  return trades.filter(trade => canAttachPositionReview(trade, reviewId))
    .sort((a, b) => (b.createdAt || b.date || '').localeCompare(a.createdAt || a.date || ''));
}

export function groupPositionReviews(trades) {
  const parents = new Map(trades.filter(trade => !parentTradeId(trade)).map(trade => [trade.id, trade]));
  const reviewsByParent = new Map();
  for (const trade of trades) {
    const parent = parentTradeId(trade);
    if (!parents.has(parent)) continue;
    if (!reviewsByParent.has(parent)) reviewsByParent.set(parent, []);
    reviewsByParent.get(parent).push(trade);
  }
  return { parents, reviewsByParent };
}

export function realizedPositionPnl(parent, records = []) {
  let total = 0;
  let loss = 0;
  let profit = 0;
  let count = 0;
  for (const record of records) {
    const check = record.psychology?.decisionCheck;
    if (!check || check.parentTradeId !== parent.id || check.action !== 'reduce') continue;
    if (positionRecordDetails(record).state !== 'executed') continue;
    const raw = check.realizedPnl;
    if (raw === '' || raw == null) continue;
    const pnl = Number(raw);
    if (!Number.isFinite(pnl)) continue;
    total += pnl;
    if (pnl < 0) loss += -pnl;
    else if (pnl > 0) profit += pnl;
    count++;
  }
  return { total: count ? total : null, loss, profit, count };
}

// Keep live estimates separate from the entry budget used for R and reconciliation.
export function currentExitPlan(trade, records = [], adjustments = trade.psychology.exitAdjustments?.items || [], estimates = new Set()) {
  const plan = {...trade.psychology.decisionCheck?.plan};
  const events = [];
  for (const item of adjustments) {
    const patch = {};
    for (const target of item.targets || [item.target]) {
      if (!['stop', 'takeProfit'].includes(target)) continue;
      const change = item.changes?.[target];
      if (change?.to) patch[target] = change.to;
      if (change?.amount) patch[target === 'stop' ? 'riskAtStop' : 'profitAtTake'] = change.amount;
    }
    events.push({at: Date.parse(item.at) || 0, patch});
  }
  for (const record of records) {
    const check = record.psychology?.decisionCheck;
    if (!check || check.parentTradeId !== trade.id || !changesPosition(check.action) ||
        positionRecordDetails(record).state !== 'executed') continue;
    events.push({at: Date.parse(check.executedAt || record.createdAt) || 0, patch: check.positionExit || {}, resized: true, auto: check.autoEstimates});
  }
  for (const {patch, resized, auto} of events.sort((a, b) => a.at - b.at)) {
    for (const [level, amount] of [['stop', 'riskAtStop'], ['takeProfit', 'profitAtTake']]) {
      const moved = patch[level] && patch[level] !== plan[level];
      if (patch[level]) plan[level] = patch[level];
      if (patch[amount] || moved || resized) {
        // null distinguishes invalidated amounts from fields never filled in.
        plan[amount] = patch[amount] || null;
        if (patch[amount] && auto?.includes(amount)) estimates.add(amount);
        else estimates.delete(amount);
      }
    }
  }
  return plan;
}
