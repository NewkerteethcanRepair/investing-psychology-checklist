import { validateOrderHistory } from './orderHistory.mjs';

export const backupSchema = 'cloudbase-journal-v1';

export function prepareCloudBaseImport(data, current) {
  if (current.trades.length || current.templates.length || current.orders) {
    throw new Error('当前日志已有记录、模板或委托，未导入或覆盖任何数据。请切换到空日志后再恢复。');
  }
  const {trades, templates, orders} = data;
  if (data.schema !== backupSchema || !Array.isArray(trades) || !trades.length ||
      !Array.isArray(templates) || templates.some(t => !t?.id) ||
      trades.some(t => typeof t?.id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,160}$/.test(t.id) ||
        typeof t.asset !== 'string' || typeof t.date !== 'string' || !Array.isArray(t.actions) || !t.psychology) ||
      new Set(trades.map(t => t.id)).size !== trades.length) {
    throw new Error('旧站日志备份不完整或记录编号重复，未写入。');
  }
  return {trades, templates, ...(orders === null ? {} : {orders: validateOrderHistory(orders)})};
}
