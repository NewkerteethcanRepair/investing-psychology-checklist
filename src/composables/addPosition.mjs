import {readExpectedDollars, readSignedStopPnl} from './reconciliationReturns.mjs';
import {positionRecordDetails, parentTradeId} from './positionReviews.mjs';

const number = value => Number.isFinite(value) && value > 0 ? value : null;

function parseSize(size) {
  const match = String(size ?? '').normalize('NFKC').trim().match(/^(\d+(?:\.\d+)?|\.\d+)\s*(USDT|USD|%)?$/i);
  if (!match) return {};
  return match[2] === '%' ? {fraction: number(+match[1] / 100)} : {margin: number(+match[1])};
}

// Combine margin/notional changes across executed adds & reduces.
// Legacy free text (e.g. "0.5 BTC" or "10 张") returns empty from parseSize and clears exposure.
export function currentExposure(parent, records) {
  const entry = parent.psychology.decisionCheck;
  const entryLeverage = number(entry?.leverage) || 1;
  let invested = number(entry?.investment);
  let total = number(entry?.investment * entryLeverage);
  const events = records.filter(t => parentTradeId(t) === parent.id && positionRecordDetails(t).state === 'executed');
  const time = t => Date.parse(t.psychology.decisionCheck.executedAt || t.createdAt);
  for (const record of events.sort((a,b) => time(a) - time(b))) {
    const check = record.psychology.decisionCheck;
    const {margin, fraction} = parseSize(positionRecordDetails(record).size);
    const effectiveLeverage = (total && invested ? total / invested : null) || entryLeverage;
    if (check.action === 'add') {
      const addLeverage = number(check.leverage) || effectiveLeverage;
      if (check.beforeNotional > 0 && check.beforeNotional !== total) {
        const baseLeverage = (total && invested ? total / invested : null) || number(entry?.leverage) || addLeverage;
        total = number(+check.beforeNotional);
        invested = total ? number(total / baseLeverage) : null;
      }
      const added = fraction ? number(total * fraction) : check.marginInput && number(margin * addLeverage);
      total = total && added ? number(total + added) : null;
      invested = invested && added && addLeverage >= 1 ? number(invested + added / addLeverage) : null;
    } else if (fraction && fraction < 1) {
      total = number(total * (1 - fraction));
      invested = number(invested * (1 - fraction));
    } else if (margin) {
      if (invested && margin < invested) {
        const keep = (invested - margin) / invested;
        invested = number(invested - margin);
        total = total ? number(total * keep) : number(invested * effectiveLeverage);
      } else if (total && margin < total) {
        const keep = (total - margin) / total;
        total = number(total - margin);
        invested = invested ? number(invested * keep) : number(total / effectiveLeverage);
      } else {
        invested = total = null;
      }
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
