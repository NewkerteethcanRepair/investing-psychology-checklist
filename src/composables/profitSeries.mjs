import {tradeResult} from './journalAnalysis.mjs';

// Input has already passed the summary's date, search and source selection.
export function profitSeries(records) {
  const groups = new Map();
  for (const trade of records) {
    if (trade.status !== 'closed') continue;
    const {known, pnl, currency} = tradeResult(trade);
    if (!known) continue;
    const {positionHistory, orderExecution} = trade.psychology || {};
    const raw = positionHistory?.updated || orderExecution?.lastAt || trade.updatedAt || trade.date;
    const time = Date.parse(String(raw).replace(' ', 'T'));
    if (!Number.isFinite(time)) continue;
    if (!groups.has(currency)) groups.set(currency, []);
    const start = positionHistory?.openedAt || orderExecution?.orders?.[0]?.['Order Time'];
    const opened = Date.parse(String(start).replace(' ', 'T'));
    groups.get(currency).push({
      time, pnl, asset:trade.asset, id:trade.id, direction:trade.direction,
      duration: opened <= time ? time - opened : null,
      fees: positionHistory?.fee ?? orderExecution?.fees,
      funding: positionHistory?.funding,
    });
  }
  for (const points of groups.values()) {
    points.sort((a,b) => a.time - b.time || String(a.id).localeCompare(String(b.id)));
    let total = 0, peak = 0;
    for (const point of points) {
      point.total = total += point.pnl;
      peak = Math.max(peak, total);
      point.drawdown = total - peak;
    }
  }
  return groups;
}
