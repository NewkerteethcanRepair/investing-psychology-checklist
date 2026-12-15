import {validateOrderHistory} from './orderHistory.mjs';

export const journalSchema = 'trading-journal-backup-v1';

export function journalBackup({trades, templates, orders, drafts}) {
  // Explicit allowlist: do not serialize the journal user, version, session or other accounts.
  return {schema: journalSchema, exportedAt: new Date().toISOString(), trades, templates, orders, drafts};
}

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(id);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const unique = (rows, key) => Array.isArray(rows) && rows.every(row => validId(row?.[key])) &&
  new Set(rows.map(row => row[key])).size === rows.length;

export function prepareJournalRestore(data, current) {
  const {trades, templates, orders, drafts} = data;
  if (data.schema !== journalSchema || !unique(trades, 'id') || !unique(templates, 'id') ||
      !Array.isArray(drafts) || new Set(drafts.map(d => d?.key)).size !== drafts.length ||
      drafts.some(d => typeof d?.key !== 'string' || !/^(entry|backfill|(edit|reentry|add|reduce|review|adjustment):[a-zA-Z0-9_.:-]{1,160})$/.test(d.key) ||
        !object(d.draft) || (d.draft.queued != null && !Array.isArray(d.draft.queued))) ||
      trades.some(t => typeof t.asset !== 'string' || typeof t.date !== 'string' || (t.psychology != null && !object(t.psychology)) ||
        !Array.isArray(t.actions) || !t.actions.every(object) ||
        (t.psychology?.orderExecution && !Array.isArray(t.psychology.orderExecution.orders)) ||
        (t.psychology?.exitAdjustments?.items && !Array.isArray(t.psychology.exitAdjustments.items)))) {
    throw new Error('备份格式不完整或编号重复，未写入。');
  }
  if (orders !== null) validateOrderHistory(orders);
  // Clear keeps raw orders and templates. Allow restoration into that state, never replace different history.
  if (orders && current.orders && JSON.stringify(orders) !== JSON.stringify(current.orders)) {
    throw new Error('已有不同的委托历史。请在空日志中恢复，以免覆盖已有成交。');
  }
  const existing = new Set(current.trades.map(t => t.id));
  const templateIds = new Set(current.templates.map(t => t.id));
  const draftKeys = new Set(current.drafts.map(d => d.key));
  const added = trades.filter(t => !existing.has(t.id));
  const rules = templates.filter(t => !templateIds.has(t.id));
  const local = drafts.filter(d => !draftKeys.has(d.key));
  const change = {};
  if (added.length) change.trades = added;
  if (rules.length) change.templates = [...current.templates, ...rules];
  if (orders && !current.orders) change.orders = orders;
  return {change, local, rules: rules.length, skipped: trades.length + templates.length + drafts.length - added.length - rules.length - local.length};
}
