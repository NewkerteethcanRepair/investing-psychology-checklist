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

export function linkedPositionIds(review) {
  if (!review || typeof review !== 'object') return [];
  if (Array.isArray(review.positionIds) && review.positionIds.length) {
    return [...new Set(review.positionIds.map(v => String(v || '').trim()).filter(Boolean))];
  }
  const single = String(review.positionId || '').trim();
  return single ? [single] : [];
}

export function sumPositionNets(items = []) {
  const total = items.reduce((sum, item) => sum + (Number.isFinite(Number(item?.net)) ? Number(item.net) : 0), 0);
  return Number(total.toFixed(8));
}

export function positionMatches(trade, trades) {
  const asset = symbol(trade.asset);
  if (!asset || !canMatchPosition(trade) || !['做多','做空'].includes(trade.direction)) return [];
  const taken = new Set(trades.filter(t => t.id !== trade.id).flatMap(t => linkedPositionIds(t.psychology?.processReview)));
  const wantedPosId = String(trade.psychology?.decisionCheck?.okxPosId || '').trim();
  const matches = [];
  for (const t of trades) {
    const position = t.psychology?.positionHistory;
    if (!supported(t) || t.direction !== trade.direction || symbol(t.asset) !== asset || taken.has(t.id)) continue;
    const opened = Date.parse(position.openedAt);
    const exactPosId = Boolean(wantedPosId && position.posId && String(position.posId) === wantedPosId);
    const gap = exactPosId ? 0 : distance(trade,t);
    if (gap === null) continue;
    const updated = Date.parse(position.updated || '');
    matches.push({
      id: t.id,
      asset: t.asset,
      direction: t.direction,
      opened,
      updated: Number.isFinite(updated) ? updated : null,
      gap,
      exactPosId,
      net: position.net,
      gross: position.gross ?? null,
      fee: position.fee ?? null,
      funding: position.funding ?? null,
      liquidation: position.liquidation ?? null,
      openAvgPx: position.openAvgPx ?? null,
      closeAvgPx: position.closeAvgPx ?? null,
      source: position.source || 'csv',
      currency: position.currency,
    });
  }
  return matches.sort((a,b) => Number(b.exactPosId) - Number(a.exactPosId) || a.gap - b.gap || a.opened - b.opened);
}

export function applyMatch(trade, trades, review, idOrIds) {
  const ids = Array.isArray(idOrIds)
    ? [...new Set(idOrIds.map(v => String(v || '').trim()).filter(Boolean))]
    : (String(idOrIds || '').trim() ? [String(idOrIds).trim()] : []);
  if (!ids.length) {
    delete review.positionId;
    delete review.positionIds;
    return '';
  }
  const candidate = { ...trade, psychology: { ...trade.psychology, processReview: review } };
  if (!canRecordExit(candidate)) return '该仓位已被占用、已更新或不再匹配，请重新选择或取消关联。';
  const byId = new Map(positionMatches(candidate,trades).map(item => [item.id, item]));
  const matched = ids.map(id => byId.get(id)).filter(Boolean);
  if (matched.length !== ids.length) return '该仓位已被占用、已更新或不再匹配，请重新选择或取消关联。';
  const expectedNet = matched.length === 1 ? matched[0].net : sumPositionNets(matched);
  if (!Number.isFinite(review.actualPnl) || Math.abs(expectedNet - review.actualPnl) > 1e-4) {
    return '该仓位已被占用、已更新或不再匹配，请重新选择或取消关联。';
  }
  review.positionId = ids[0];
  if (ids.length > 1) review.positionIds = ids;
  else delete review.positionIds;
  return '';
}

// Search all decisions, even when the OKX close-date filter hides the opening date.
export function auditPositions(records, decisions) {
  const links = new Map();
  const byAsset = new Map();
  const recordById = new Map(records.map(r => [r.id, r]));
  for (const trade of decisions) {
    const p = trade.psychology;
    const check = p?.decisionCheck;
    const ids = linkedPositionIds(p?.processReview);
    if (ids.length) {
      for (const id of ids) {
        if (!links.has(id)) links.set(id, []);
        links.get(id).push(trade);
      }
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
      const allLinkedIds = linkedPositionIds(t.psychology?.processReview);
      const linkedRecords = allLinkedIds.map(id => recordById.get(id)).filter(Boolean);
      const allValid = linked.length === 1 && supported(record) && canRecordExit(t) &&
        linkedRecords.length === allLinkedIds.length &&
        linkedRecords.every(r => supported(r) && symbol(t.asset) === symbol(r.asset) && r.direction === t.direction && distance(t, r) !== null);
      const expectedNet = linkedRecords.length === 1
        ? linkedRecords[0].psychology.positionHistory.net
        : sumPositionNets(linkedRecords.map(r => r.psychology.positionHistory));
      const pnlMatches = allValid && Number.isFinite(t.psychology.processReview.actualPnl) &&
        Math.abs(t.psychology.processReview.actualPnl - expectedNet) <= 1e-4;
      status = pnlMatches ? 'linked' : 'conflict';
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
