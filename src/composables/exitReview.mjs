import { exitMethods as legacyExitMethods } from './reconciliationReturns.mjs';

export const exitMethods = {
  takeProfit: '全部止盈 TP',
  stopLoss: '全部止损 SL',
  tpSl: '部分止盈 + 部分止损',
  tpManual: '部分止盈 + 手动平仓',
  slManual: '部分止损 + 手动平仓',
  manual: '全部手动平仓',
  liquidation: '强制平仓',
  other: '其他组合',
};

// These older values don't tell us which order actually filled.
export const previousExitMethods = {
  preset: '全部由预设止盈止损执行',
  mixed: '部分预设、部分手动',
};

export const exitMotives = {
  planned: '原计划触发',
  signal: '新的行情信号',
  invalidated: '原有逻辑失效',
  protect: '保护已有利润',
  giveback: '害怕利润回吐',
  avoidLoss: '害怕进一步亏损',
  impulse: '情绪冲动',
  other: '其他',
};

export const splitMethods = {
  tpSl: ['止盈', '止损'],
  tpManual: ['止盈', '手动平仓'],
  slManual: ['止损', '手动平仓'],
};

export function splitText(method, percent) {
  if (!Object.hasOwn(splitMethods, method) || !Number.isFinite(percent) || percent <= 0 || percent >= 100) return '';
  const [first, second] = splitMethods[method];
  const remaining = Math.round((100 - percent) * 100) / 100;
  return `${first} ${percent}% + ${second} ${remaining}%`;
}

export function exitMethodText({method, firstPercent}) {
  if (Object.hasOwn(previousExitMethods, method)) return previousExitMethods[method];
  if (!Object.hasOwn(exitMethods, method)) return '';
  return splitText(method, firstPercent) || exitMethods[method];
}

export function legacyExitMethod(trade) {
  const {decisionCheck, processReview} = trade.psychology;
  const action = decisionCheck?.action;
  const code = processReview?.exitMethod ?? (['stopExit', 'profitExit', 'exit'].includes(action) ? action : '');
  return Object.hasOwn(legacyExitMethods, code) ? legacyExitMethods[code] : '';
}

export function updateExitReview(previous, {method, firstPercent, motive, note}) {
  const record = {...previous};
  if (Object.hasOwn(exitMethods, method) || Object.hasOwn(previousExitMethods, method)) record.method = method;
  else delete record.method;
  if (splitText(method, firstPercent)) record.firstPercent = firstPercent;
  else delete record.firstPercent;
  if (Object.hasOwn(exitMotives, motive)) record.motive = motive;
  else delete record.motive;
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
