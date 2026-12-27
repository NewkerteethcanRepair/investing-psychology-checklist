import { readSignedStopPnl } from './reconciliationReturns.mjs';
import { changesPosition, positionChangeActions, positionRecordDetails } from './positionReviews.mjs';

export const adjustmentTargets = { stop: '止损', takeProfit: '止盈' };
export const adjustmentReasons = {
  planned: '按原定规则移动',
  signal: '出现新的行情信号',
  risk: '仓位或风险变化',
  giveback: '担心盈利回吐',
  avoidLoss: '不愿按原位止损',
  other: '其他',
};

export function targetsForAdjustment(item) {
  return item.targets || (item.target ? [item.target] : []);
}

export function formatAdjustmentTime(value) {
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

export function latestExecutedPositionEvent(trade, records = []) {
  let latest = null;
  for (const record of records) {
    const check = record?.psychology?.decisionCheck;
    if (!check || check.parentTradeId !== trade.id || !changesPosition(check.action)) continue;
    if (positionRecordDetails(record).state !== 'executed') continue;
    const raw = check.executedAt || record.createdAt;
    const ts = Date.parse(raw) || 0;
    if (!latest || ts >= latest.at) {
      latest = {
        at: ts,
        iso: raw || '',
        action: check.action,
        label: `${positionChangeActions[check.action] || '加减仓'}${formatAdjustmentTime(raw) ? `（${formatAdjustmentTime(raw)}）` : ''}`,
      };
    }
  }
  return latest;
}

export function exitAdjustmentSummary(record) {
  if (!record) return '未记录';
  if (record.status === 'none') return '未调整';
  const counts = { stop: 0, takeProfit: 0 };
  const latest = {};
  for (const item of record.items || []) {
    for (const target of new Set(targetsForAdjustment(item))) {
      if (!Object.hasOwn(counts, target)) continue;
      counts[target]++;
      latest[target] = item.changes?.[target]?.to;
    }
  }
  return Object.entries(counts).map(([target, count]) => {
    const level = latest[target];
    return `${adjustmentTargets[target]} ${count} 次${level ? `（最后改到 ${level}）` : ''}`;
  }).join(' · ');
}

export function exitAdjustmentHistory(record, esc) {
  const items = record?.items || [];
  if (!items.length) return '';
  const rows = items.map(item => {
    const changes = targetsForAdjustment(item).map(target => {
      const {from, to, amount} = item.changes?.[target] || {};
      const levels = from || to ? ` ${from || '—'} → ${to || '—'}` : '';
      let amountNote = '';
      if (amount) {
        if (target === 'stop') {
          const signed = readSignedStopPnl(amount);
          amountNote = signed > 0
            ? `（保底锁盈 ${amount}）`
            : signed === 0
              ? `（已保本 ${amount}）`
              : `（预计亏损 ${amount}）`;
        } else {
          amountNote = `（预计盈利 ${amount}）`;
        }
      }
      return `${adjustmentTargets[target] || ''}${levels}${amountNote}`;
    }).join('、');
    const timeLabel = formatAdjustmentTime(item.at);
    const timeTag = timeLabel
      ? ` · <time>${esc(timeLabel)}</time>`
      : ' · <small class="privacy">未记时间</small>';
    return `<li><strong>${esc(changes)}</strong> · ${esc(adjustmentReasons[item.reason])}${timeTag}${item.note ? `<div>${esc(item.note)}</div>` : ''}</li>`;
  }).join('');
  return `<details class="exit-adjustment-history"><summary>查看每次调整</summary><ol>${rows}</ol></details>`;
}

export function exitAdjustmentsMarkup(trade, esc, readOnly = false, records = []) {
  const record = trade.psychology.exitAdjustments;
  let overrideNotice = '';
  if (record?.status === 'changed' && record.items?.length && records.length) {
    const latestPos = latestExecutedPositionEvent(trade, records);
    if (latestPos) {
      const maxAdjustAt = Math.max(...record.items.map(item => Date.parse(item.at) || 0));
      if (maxAdjustAt <= latestPos.at) {
        overrideNotice = `<p class="privacy">提示：当前调整时间早于${esc(latestPos.label)}，整仓 SL / TP 以该加减仓记录为准；若实际是在加减仓之后调整，请点「编辑调整」更新时间。</p>`;
      }
    }
  }
  return `<section class="exit-adjustments">
    <div class="exit-adjustments-head"><div><strong>止盈止损调整</strong><span class="tag">${esc(exitAdjustmentSummary(record))}</span></div>
    ${readOnly ? '' : `<button type="button" data-action="edit-exit-adjustments" class="secondary">${record ? '编辑调整' : '记录调整'}</button>`}</div>
    ${exitAdjustmentHistory(record, esc)}
    ${overrideNotice}
  </section>`;
}
