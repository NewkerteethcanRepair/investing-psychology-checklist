import {canRecordExit, normalizeAssetKey as symbol} from './reconciliationReturns.mjs';

function distance(trade, record) {
  const p = trade.psychology;
  const at = Date.parse(p.decisionCheck?.executedAt || (p.stage === 'after' ? '' : p.recordedAt || trade.createdAt));
  const opened = Date.parse(record.psychology.positionHistory.openedAt);
  if (!Number.isFinite(opened)) return null;
  if (!Number.isFinite(at)) return trade.date && trade.date === record.date ? 86400000 : null;
  const gap = Math.abs(opened - at);
  return gap <= 86400000 ? gap : null;
}

function supported(record) {
  const position = record.psychology?.positionHistory;
  return position?.closed && Number.isFinite(position.net) && ['USD','USDT'].includes(position.currency) &&
    ['做多','做空'].includes(record.direction) && symbol(record.asset) && Number.isFinite(Date.parse(position.openedAt));
}

function canMatchPosition(trade) {
  if (canRecordExit(trade)) return true;
  const p = trade.psychology;
  const check = p?.decisionCheck;
  if (!check || check.parentTradeId) return false;
  if (check.action && !['entry', 'reentry'].includes(check.action)) return false;
  if (['skipped', 'cancelled'].includes(trade.status)) return false;
  return !p.processReview?.outcome;
}

export function positionMatches(trade, trades) {
  const asset = symbol(trade.asset);
  if (!asset || !canMatchPosition(trade) || !['做多','做空'].includes(trade.direction)) return [];
  const taken = new Set(trades.filter(t => t.id !== trade.id).map(t => t.psychology?.processReview?.positionId).filter(Boolean));
  const matches = [];
  for (const t of trades) {
    const position = t.psychology?.positionHistory;
    if (!supported(t) || t.direction !== trade.direction || symbol(t.asset) !== asset || taken.has(t.id)) continue;
    const opened = Date.parse(position.openedAt);
    const gap = distance(trade,t);
    if (gap === null) continue;
    matches.push({id: t.id, asset: t.asset, direction: t.direction, opened, gap, net: position.net, currency: position.currency});
  }
  return matches.sort((a,b) => a.gap - b.gap || a.opened - b.opened);
}

export function applyMatch(trade, trades, review, id) {
  if (!id) {
    delete review.positionId;
    return '';
  }
  const candidate = { ...trade, psychology: { ...trade.psychology, processReview: review } };
  if (!canRecordExit(candidate)) return '该仓位已被占用、已更新或不再匹配，请重新选择或取消关联。';
  const match = positionMatches(candidate,trades).find(item => item.id === id);
  if (!match || match.net !== review.actualPnl) return '该仓位已被占用、已更新或不再匹配，请重新选择或取消关联。';
  review.positionId = id;
  return '';
}

// Search all decisions, even when the OKX close-date filter hides the opening date.
export function auditPositions(records, decisions) {
  const links = new Map();
  const byAsset = new Map();
  for (const trade of decisions) {
    const p = trade.psychology;
    const check = p?.decisionCheck;
    const id = p?.processReview?.positionId;
    if (id) {
      if (!links.has(id)) links.set(id, []);
      links.get(id).push(trade);
      continue;
    }
    if (!check || check.parentTradeId || (check.action && !['entry','reentry'].includes(check.action)) ||
        ['skipped','cancelled'].includes(trade.status) || p.processReview?.outcome === 'noTrade') continue;
    const key = symbol(trade.asset);
    if (!byAsset.has(key)) byAsset.set(key, []);
    byAsset.get(key).push(trade);
  }
  const counts = {missing:0, pending:0, conflict:0, linked:0, unsupported:0};
  const rows = [];
  for (const record of records) {
    const pos = record.psychology?.positionHistory;
    if (!pos?.closed) continue;
    const linked = links.get(record.id);
    let status;
    let candidates = [];
    if (linked) {
      candidates = linked;
      const t = linked[0];
      status = linked.length === 1 && supported(record) && canRecordExit(t) &&
        t.psychology.processReview.actualPnl === pos.net && symbol(t.asset) === symbol(record.asset) &&
        t.direction === record.direction && distance(t,record) !== null ? 'linked' : 'conflict';
    } else if (!supported(record)) status = 'unsupported';
    else {
      candidates = (byAsset.get(symbol(record.asset)) || [])
        .filter(t => !t.direction || t.direction === record.direction)
        .map(t => ({t,gap:distance(t,record)})).filter(x => x.gap !== null)
        .sort((a,b) => a.gap-b.gap).map(x => x.t);
      status = candidates.length ? 'pending' : 'missing';
    }
    counts[status]++;
    rows.push({record,pos,status,candidates});
  }
  return {rows,counts};
}
