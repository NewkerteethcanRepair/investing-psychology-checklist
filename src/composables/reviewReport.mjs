import { changesPosition } from './positionReviews.mjs';
import { planDeviation } from './planDeviation.mjs';
import { readMindset } from './mindset.mjs';
import { entryMoods } from './journalAnalysis.mjs';
import { reviewBiases, reviewBiasHints, readBiasTags } from './reviewBiases.mjs';
import { initialRiskAmount } from './reconciliationReturns.mjs';
import { signedFormat } from './decisionFields.mjs';

function formatUsd(value) {
  return signedFormat.format(Number(value.toFixed(2))) + ' USD';
}

function emptyBucket() {
  return { count: 0, wins: 0, losses: 0, flats: 0, net: 0 };
}

function addToBucket(bucket, pnl) {
  bucket.count++;
  bucket.net += pnl;
  if (pnl > 0) bucket.wins++;
  else if (pnl < 0) bucket.losses++;
  else bucket.flats++;
}

function buildHeadline({ planned, deviated, unplanned, deviation }) {
  const excessNote = deviation.excess > 0 ? `（其中超止损预算多亏 ${deviation.excess.toFixed(2)} USD）` : '';
  if (!planned.count && !deviated.count && !unplanned.count) {
    return '所选日期内还没有已结案并填写实际盈亏的交易。在「决策复盘」点击「平仓并复盘」归档后，这里会自动生成结论。';
  }
  if (planned.net > 0 && deviated.net < 0) {
    return `按计划执行的 ${planned.count} 笔其实赚了 ${formatUsd(planned.net)}，但 ${deviated.count} 笔偏离/情绪单亏掉 ${formatUsd(deviated.net)}${excessNote}——守住纪律就能明显改善收益。`;
  }
  if (deviated.net < 0 && planned.net <= 0) {
    return `按计划执行净盈亏 ${formatUsd(planned.net)}，而偏离/情绪单额外多亏了 ${formatUsd(deviated.net)}${excessNote}。先砍掉计划外亏损单是止血最快的一步。`;
  }
  if (deviated.count > 0 && deviated.net > 0) {
    return `本期有 ${deviated.count} 笔偏离计划但碰巧盈利 ${formatUsd(deviated.net)}，警惕“违规赚钱”强化坏习惯${excessNote}。`;
  }
  if (planned.count > 0 && !deviated.count) {
    return `本期 ${planned.count} 笔有计划交易全部按计划执行，合计 ${formatUsd(planned.net)}，执行纪律很稳。`;
  }
  if (unplanned.count > 0) {
    return `本期有 ${unplanned.count} 笔属于无计划临时开仓（合计 ${formatUsd(unplanned.net)}），建议开仓前至少先定好止损预算。`;
  }
  return `本期共归档 ${planned.count + deviated.count + unplanned.count} 笔有实际盈亏的交易。`;
}

export function buildReviewReport(decisions, { from = '', to = '' } = {}) {
  const filtered = (Array.isArray(decisions) ? decisions : []).filter(t => {
    const check = t.psychology?.decisionCheck;
    if (!check || changesPosition(check.action)) return false;
    return (!from || t.date >= from) && (!to || t.date <= to);
  });

  const planned = emptyBucket();
  const deviated = emptyBucket();
  const unplanned = emptyBucket();
  const habitMap = new Map();

  let settledCount = 0;
  let totalNet = 0;

  for (const trade of filtered) {
    const review = trade.psychology?.processReview || {};
    const check = trade.psychology?.decisionCheck || {};
    const isFinal = Boolean(review.archivedAt) || trade.status === 'closed';
    if (!isFinal || review.outcome === 'noTrade' || !Number.isFinite(review.actualPnl)) continue;

    const pnl = review.actualPnl;
    settledCount++;
    totalNet += pnl;

    if (review.outcome === 'followed') addToBucket(planned, pnl);
    else if (review.outcome === 'deviated') addToBucket(deviated, pnl);
    else if (review.outcome === 'executed') addToBucket(unplanned, pnl);

    const risk = initialRiskAmount(check);
    const tradeR = risk > 0 && Number.isFinite(pnl / risk) ? pnl / risk : null;

    const seenForTrade = new Set();
    const recordHabit = (key, label, source, hint = '') => {
      if (!label || seenForTrade.has(label)) return;
      seenForTrade.add(label);
      const id = source + ':' + key;
      if (!habitMap.has(id)) {
        habitMap.set(id, { id, label, source, hint, count: 0, wins: 0, losses: 0, flats: 0, net: 0, rSum: 0, rCount: 0 });
      }
      const item = habitMap.get(id);
      item.count++;
      item.net += pnl;
      if (pnl > 0) item.wins++;
      else if (pnl < 0) item.losses++;
      else item.flats++;
      if (tradeR !== null) {
        item.rSum += tradeR;
        item.rCount++;
      }
    };

    for (const key of readBiasTags(review.biasTags)) {
      recordHabit(key, reviewBiases[key], '复盘行为', reviewBiasHints[key] || '');
    }
    const mindset = readMindset(check.mindset);
    for (const tag of mindset.motives) {
      if (tag !== '符合预设策略') recordHabit(tag, tag, '开仓动机');
    }
    for (const tag of mindset.emotions) {
      if (tag !== '平静' && tag !== '自信') recordHabit(tag, tag, '开仓情绪');
    }
    if (!mindset.motives.length && !mindset.emotions.length && Object.hasOwn(entryMoods, check.entryMood) && check.entryMood !== 'normal') {
      recordHabit(check.entryMood, entryMoods[check.entryMood], '开仓状态');
    }
  }

  const deviation = planDeviation(filtered);
  const maxAbs = Math.max(Math.abs(planned.net), Math.abs(deviated.net), Math.abs(unplanned.net), 1);
  const barWidth = value => Math.min(100, Math.max(value === 0 ? 0 : 8, Math.round(Math.abs(value) / maxAbs * 100)));

  const costlyHabits = [...habitMap.values()]
    .filter(item => item.net < 0)
    .map(item => ({
      ...item,
      winRate: item.count ? Math.round(item.wins / item.count * 100) : 0,
      meanR: item.rCount ? item.rSum / item.rCount : null,
    }))
    .sort((a, b) => a.net - b.net || b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'));

  const worstLoss = costlyHabits.length ? Math.abs(costlyHabits[0].net) : 1;
  const topHabits = costlyHabits.slice(0, 3).map((item, index) => ({
    ...item,
    rank: index + 1,
    barPct: Math.min(100, Math.max(12, Math.round(Math.abs(item.net) / worstLoss * 100))),
  }));

  return {
    settledCount,
    totalNet,
    planned: { ...planned, barPct: barWidth(planned.net) },
    deviated: { ...deviated, barPct: barWidth(deviated.net) },
    unplanned: { ...unplanned, barPct: barWidth(unplanned.net) },
    deviation,
    headline: buildHeadline({ planned, deviated, unplanned, deviation }),
    topHabits,
    costlyCount: costlyHabits.length,
  };
}
