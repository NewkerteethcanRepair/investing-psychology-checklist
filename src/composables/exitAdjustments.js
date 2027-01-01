import { classifyStopPnl } from './reconciliationReturns.mjs';
import { hasUnreviewedPositionChange } from './positionReviews.mjs';
import { okxLive } from './okxLive.mjs';
import { findLivePositionForTrade } from './okxSync.mjs';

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
          amountNote = `（${classifyStopPnl(amount).shortLabel} ${amount}）`;
        } else {
          amountNote = `（预计盈利 ${amount}）`;
        }
      }
      return `${adjustmentTargets[target] || ''}${levels}${amountNote}`;
    }).join('、');
    const timeLabel = formatAdjustmentTime(item.at);
    const timeTag = timeLabel ? ` · <time>${esc(timeLabel)}</time>` : '';
    return `<li><strong>${esc(changes)}</strong> · ${esc(adjustmentReasons[item.reason])}${timeTag}${item.note ? `<div>${esc(item.note)}</div>` : ''}</li>`;
  }).join('');
  return `<details class="exit-adjustment-history"><summary>查看每次调整</summary><ol>${rows}</ol></details>`;
}

function formatLivePrices(prices, primary) {
  const list = Array.isArray(prices) && prices.length ? prices : (primary != null ? [primary] : []);
  if (!list.length) return '暂未挂单';
  return list.map(n => {
    const num = Number(n);
    const digits = num >= 1000 ? 2 : num >= 1 ? 4 : 6;
    return num.toLocaleString('en-US', { maximumFractionDigits: digits });
  }).join(' / ');
}

export function exitAdjustmentsMarkup(trade, esc, readOnly = false, records = []) {
  const record = trade.psychology.exitAdjustments;
  const isOpen = !readOnly && trade.status !== 'closed' && !trade.psychology?.processReview?.archivedAt;
  const live = isOpen ? findLivePositionForTrade(trade, okxLive.livePositions) : null;
  if (live) {
    const slText = formatLivePrices(live.slPrices, live.slTriggerPx);
    const tpText = formatLivePrices(live.tpPrices, live.tpTriggerPx);
    const historyNote = exitAdjustmentHistory(record, esc);
    return `<section class="exit-adjustments">
      <div class="exit-adjustments-head">
        <div>
          <strong>OKX 实时止盈止损</strong>
          <span class="tag">以 OKX 为准 · 只读</span>
          <span class="tag">止损 SL：${esc(slText)}</span>
          <span class="tag">止盈 TP：${esc(tpText)}</span>
        </div>
      </div>
      ${historyNote}
    </section>`;
  }
  if (isOpen && okxLive.configured) {
    const historyNote = exitAdjustmentHistory(record, esc);
    return `<section class="exit-adjustments">
      <div class="exit-adjustments-head">
        <div>
          <strong>OKX 实时止盈止损</strong>
          <span class="tag">以 OKX 持仓挂单为准 · 无需手动调整</span>
        </div>
      </div>
      ${historyNote}
    </section>`;
  }
  const checkHint = !readOnly && hasUnreviewedPositionChange(trade, records)
    ? '<p class="privacy">提示：加减仓后尚未更新止盈止损，如整仓 SL / TP 有变化可点右侧更新。</p>'
    : '';
  return `<section class="exit-adjustments">
    <div class="exit-adjustments-head"><div><strong>止盈止损调整</strong><span class="tag">${esc(exitAdjustmentSummary(record))}</span></div>
    ${readOnly ? '' : `<button type="button" data-action="edit-exit-adjustments" class="secondary">${record ? '编辑调整' : '记录调整'}</button>`}</div>
    ${exitAdjustmentHistory(record, esc)}
    ${checkHint}
  </section>`;
}
