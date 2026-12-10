import { exitMethods as legacyExitMethods } from './reconciliationReturns.mjs';

export const exitMethods = {
  preset: '全部由预设止盈止损执行',
  manual: '全部手动平仓',
  mixed: '部分预设、部分手动',
};

export function legacyExitMethod(trade) {
  const {decisionCheck, processReview} = trade.psychology;
  const action = decisionCheck?.action;
  const code = processReview?.exitMethod ?? (['stopExit', 'profitExit', 'exit'].includes(action) ? action : '');
  return Object.hasOwn(legacyExitMethods, code) ? legacyExitMethods[code] : '';
}

export function updateExitReview(previous, {method, note}) {
  const record = {...previous};
  if (Object.hasOwn(exitMethods, method)) record.method = method;
  else delete record.method;
  if (note.trim()) record.note = note.trim();
  else delete record.note;
  return Object.keys(record).length ? record : undefined;
}

export function legacyExitText(record) {
  const reasons = {takeProfit: '止盈', stopLoss: '止损', active: '主动退出', unknown: '原因不明'};
  const discipline = {followed: '按退出计划', deviated: '偏离退出计划', unknown: '执行情况不确定'};
  const parts = (Array.isArray(record.parts) ? record.parts : []).map(({reason, percent}) =>
    [reasons[reason], Number.isFinite(percent) ? percent + '%' : '比例不明'].filter(Boolean).join(' '));
  const reason = record.reason === 'split' ? parts.join(' → ') : reasons[record.reason];
  return [reason, discipline[record.discipline]].filter(Boolean).join(' · ');
}
