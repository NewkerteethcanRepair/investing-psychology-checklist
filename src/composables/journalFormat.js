import { changesPosition } from './positionReviews.mjs';
import { opportunityResult } from './opportunityAnalysis.mjs';
import { tradeResult, disciplineOf } from './journalAnalysis.mjs';

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
};
export const id = () =>
  globalThis.crypto?.randomUUID?.() ||
  `trade-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
export const stamp = () => new Date().toISOString();
export function tradeLabel(trade) {
  const source = isExecutionRecord(trade) ? "OKX 导入" : "决策复盘";
  const time = trade.psychology?.stage === "after" && !isExecutionRecord(trade)
    ? (trade.psychology.decisionCheck?.executedAt ? formatTime(trade.psychology.decisionCheck.executedAt) : trade.date)
    : formatTime(trade.psychology?.recordedAt || trade.createdAt || trade.date);
  return [trade.asset, trade.direction, time, source].filter(Boolean).join(" · ");
}
export function esc(value = "") {
  return String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[c]),
  );
}
export function money(n) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(Number(n) || 0);
}
export function latestUnrealizedPnl(t) {
  return [...(t.actions || [])].filter((action) => action.type === "mark" && action.unrealizedPnl != null)
    .sort((a, b) => b.at.localeCompare(a.at))[0]?.unrealizedPnl ?? null;
}
export function statusLabel(s) {
  return (
    {
      planned: "计划中",
      open: "持仓中",
      closed: "已结束",
      cancelled: "已取消",
      skipped: "已跳过机会",
    }[s] || "计划中"
  );
}
export function actionLabel(a) {
  return (
    {
      entry: "执行进场",
      add: "加仓",
      reduce: "减仓",
      stop: "调整止损",
      take: "部分止盈",
      exit: "完全退出",
      stopped: "止损退出",
      reassess: "重新评估",
      cancel: "取消计划",
      note: "备注",
      mark: "浮动盈亏更新",
    }[a] || a
  );
}
export const percent = (value) => value == null ? "—" : `${(value * 100).toFixed(1)}%`;
export function amount(value, currency) {
  const decimals = /^(?:USD|USDT|USDC|CNY|EUR)$/i.test(currency) ? 2 : 8;
  return `${Number(value).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: decimals })} ${esc(currency)}`;
}
export function currencyTotals(currencies, field = "net", average = false) {
  const entries = Object.entries(currencies).sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? entries.map(([currency, values]) => `<span class="currency-total ${values[field] < 0 ? "negative" : values[field] > 0 ? "positive" : ""}">${amount(average ? values[field] / values.count : values[field], currency)}</span>`).join("") : "—";
}
export function confirmedEntry(t) {
  if (t.status !== "open" || t.psychology?.result || t.actions?.length !== 1) return null;
  const action = t.actions[0];
  return action.type === "entry" && action.note === "已确认实际进场；当时心理记录保留。" && action.pnl == null && !action.price && !action.size && action.unrealizedPnl == null ? action : null;
}
export function formatTime(s) {
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(s));
  } catch {
    return s || "";
  }
}
export function localDateTimeValue(value) {
  const date = new Date(value || stamp());
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 16);
}
export function isExecutionRecord(trade) {
  return trade?.psychology?.recordType === "execution" ||
    Boolean(trade?.psychology?.positionHistory || trade?.psychology?.orderExecution) ||
    String(trade?.migrationNote || "").includes("OKX Position History");
}
export function needsReview(t) {
  if (t.psychology?.decisionCheck) return !changesPosition(t.psychology.decisionCheck.action) && !t.psychology.processReview?.outcome;
  if (t.psychology?.positionHistory) return false;
  const opportunity = opportunityResult(t);
  if (t.psychology?.orderExecution) return false;
  if (opportunity && ["closed", "skipped"].includes(t.status) && opportunity.eligible && !opportunity.paired) return true;
  return t.status === "closed" && (!tradeResult(t).known || disciplineOf(t) === "unknown");
}
