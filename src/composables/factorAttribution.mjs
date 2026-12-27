import {
  createOutcomeBucket,
  finalizeOutcomeBucket,
  recordOutcome,
  settledCloseArchives,
} from './reconciliationReturns.mjs';
import { signedFormat } from './decisionFields.mjs';

const TIMING_ORDER = [
  ['ready', '4H/1H 位置舒适', 'success'],
  ['wait', '偏热 / 等回踩企稳', 'warning'],
  ['caution', '谨慎控仓 / 大盘逆风', 'warning'],
  ['avoid', '过热别追 / 止损偏紧', 'danger'],
  ['none', '未记录 4H/1H', 'info'],
];

const ALIGNMENT_ORDER = [
  ['aligned', '顺因子开仓（多≥65 / 空≤35）', 'success'],
  ['neutral', '中性区间（35 ~ 65）', 'info'],
  ['counter', '逆因子硬做（多<35 / 空>65）', 'danger'],
  ['unknown', '未记录综合分', 'info'],
];

const WEATHER_ORDER = [
  ['trend', '趋势顺风', 'success'],
  ['balanced', '常规震荡', 'info'],
  ['defensive', '弱势 / 高波防御', 'warning'],
  ['unknown', '未记录天气', 'info'],
];

function formatUsd(value) {
  return signedFormat.format(Number(value.toFixed(2))) + ' USD';
}

function makeBuckets(order) {
  const map = new Map();
  for (const [key, label, tagType] of order) {
    map.set(key, createOutcomeBucket({ key, label, tagType }));
  }
  return map;
}

function addSample(map, key, pnl, tradeR) {
  const bucket = map.get(key) || map.get('none') || map.get('unknown');
  if (bucket) recordOutcome(bucket, pnl, tradeR);
}

function finalizeBuckets(map) {
  const rows = [];
  for (const item of map.values()) {
    if (!item.count) continue;
    rows.push(finalizeOutcomeBucket(item));
  }
  return rows;
}

function classifyAlignment(direction, compositeScore) {
  if (!Number.isFinite(compositeScore)) return 'unknown';
  if (direction === '做空') {
    if (compositeScore <= 35) return 'aligned';
    if (compositeScore > 65) return 'counter';
    return 'neutral';
  }
  if (direction === '做多') {
    if (compositeScore >= 65) return 'aligned';
    if (compositeScore < 35) return 'counter';
    return 'neutral';
  }
  return 'unknown';
}

function buildHeadline(withSnapshotCount, byTiming, byAlignment, byWeather) {
  if (!withSnapshotCount) {
    return '所选日期内暂无带开仓因子快照的已结案交易。后续开仓并平仓归档后，这里会自动统计 4H/1H 择时、顺逆因子与大盘天气的真实盈亏。';
  }
  const findRow = (list, key) => list.find(r => r.key === key) || null;
  const avoid = findRow(byTiming, 'avoid');
  const ready = findRow(byTiming, 'ready');
  if (avoid && avoid.net < 0) {
    const readyNote = ready ? `；而「位置舒适」时开仓 ${ready.count} 笔合计 ${formatUsd(ready.net)}（胜率 ${ready.winRate}%）` : '';
    return `4H/1H 提示「过热别追/高危」仍硬开 ${avoid.count} 笔，累计亏 ${formatUsd(avoid.net)}（胜率 ${avoid.winRate}%）${readyNote}。`;
  }
  const counter = findRow(byAlignment, 'counter');
  const aligned = findRow(byAlignment, 'aligned');
  if (counter && counter.net < 0 && aligned && aligned.net > 0) {
    return `顺因子开仓 ${aligned.count} 笔赚了 ${formatUsd(aligned.net)}（胜率 ${aligned.winRate}%），但逆因子硬做 ${counter.count} 笔亏掉 ${formatUsd(counter.net)}。`;
  }
  if (counter && counter.net < 0) {
    return `逆因子硬做 ${counter.count} 笔累计亏 ${formatUsd(counter.net)}（胜率 ${counter.winRate}%），建议尽量避免逆着综合分硬开。`;
  }
  if (aligned && aligned.net > 0) {
    return `顺因子开仓 ${aligned.count} 笔合计 ${formatUsd(aligned.net)}（胜率 ${aligned.winRate}%），与因子信号同向执行目前保持正期望。`;
  }
  const weatherKnown = byWeather.filter(r => r.key !== 'unknown');
  if (weatherKnown.length >= 2) {
    const sorted = [...weatherKnown].sort((a, b) => b.net - a.net);
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    if (best.net > 0 && worst.net < 0) {
      return `在「${best.label}」下赚了 ${formatUsd(best.net)}，而在「${worst.label}」下亏了 ${formatUsd(worst.net)}，弱势天气建议主动降仓。`;
    }
  }
  return `本期共 ${withSnapshotCount} 笔已结案交易包含开仓因子快照，可切换下方维度查看胜率、净盈亏与平均 R。`;
}

export function buildFactorAttribution(decisions, { from = '', to = '' } = {}) {
  const { settled } = settledCloseArchives(decisions, { from, to });

  const timingMap = makeBuckets(TIMING_ORDER);
  const alignmentMap = makeBuckets(ALIGNMENT_ORDER);
  const weatherMap = makeBuckets(WEATHER_ORDER);

  let settledCount = 0;
  let withSnapshotCount = 0;

  for (const { trade, check, pnl, tradeR } of settled) {
    settledCount++;
    const snap = check.factorSnapshot;
    if (!snap || typeof snap !== 'object') continue;

    withSnapshotCount++;
    const timingVerdict = snap.timing?.verdict;
    const timingKey = ['ready', 'wait', 'caution', 'avoid'].includes(timingVerdict) ? timingVerdict : 'none';
    addSample(timingMap, timingKey, pnl, tradeR);

    const alignKey = classifyAlignment(trade.direction, snap.compositeScore);
    addSample(alignmentMap, alignKey, pnl, tradeR);

    const weatherKey = ['trend', 'balanced', 'defensive'].includes(snap.weatherState) ? snap.weatherState : 'unknown';
    addSample(weatherMap, weatherKey, pnl, tradeR);
  }

  const byTiming = finalizeBuckets(timingMap);
  const byAlignment = finalizeBuckets(alignmentMap);
  const byWeather = finalizeBuckets(weatherMap);

  return {
    settledCount,
    withSnapshotCount,
    byTiming,
    byAlignment,
    byWeather,
    headline: buildHeadline(withSnapshotCount, byTiming, byAlignment, byWeather),
  };
}
