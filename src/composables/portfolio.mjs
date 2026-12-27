import {currentExposure} from './addPosition.mjs';
import {groupPositionReviews, currentExitPlan, canAttachPositionReview, realizedPositionPnl, hasUnreviewedPositionChange} from './positionReviews.mjs';
import {hasExecuted, readSignedStopPnl} from './reconciliationReturns.mjs';
import {computeStopPnl} from './entrySizing.mjs';
import {classifyAsset} from '../modules/alpha-factors/marketExchange.mjs';

function stopRisk(plan, fallbackStopPnl = null) {
  const stop = String(plan.stop ?? '').trim();
  const explicit = readSignedStopPnl(plan.riskAtStop);
  const stopPnl = explicit ?? (stop ? fallbackStopPnl : null);
  const autoComputed = explicit == null && stopPnl != null;
  const risk = stopPnl == null ? null : Math.max(0, -stopPnl);
  const lockedProfit = stopPnl == null ? null : Math.max(0, stopPnl);
  const stopStatus = stopPnl == null ? 'unprotected' : stopPnl > 0 ? 'locked' : stopPnl === 0 ? 'breakeven' : 'loss';
  return {
    stopPnl,
    risk,
    lockedProfit,
    stopStatus,
    autoComputed,
    warning: stopPnl != null ? '' : stop ? '待补止损金额' : '未填止损',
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
    const fallbackStopPnl = exposure.notional && plan.stop
      ? computeStopPnl({
        direction: trade.direction,
        notional: exposure.notional,
        entryPrice,
        stop: plan.stop,
      })
      : null;
    const stopInfo = stopRisk(plan, fallbackStopPnl);
    const realized = realizedPositionPnl(trade, children);
    const slNeedsCheck = hasUnreviewedPositionChange(trade, children);
    rows.push({
      id: trade.id,
      asset: trade.asset || '',
      direction: trade.direction || '',
      date: trade.date || '',
      leverage: Number.isFinite(check.leverage) ? check.leverage : null,
      entryPrice,
      stop: String(plan.stop ?? '').trim(),
      takeProfit: String(plan.takeProfit ?? '').trim(),
      factorSnapshot: check.factorSnapshot || null,
      name: [trade.asset, trade.direction, trade.date].filter(Boolean).join(' '),
      ...exposure,
      ...stopInfo,
      slNeedsCheck,
      realizedPnl: realized.total,
      realizedLoss: realized.loss,
      realizedProfit: realized.profit,
      realizedCount: realized.count,
      estimated: estimates.has('riskAtStop') || stopInfo.autoComputed,
    });
  }
  return rows;
}

function applyAddOverlay(rows, add, preview) {
  return rows.map(row => {
    if (!add || row.id !== add.parent) return row;
    const hasExitEdits = Boolean(add.edits && Object.keys(add.edits).length);
    const nextStop = hasExitEdits ? (preview.values.stop || add.plan.stop) : row.stop;
    const fallbackStopPnl = preview.total && nextStop
      ? computeStopPnl({
        direction: row.direction,
        notional: preview.total,
        entryPrice: row.entryPrice,
        stop: nextStop,
      })
      : null;
    const addLeverage = Number(add.leverage);
    const rawBefore = String(add.before ?? '').trim();
    const beforeNotional = rawBefore === '' ? null : Number(rawBefore);
    const baseLeverage = (row.margin && row.notional ? row.notional / row.margin : null)
      || (row.leverage >= 1 ? row.leverage : null)
      || (addLeverage >= 1 ? addLeverage : 1);
    const baseMargin = Number.isFinite(row.margin) && beforeNotional === row.notional
      ? row.margin
      : (beforeNotional !== null && Number.isFinite(beforeNotional) && beforeNotional >= 0 ? beforeNotional / baseLeverage : null);
    const stopPatch = hasExitEdits
      ? stopRisk({...preview.values, stop: nextStop}, fallbackStopPnl)
      : {};
    return {
      ...row,
      ...stopPatch,
      margin: baseMargin !== null && preview.added && addLeverage >= 1
        ? baseMargin + preview.added / addLeverage : null,
      notional: preview.total,
    };
  });
}

export function summarize({rows, equity, floating, limit}, add, preview) {
  const items = applyAddOverlay(rows, add, preview);
  const sum = key => items.every(row => Number.isFinite(row[key])) ? items.reduce((n, row) => n + row[key], 0) : null;
  const risk = sum('risk');
  const stopNetPnl = sum('stopPnl');
  const pnl = items.length ? (String(floating ?? '').trim() && Number.isFinite(+floating) ? +floating : null) : 0;
  const delta = stopNetPnl === null || pnl === null ? null : pnl - stopNetPnl;
  const inconsistent = delta !== null && delta < -1e-9;
  const remaining = delta === null || inconsistent ? null : Math.max(0, delta);
  const pct = remaining !== null && +equity > 0 ? remaining / +equity * 100 : null;
  return {risk, margin: sum('margin'), notional: sum('notional'), remaining, inconsistent, pct,
    after: pct === null ? null : +equity - remaining, exceeded: +limit > 0 && pct > +limit};
}

export function summarizePortfolio({rows, equity, floating, limit, riskMode = 'principal'}, add, preview) {
  const items = applyAddOverlay(rows, add, preview);
  const totalCount = items.length;
  const mode = riskMode === 'equity' ? 'equity' : 'principal';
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
  const stopNet = partial('stopPnl');
  const principalLoss = partial('risk');
  const locked = partial('lockedProfit');
  const realized = partial('realizedPnl');
  const realizedLoss = items.reduce((sum, row) => sum + (Number.isFinite(row.realizedLoss) ? row.realizedLoss : 0), 0);
  const realizedProfit = items.reduce((sum, row) => sum + (Number.isFinite(row.realizedProfit) ? row.realizedProfit : 0), 0);
  const totalStopNetPnl = stopNet.value !== null || realized.value !== null
    ? (stopNet.value ?? 0) + (realized.value ?? 0)
    : null;
  const unprotected = items.filter(row => !Number.isFinite(row.stopPnl));
  const unprotectedMargin = unprotected.reduce((sum, row) => sum + (Number.isFinite(row.margin) ? row.margin : 0), 0);

  // Directional net exposure & same-side crypto correlation concentration
  let longNotional = 0;
  let shortNotional = 0;
  let longCount = 0;
  let shortCount = 0;
  let longCryptoCount = 0;
  let shortCryptoCount = 0;
  for (const row of items) {
    const dir = row.direction;
    const size = Number.isFinite(row.notional) && row.notional > 0 ? row.notional : 0;
    const assetCls = classifyAsset(row.asset || '');
    const isCrypto = assetCls === 'crypto';
    if (dir === '做多') {
      longCount++;
      longNotional += size;
      if (isCrypto) longCryptoCount++;
    } else if (dir === '做空') {
      shortCount++;
      shortNotional += size;
      if (isCrypto) shortCryptoCount++;
    }
  }
  const grossNotional = longNotional + shortNotional;
  const netNotional = longNotional - shortNotional;
  const netExposurePct = grossNotional > 0 ? (Math.abs(netNotional) / grossNotional) * 100 : null;
  const netDirection = grossNotional > 0
    ? (netNotional > 1e-6 ? '做多' : netNotional < -1e-6 ? '做空' : '多空均衡')
    : (longCount > shortCount ? '做多' : shortCount > longCount ? '做空' : '');
  const sameSideCryptoMax = Math.max(longCryptoCount, shortCryptoCount);
  const sameSideCryptoDirection = longCryptoCount >= shortCryptoCount ? '做多' : '做空';
  const sameSideConcentrated = sameSideCryptoMax >= 3 && (netExposurePct === null || netExposurePct >= 65);
  const isHedged = longNotional > 0 && shortNotional > 0 && netExposurePct !== null && netExposurePct < 50;

  const rawFloating = String(floating ?? '').trim();
  const hasFloating = rawFloating !== '' && Number.isFinite(+rawFloating);
  const pnl = hasFloating ? +rawFloating : 0;
  const assumedZeroFloating = totalCount > 0 && !hasFloating;
  const needsFloatingForDrawdown = stopNet.value !== null && stopNet.value > 0 && !hasFloating;

  const equityNum = String(equity ?? '').trim() !== '' && Number.isFinite(+equity) && +equity > 0 ? +equity : null;
  const limitNum = String(limit ?? '').trim() !== '' && Number.isFinite(+limit) && +limit > 0 ? +limit : null;

  const inconsistent = stopNet.value !== null && stopNet.complete && hasFloating && pnl < stopNet.value - 1e-9;
  const principalRemaining = principalLoss.value === null || inconsistent
    ? null
    : Math.max(0, principalLoss.value + Math.min(0, pnl));
  const equityDrawdown = stopNet.value === null || inconsistent || needsFloatingForDrawdown
    ? null
    : Math.max(0, pnl - stopNet.value);
  const profitGiveback = equityDrawdown === null
    ? null
    : (hasFloating ? Math.max(0, pnl - Math.max(0, stopNet.value)) : 0);

  const principalPct = principalRemaining !== null && equityNum !== null ? (principalRemaining / equityNum) * 100 : null;
  const equityDrawdownPct = equityDrawdown !== null && equityNum !== null ? (equityDrawdown / equityNum) * 100 : null;

  const remaining = mode === 'equity' ? equityDrawdown : principalRemaining;
  const pct = remaining !== null && equityNum !== null ? (remaining / equityNum) * 100 : null;
  const after = equityDrawdown !== null && equityNum !== null ? equityNum - equityDrawdown : null;
  const exceeded = pct !== null && limitNum !== null && pct > limitNum;

  return {
    totalCount,
    margin: margin.value,
    marginCount: margin.count,
    notional: notional.value,
    notionalCount: notional.count,
    risk: principalLoss.value,
    riskCount: principalLoss.count,
    riskComplete: principalLoss.complete,
    stopNetPnl: stopNet.value,
    totalStopNetPnl,
    stopCount: stopNet.count,
    lockedProfit: locked.value ?? 0,
    realizedPnl: realized.value,
    realizedCount: realized.count,
    realizedLoss,
    realizedProfit,
    principalLoss: principalLoss.value,
    principalRemaining,
    principalPct,
    equityDrawdown,
    equityDrawdownPct,
    profitGiveback,
    needsFloatingForDrawdown,
    riskMode: mode,
    unprotectedCount: unprotected.length,
    unprotectedMargin,
    longNotional,
    shortNotional,
    longCount,
    shortCount,
    longCryptoCount,
    shortCryptoCount,
    grossNotional,
    netNotional,
    netExposurePct,
    netDirection,
    sameSideCryptoMax,
    sameSideCryptoDirection,
    sameSideConcentrated,
    isHedged,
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
