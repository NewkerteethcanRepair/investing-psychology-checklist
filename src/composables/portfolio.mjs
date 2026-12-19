import {currentExposure} from './addPosition.mjs';
import {groupPositionReviews, currentExitPlan, canAttachPositionReview} from './positionReviews.mjs';
import {hasExecuted, readExpectedDollars} from './reconciliationReturns.mjs';
import {computeEntryPreview} from './entrySizing.mjs';

function stopRisk(plan, fallbackRisk = null) {
  const stop = String(plan.stop ?? '').trim();
  const explicit = readExpectedDollars(plan.riskAtStop);
  const risk = explicit ?? (stop ? fallbackRisk : null);
  const autoComputed = explicit == null && risk != null;
  return {
    risk,
    autoComputed,
    warning: risk != null ? '' : stop ? '待补止损金额' : '未填止损',
  };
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
    const exposure = currentExposure(trade, children);
    const check = p.decisionCheck || {};
    const entryPrice = Number.isFinite(Number(check.entryPrice)) && Number(check.entryPrice) > 0 ? Number(check.entryPrice) : null;
    const fallbackRisk = exposure.notional && plan.stop
      ? computeEntryPreview({
        direction: trade.direction,
        investment: exposure.notional,
        leverage: 1,
        entryPrice,
        stop: plan.stop,
      }).autoRisk
      : null;
    const stopInfo = stopRisk(plan, fallbackRisk);
    rows.push({
      id: trade.id,
      asset: trade.asset || '',
      direction: trade.direction || '',
      date: trade.date || '',
      leverage: Number.isFinite(check.leverage) ? check.leverage : null,
      entryPrice,
      stop: String(plan.stop ?? '').trim(),
      takeProfit: String(plan.takeProfit ?? '').trim(),
      name: [trade.asset, trade.direction, trade.date].filter(Boolean).join(' '),
      ...exposure,
      ...stopInfo,
      estimated: estimates.has('riskAtStop') || stopInfo.autoComputed,
    });
  }
  return rows;
}

function applyAddOverlay(rows, add, preview) {
  return rows.map(row => {
    if (!add || row.id !== add.parent) return row;
    const nextStop = preview.values.stop || add.plan.stop;
    const fallbackRisk = preview.total && nextStop
      ? computeEntryPreview({
        direction: row.direction,
        investment: preview.total,
        leverage: 1,
        entryPrice: row.entryPrice,
        stop: nextStop,
      }).autoRisk
      : null;
    return {
      ...row,
      ...stopRisk({...preview.values, stop: nextStop}, fallbackRisk),
      margin: row.margin && +add.before === row.notional && preview.added && +add.leverage >= 1
        ? row.margin + preview.added / +add.leverage : null,
      notional: preview.total,
    };
  });
}

export function summarize({rows, equity, floating, limit}, add, preview) {
  const items = applyAddOverlay(rows, add, preview);
  const sum = key => items.every(row => Number.isFinite(row[key])) ? items.reduce((n,row) => n + row[key], 0) : null;
  const risk = sum('risk');
  const pnl = items.length ? (String(floating ?? '').trim() && Number.isFinite(+floating) ? +floating : null) : 0;
  const inconsistent = risk !== null && pnl !== null && risk + pnl < 0;
  const remaining = risk === null || pnl === null || inconsistent ? null : risk + pnl;
  const pct = remaining !== null && +equity > 0 ? remaining / +equity * 100 : null;
  return {risk, margin: sum('margin'), notional: sum('notional'), remaining, inconsistent, pct,
    after: pct === null ? null : +equity - remaining, exceeded: +limit > 0 && pct > +limit};
}

export function summarizePortfolio({rows, equity, floating, limit}, add, preview) {
  const items = applyAddOverlay(rows, add, preview);
  const totalCount = items.length;
  const partial = key => {
    const valid = items.filter(row => Number.isFinite(row[key]));
    return {
      value: valid.length ? valid.reduce((sum, row) => sum + row[key], 0) : null,
      count: valid.length,
      complete: valid.length === totalCount,
    };
  };
  const margin = partial('margin');
  const notional = partial('notional');
  const risk = partial('risk');
  const unprotected = items.filter(row => !Number.isFinite(row.risk));
  const unprotectedMargin = unprotected.reduce((sum, row) => sum + (Number.isFinite(row.margin) ? row.margin : 0), 0);

  const rawFloating = String(floating ?? '').trim();
  const hasFloating = rawFloating !== '' && Number.isFinite(+rawFloating);
  const pnl = hasFloating ? +rawFloating : 0;
  const assumedZeroFloating = totalCount > 0 && !hasFloating;

  const equityNum = String(equity ?? '').trim() !== '' && Number.isFinite(+equity) && +equity > 0 ? +equity : null;
  const limitNum = String(limit ?? '').trim() !== '' && Number.isFinite(+limit) && +limit > 0 ? +limit : null;

  const inconsistent = risk.value !== null && risk.complete && risk.value + pnl < 0;
  const remaining = risk.value === null || inconsistent ? null : Math.max(0, risk.value + pnl);
  const pct = remaining !== null && equityNum !== null ? (remaining / equityNum) * 100 : null;
  const after = remaining !== null && equityNum !== null ? equityNum - remaining : null;
  const exceeded = pct !== null && limitNum !== null && pct > limitNum;

  return {
    totalCount,
    margin: margin.value,
    marginCount: margin.count,
    notional: notional.value,
    notionalCount: notional.count,
    risk: risk.value,
    riskCount: risk.count,
    riskComplete: risk.complete,
    unprotectedCount: unprotected.length,
    unprotectedMargin,
    assumedZeroFloating,
    inconsistent,
    remaining,
    pct,
    after,
    equity: equityNum,
    limit: limitNum,
    exceeded,
  };
}
