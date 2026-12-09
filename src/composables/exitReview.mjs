export const exitMethods = {
  preset: '全部由预设止盈止损执行',
  manual: '全部手动平仓',
  mixed: '部分预设、部分手动',
};

export function canRecordExit(trade) {
  const {decisionCheck, processReview} = trade.psychology || {};
  return Boolean(decisionCheck) && (!decisionCheck.action || ['entry', 'reentry'].includes(decisionCheck.action)) &&
    !['skipped', 'cancelled'].includes(trade.status) && processReview?.outcome !== 'noTrade';
}

export function updateExitReview(previous, {method, note}) {
  const record = {...previous};
  if (Object.hasOwn(exitMethods, method)) record.method = method;
  else delete record.method;
  if (note.trim()) record.note = note.trim();
  else delete record.note;
  return Object.keys(record).length ? record : undefined;
}

function legacyExitText(record) {
  const reasons = {takeProfit: '止盈', stopLoss: '止损', active: '主动退出', unknown: '原因不明'};
  const discipline = {followed: '按退出计划', deviated: '偏离退出计划', unknown: '执行情况不确定'};
  const parts = (Array.isArray(record.parts) ? record.parts : []).map(({reason, percent}) =>
    [reasons[reason], Number.isFinite(percent) ? percent + '%' : '比例不明'].filter(Boolean).join(' '));
  const reason = record.reason === 'split' ? parts.join(' → ') : reasons[record.reason];
  return [reason, discipline[record.discipline]].filter(Boolean).join(' · ');
}

export function exitReviewMarkup(trade, esc, readOnly = false) {
  if (!canRecordExit(trade)) return '';
  const record = trade.psychology.exitReview || {};
  const legacy = legacyExitText(record);
  return `<section class="exit-review">
    <div><strong>退出方式</strong><p>${esc(exitMethods[record.method] || '未记录')}</p>
    ${record.note ? `<p class="exit-review-note">${esc(record.note)}</p>` : ''}
    ${legacy ? `<details><summary>查看旧退出明细</summary><p>${esc(legacy)}</p></details>` : ''}</div>
    ${readOnly ? '' : `<button type="button" class="quiet" data-action="edit-exit-review">${record.method ? '编辑退出方式' : '补记退出方式'}</button>`}
  </section>`;
}
