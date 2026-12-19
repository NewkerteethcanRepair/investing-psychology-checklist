import {readExpectedDollars, readSignedStopPnl} from './reconciliationReturns.mjs';
import {positionRecordDetails, parentTradeId} from './positionReviews.mjs';

const number = value => Number.isFinite(value) && value > 0 ? value : null;

function parseSize(size) {
  const match = String(size ?? '').normalize('NFKC').trim().match(/^(\d+(?:\.\d+)?|\.\d+)\s*(USDT|USD|%)?$/i);
  if (!match) return {};
  return match[2] === '%' ? {fraction: number(+match[1] / 100)} : {margin: number(+match[1])};
}

// Only combine amounts explicitly entered as margin. Legacy free text may be coins or contracts.
export function currentExposure(parent, records) {
  let invested = number(parent.psychology.decisionCheck?.investment);
  const entry = parent.psychology.decisionCheck;
  let total = number(entry?.investment * (entry?.leverage ?? 1));
  const events = records.filter(t => parentTradeId(t) === parent.id && positionRecordDetails(t).state === 'executed');
  const time = t => Date.parse(t.psychology.decisionCheck.executedAt || t.createdAt);
  for (const record of events.sort((a,b) => time(a) - time(b))) {
    const check = record.psychology.decisionCheck;
    const {margin, fraction} = parseSize(positionRecordDetails(record).size);
    if (check.action === 'add') {
      if (check.beforeNotional > 0 && check.beforeNotional !== total) {
        total = number(+check.beforeNotional);
        invested = null;
      }
      const added = fraction ? number(total * fraction) : check.marginInput && number(margin * check.leverage);
      total = total && added ? number(total + added) : null;
      invested = invested && added && check.leverage >= 1 ? number(invested + added / check.leverage) : null;
    } else if (fraction && fraction < 1) {
      total = number(total * (1 - fraction));
      invested = number(invested * (1 - fraction));
    } else {
      invested = total = null;
    }
  }
  return {notional: total, margin: invested};
}

export function currentNotional(parent, records) {
  return currentExposure(parent, records).notional;
}

export function previewAdd({size, leverage, before, plan, edits}) {
  const {margin, fraction} = parseSize(size);
  const base = number(Number(before));
  const added = fraction ? (base ? base * fraction : null) : number(margin * Number(leverage));
  const ratio = fraction || (base && added ? added / base : null);
  const total = base && added ? number(base + added) : null;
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
  return {added, total, ratio, values, patch, estimates};
}
