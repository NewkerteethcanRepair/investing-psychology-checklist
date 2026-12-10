import { hasExecuted } from './reconciliationReturns.mjs';

export const positionChangeActions = { add: '加仓', reduce: '减仓 / 部分止盈' };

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
