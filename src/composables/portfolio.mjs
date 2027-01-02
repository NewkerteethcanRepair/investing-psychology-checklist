import {
  canAttachPositionReview,
  currentExitPlan,
  groupPositionReviews,
  hasUnreviewedPositionChange,
  parentTradeId,
  positionRecordDetails,
  realizedPositionPnl,
} from './positionReviews.mjs';
import {
  classifyStopPnl,
  hasExecuted,
  readExpectedDollars,
  readSignedStopPnl,
} from './reconciliationReturns.mjs';
import { computeStopPnl } from './entrySizing.mjs';
import { classifyAsset } from '../modules/alpha-factors/marketExchange.mjs';

const positiveNumber = value => (Number.isFinite(value) && value > 0 ? value : null);
const nonNegative = value => (Number.isFinite(value) && value >= 0 ? value : null);

function parseSize(size) {
  const match = String(size ?? '').normalize('NFKC').trim().match(/^(\d+(?:\.\d+)?|\.\d+)\s*(USDT|USD|%)?$/i);
  if (!match) return {};
  return match[2] === '%' ? { fraction: positiveNumber(+match[1] / 100) } : { margin: positiveNumber(+match[1]) };
}

// Combine margin/notional changes across executed adds & reduces.
// Legacy free text (e.g. "0.5 BTC" or "10 张") returns empty from parseSize and clears exposure.
export function currentExposure(parent, records) {
  const entry = parent.psychology.decisionCheck;
  const entryLeverage = positiveNumber(entry?.leverage) || 1;
  let invested = positiveNumber(entry?.investment);
  let total = positiveNumber(entry?.investment * entryLeverage);
  const events = records.filter(t => parentTradeId(t) === parent.id && positionRecordDetails(t).state === 'executed');
  const time = t => Date.parse(t.psychology.decisionCheck.executedAt || t.createdAt);
  for (const record of events.sort((a, b) => time(a) - time(b))) {
    const check = record.psychology.decisionCheck;
    const { margin, fraction } = parseSize(positionRecordDetails(record).size);
    const effectiveLeverage = (total && invested ? total / invested : null) || entryLeverage;
    if (check.action === 'add') {
      const addLeverage = positiveNumber(check.leverage) || effectiveLeverage;
      const hasBeforeOverride = check.beforeNotional !== undefined && check.beforeNotional !== null && check.beforeNotional !== '';
      const beforeVal = hasBeforeOverride ? nonNegative(+check.beforeNotional) : null;
      if (beforeVal !== null && beforeVal !== total) {
        const baseLeverage = (total && invested ? total / invested : null) || positiveNumber(entry?.leverage) || addLeverage;
        total = beforeVal;
        invested = beforeVal === 0 ? 0 : positiveNumber(beforeVal / baseLeverage);
      }
      const added = fraction ? (total > 0 ? positiveNumber(total * fraction) : null) : check.marginInput && positiveNumber(margin * addLeverage);
      total = total !== null && added ? positiveNumber(total + added) : null;
      invested = invested !== null && added && addLeverage >= 1 ? positiveNumber(invested + added / addLeverage) : null;
    } else if (fraction && fraction < 1) {
      total = total !== null ? nonNegative(total * (1 - fraction)) : null;
      invested = invested !== null ? nonNegative(invested * (1 - fraction)) : null;
    } else if (fraction && Math.abs(fraction - 1) <= 1e-9) {
      total = 0;
      invested = 0;
    } else if (margin) {
      if (invested !== null && invested > 0 && margin < invested - 1e-9) {
        const keep = (invested - margin) / invested;
        invested = positiveNumber(invested - margin);
        total = total !== null ? positiveNumber(total * keep) : positiveNumber(invested * effectiveLeverage);
      } else if (invested !== null && invested > 0 && Math.abs(margin - invested) <= 1e-9) {
        invested = 0;
        total = 0;
      } else if (total !== null && total > 0 && margin < total - 1e-9) {
        const keep = (total - margin) / total;
        total = positiveNumber(total - margin);
        invested = invested !== null ? positiveNumber(invested * keep) : positiveNumber(total / effectiveLeverage);
      } else if (total !== null && total > 0 && Math.abs(margin - total) <= 1e-9) {
        invested = 0;
        total = 0;
      } else {
        invested = total = null;
      }
    } else {
      invested = total = null;
    }
  }
  return { notional: total, margin: invested };
}

export function previewAdd({ size, leverage, before, plan, edits }) {
  const { margin, fraction } = parseSize(size);
  const rawBefore = String(before ?? '').trim();
  const base = rawBefore === '' ? null : nonNegative(Number(rawBefore));
  const added = fraction ? (base > 0 ? base * fraction : null) : positiveNumber(margin * Number(leverage));
  const ratio = fraction || (base > 0 && added ? added / base : null);
  const total = base !== null && added ? positiveNumber(base + added) : null;
  const values = {};
  const patch = {};
  const estimates = [];
  for (const [level, amount] of [['stop', 'riskAtStop'], ['takeProfit', 'profitAtTake']]) {
    const original = String(plan[level] ?? '').trim();
    values[level] = edits[level] ?? original;
    const target = values[level].trim() || original;
    if (target !== original) patch[level] = target;
    const current = String(plan[amount] ?? '').trim();
    const dollars = readExpectedDollars(current);
    let estimate = '';
    if (target === original && ratio && dollars !== null && Number.isFinite(dollars * (1 + ratio))) {
      const prefix = amount === 'riskAtStop' && readSignedStopPnl(current) > 0 ? '+' : '';
      estimate = prefix + String(Number((dollars * (1 + ratio)).toFixed(8))) + (/USDT$/i.test(current) ? ' USDT' : ' USD');
    }
    values[amount] = edits[amount] ?? (estimate || (target === original && !size ? current : ''));
    if (edits[amount]?.trim()) patch[amount] = edits[amount].trim();
    else if (edits[amount] === undefined && estimate) {
      patch[amount] = estimate;
      estimates.push(amount);
    }
  }
  return { added, total, ratio, values, patch, estimates };
}

function stopRisk(plan, fallbackStopPnl = null) {
  const stop = String(plan.stop ?? '').trim();
  const info = classifyStopPnl(plan.riskAtStop, { fallbackStopPnl, hasStopLevel: Boolean(stop) });
  return {
    stopPnl: info.stopPnl,
    risk: info.risk,
    lockedProfit: info.lockedProfit,
    stopStatus: info.status,
    autoComputed: info.autoComputed,
    warning: info.warning,
  };
}

export function holdingRows(trades) {
  const { parents, reviewsByParent } = groupPositionReviews(trades);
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
      executedAt: check.executedAt || trade.createdAt || '',
      okxPosId: check.okxPosId || '',
      okxOpenedAt: check.okxOpenedAt || '',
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
      ? stopRisk({ ...preview.values, stop: nextStop }, fallbackStopPnl)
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

export function summarizePortfolio({ rows, equity, floating, limit, riskMode = 'principal' }, add, preview) {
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
