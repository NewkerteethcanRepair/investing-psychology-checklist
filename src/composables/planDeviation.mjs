import {compareExitToPlan} from './reconciliationReturns.mjs';

function movedOut(trade) {
  const price = value => {
    const text = String(value ?? '').trim();
    return /^\d+(?:\.\d+)?$/.test(text) && Number(text) > 0 ? Number(text) : null;
  };
  return (trade.psychology.exitAdjustments?.items || []).some(item => {
    const stop = item.changes?.stop;
    const from = price(stop?.from), to = price(stop?.to);
    if (!from || !to) return false;
    return trade.direction === '做多' ? to < from : trade.direction === '做空' && to > from;
  });
}

export function planDeviation(trades) {
  const groups = new Map();
  const rows = [];
  let excess = 0, widened = 0, over = 0, missing = 0, shortfall = 0;
  let losses = 0, wins = 0, widerExcess = 0;
  for (const trade of trades) {
    if (!trade.psychology?.decisionCheck) continue;
    const comparison = compareExitToPlan(trade);
    if (!comparison) continue;
    const review = trade.psychology.processReview;
    const key = review.execution || review.outcome;
    if (!groups.has(key)) groups.set(key,{key,count:0,net:0,over:0,excess:0,losses:0});
    const group = groups.get(key);
    if (!Number.isFinite(review.actualPnl)) { missing++; continue; }
    group.count++;
    group.net += review.actualPnl;
    const loss = comparison.kind === 'loss';
    const win = comparison.kind === 'win';
    const gap = loss ? comparison.gap : win ? -comparison.gap : null;
    const wider = movedOut(trade);
    if (wider) widened++;
    if (loss) {
      losses++;
      group.losses++;
    }
    if (win) wins++;
    if (loss && gap > 0) {
      if (wider) widerExcess += gap;
      over++;
      group.over++;
      excess += gap;
      group.excess += gap;
    }
    if (win && gap > 0) shortfall += gap;
    if (comparison.kind.startsWith('missing')) missing++;
    rows.push({trade,key,comparison,gap,wider,actual:review.actualPnl});
  }
  rows.sort((a,b) => (b.gap ?? -Infinity) - (a.gap ?? -Infinity) || String(b.trade.date).localeCompare(String(a.trade.date)));
  return {groups:[...groups.values()].filter(g => g.count),rows,excess,over,widened,missing,shortfall,losses,wins,widerExcess};
}
