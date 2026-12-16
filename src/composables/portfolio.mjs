import {currentExposure} from './addPosition.mjs';
import {groupPositionReviews, currentExitPlan, canAttachPositionReview} from './positionReviews.mjs';
import {hasExecuted, readExpectedDollars} from './reconciliationReturns.mjs';

function stopRisk(plan) {
  const stop = String(plan.stop ?? '').trim();
  const risk = stop ? readExpectedDollars(plan.riskAtStop) : null;
  return {risk, warning: !stop ? '未填止损' : risk == null ? '待补止损金额' : ''};
}

export function holdingRows(trades) {
  const {parents, reviewsByParent} = groupPositionReviews(trades);
  const rows = [];
  for (const trade of parents.values()) {
    const p = trade.psychology || {};
    const review = p.processReview;
    if (!trade.psychology || p.recordType === 'execution' || p.positionHistory || p.orderExecution ||
        trade.status === 'closed' || review?.archivedAt || !canAttachPositionReview(trade)) continue;
    if (trade.status !== 'open' && !p.decisionCheck?.executedAt && !hasExecuted(review?.outcome)) continue;
    const children = reviewsByParent.get(trade.id) || [];
    const estimates = new Set();
    const plan = currentExitPlan(trade, children, undefined, estimates);
    rows.push({
      id: trade.id,
      asset: trade.asset || '',
      direction: trade.direction || '',
      date: trade.date || '',
      leverage: Number.isFinite(p.decisionCheck?.leverage) ? p.decisionCheck.leverage : null,
      stop: String(plan.stop ?? '').trim(),
      takeProfit: String(plan.takeProfit ?? '').trim(),
      name: [trade.asset, trade.direction, trade.date].filter(Boolean).join(' '),
      ...currentExposure(trade, children),
      ...stopRisk(plan),
      estimated: estimates.has('riskAtStop'),
    });
  }
  return rows;
}

export function summarize({rows, equity, floating, limit}, add, preview) {
  const items = rows.map(row => {
    if (!add || row.id !== add.parent) return row;
    return {...row, ...stopRisk({...preview.values, stop: preview.values.stop || add.plan.stop}),
      margin: row.margin && +add.before === row.notional && preview.added && +add.leverage >= 1 ? row.margin + preview.added / +add.leverage : null,
      notional: preview.total};
  });
  const sum = key => items.every(row => Number.isFinite(row[key])) ? items.reduce((n,row) => n + row[key], 0) : null;
  const risk = sum('risk');
  const pnl = items.length ? (String(floating ?? '').trim() && Number.isFinite(+floating) ? +floating : null) : 0;
  const inconsistent = risk !== null && pnl !== null && risk + pnl < 0;
  const remaining = risk === null || pnl === null || inconsistent ? null : risk + pnl;
  const pct = remaining !== null && +equity > 0 ? remaining / +equity * 100 : null;
  return {risk, margin: sum('margin'), notional: sum('notional'), remaining, inconsistent, pct,
    after: pct === null ? null : +equity - remaining, exceeded: +limit > 0 && pct > +limit};
}
