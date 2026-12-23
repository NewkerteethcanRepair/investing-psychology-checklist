import {readExpectedDollars, readSignedStopPnl} from './reconciliationReturns.mjs';
import {positionRecordDetails, parentTradeId} from './positionReviews.mjs';

const number = value => Number.isFinite(value) && value > 0 ? value : null;
const nonNegative = value => Number.isFinite(value) && value >= 0 ? value : null;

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
      const hasBeforeOverride = check.beforeNotional !== undefined && check.beforeNotional !== null && check.beforeNotional !== '';
      const beforeVal = hasBeforeOverride ? nonNegative(+check.beforeNotional) : null;
      if (beforeVal !== null && beforeVal !== total) {
        const baseLeverage = (total && invested ? total / invested : null) || number(entry?.leverage) || addLeverage;
        total = beforeVal;
        invested = beforeVal === 0 ? 0 : number(beforeVal / baseLeverage);
      }
      const added = fraction ? (total > 0 ? number(total * fraction) : null) : check.marginInput && number(margin * addLeverage);
      total = total !== null && added ? number(total + added) : null;
      invested = invested !== null && added && addLeverage >= 1 ? number(invested + added / addLeverage) : null;
    } else if (fraction && fraction < 1) {
      total = total !== null ? nonNegative(total * (1 - fraction)) : null;
      invested = invested !== null ? nonNegative(invested * (1 - fraction)) : null;
    } else if (fraction && Math.abs(fraction - 1) <= 1e-9) {
      total = 0;
      invested = 0;
    } else if (margin) {
      if (invested !== null && invested > 0 && margin < invested - 1e-9) {
        const keep = (invested - margin) / invested;
        invested = number(invested - margin);
        total = total !== null ? number(total * keep) : number(invested * effectiveLeverage);
      } else if (invested !== null && invested > 0 && Math.abs(margin - invested) <= 1e-9) {
        invested = 0;
        total = 0;
      } else if (total !== null && total > 0 && margin < total - 1e-9) {
        const keep = (total - margin) / total;
        total = number(total - margin);
        invested = invested !== null ? number(invested * keep) : number(total / effectiveLeverage);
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
  return {notional: total, margin: invested};
}

export function currentNotional(parent, records) {
  return currentExposure(parent, records).notional;
}

export function previewAdd({size, leverage, before, plan, edits}) {
  const {margin, fraction} = parseSize(size);
  const rawBefore = String(before ?? '').trim();
  const base = rawBefore === '' ? null : nonNegative(Number(rawBefore));
  const added = fraction ? (base > 0 ? base * fraction : null) : number(margin * Number(leverage));
  const ratio = fraction || (base > 0 && added ? added / base : null);
  const total = base !== null && added ? number(base + added) : null;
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
