import { confirmCancel, confirmSave } from './journalDialogs';
import { positionFields, positionCheckText, readPositionCheck, updatePositionFields, fillPositionCheck } from './positionCheck.mjs';

const entryChecks = [
  '事先定义的入场信号已触发，入场理由比“跌多了”更具体',
  '已明确止损价，并按本次仓位算出触发止损时预计亏多少钱',
  '我没有因为担心错过反弹而临时开仓',
  '本次入场没有在同一信号下重复抄底',
  '计入这笔后，所有持仓的合计风险仍在账户预算内',
];
const motives = {
  rules: ['预设信号', 'rules'], fomo: ['怕错过反弹', 'fomo'],
  retry: ['止损后想买回', 'impulse'], revenge: ['想追回亏损', 'revenge'], other: ['其他', 'other'],
};
const decisions = { open: '刚开仓', planned: '考虑开仓', skipped: '先观察 / 跳过' };

function savedReasons(record) {
  return record?.reasons ?? (record?.reason ? [record.reason] : []);
}
export function quickMotiveLabel(record) {
  return savedReasons(record).map(key => motives[key]?.[0]).filter(Boolean).join('、');
}

export function mountQuickRecord(host, { getTrades, id, today, stamp, save }) {
  const editStage = `<fieldset class="quick-choice stage-choice"><legend>当时的决定</legend><div class="quick-options">${Object.entries(decisions).map(([key, label]) => `<label><input type="radio" name="decision" value="${key}" required> ${label}</label>`).join('')}</div></fieldset>`;
  const fields = `
    <label class="field"><span>标的</span><input name="asset" required maxlength="80" placeholder="例如 BTC 或 SNDK"></label>
    <div data-recent class="quick-options"></div>
    <div data-plan class="holding-fields">
      <label class="field" data-signal><span>本次实际触发的入场信号</span><input name="signal" maxlength="240" placeholder="哪条规则在什么周期刚刚触发？"></label>
      <label class="field"><span>开仓时定的止损或失效条件</span><input name="invalidation" maxlength="240" placeholder="例如，1h 收盘跌破计划区间下沿"></label>
      <label class="field"><span>按原止损预计亏多少？（含单位）</span><input name="riskAtStop" maxlength="80" placeholder="例如 20 USDT；记不清可留空"></label>
    </div>
    ${positionFields}
    <fieldset class="quick-choice"><legend>动机（选填，可多选）</legend><div class="quick-options">${Object.entries(motives).map(([key, [label]]) => `<label><input type="checkbox" name="reason" value="${key}"> ${label}</label>`).join('')}</div></fieldset>
    <p data-pause class="holding-guidance" role="status"></p>
    <label class="check" data-recheck hidden><input type="checkbox" name="rechecked"><span>离开下单界面重看信号后，我仍愿意承担这笔计划内亏损。</span></label>
    <details data-checks><summary>开仓前五项检查 <span data-count></span></summary><p>先停一下，只勾选此刻能确认的项目。</p><div class="quick-entry-list">${entryChecks.map(text => `<label class="check"><input type="checkbox" name="check"><span>${text}</span></label>`).join('')}</div><p data-ready role="status"></p></details>
    <details data-terms><summary>入场价与仓位（选填）</summary>
      <label class="field"><span>入场价</span><input name="entry" maxlength="120"></label>
      <label class="field"><span>仓位（含单位）</span><input name="size" maxlength="120" placeholder="例如 800 USD 或 2 股"></label></details>`;
  host.innerHTML = `<div data-holdings class="active-holdings" hidden><strong>检查已有持仓</strong><div class="quick-options"></div></div><form data-new><input type="hidden" name="decision" value="open">${fields}<button type="submit" class="primary">保存记录</button></form>
    <p data-feedback role="status"></p><button type="button" class="primary" data-enter hidden></button> <button type="button" class="quiet" data-last hidden>修改刚才的记录</button>
    <dialog class="quick-dialog" aria-label="修改下单记录"><h2>修改下单记录</h2><form data-edit>${editStage}${fields}<div class="quick-options"><button class="primary" type="submit">保存修改</button><button type="button" class="secondary" data-cancel>取消</button></div><p data-feedback role="status"></p></form></dialog>
    <dialog class="quick-dialog" data-position-dialog aria-labelledby="holding-title"><h2 id="holding-title"></h2><p data-original class="original-plan"></p><form>${positionFields}<div class="quick-options"><button type="submit" class="primary"></button><button type="button" class="secondary" data-back>返回</button></div><p data-feedback role="status"></p></form></dialog>`;
  // The history tab hides the new-entry section. The dialog belongs to both views.
  const dialog = host.querySelector('dialog');
  const positionDialog = host.querySelector('[data-position-dialog]');
  document.body.append(dialog, positionDialog);
  const create = host.querySelector('form'), edit = dialog.querySelector('form');
  const feedback = host.querySelector('[data-feedback]'), lastButton = host.querySelector('[data-last]');
  const enterButton = host.querySelector('[data-enter]');
  const toast = document.createElement('div');
  toast.className = 'journal-save-toast';
  toast.setAttribute('role', 'status');
  document.body.append(toast);
  let toastTimer;
  function notifySaved(message) {
    clearTimeout(toastTimer);
    toast.textContent = '✓ ' + message;
    toastTimer = setTimeout(() => { toast.textContent = ''; }, 3200);
  }
  let lastId = null, editId = null;

  function refreshAssets() {
    const trades = getTrades();
    const last = trades.find(t => t.id === lastId);
    lastButton.hidden = !last;
    enterButton.hidden = last?.status !== 'planned';
    if (last) enterButton.textContent = last.asset + ' 已成交，登记进场';
    const holdings = trades.filter(t => t.status === 'open' && t.psychology?.recordType !== 'execution' && !t.psychology?.orderExecution);
    const shortcuts = host.querySelector('[data-holdings]');
    shortcuts.hidden = !holdings.length;
    shortcuts.querySelector('.quick-options').replaceChildren(...holdings.map(t => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = [t.asset, t.direction, t.entry || t.date].filter(Boolean).join(' · ');
      button.onclick = () => openPositionCheck(t);
      return button;
    }));
    const assets = [...new Set(trades.filter(t => t.psychology?.recordType !== 'execution').map(t => t.asset).filter(Boolean))].slice(0, 3);
    create.querySelector('[data-recent]').replaceChildren(...assets.map(symbol => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiet';
      button.textContent = symbol;
      button.onclick = () => { if (create.elements.asset.value !== symbol) clearChecks(create); create.elements.asset.value = symbol; };
      return button;
    }));
  }
  function clearChecks(form) {
    form.querySelectorAll('[name=check]').forEach(box => { box.checked = false; });
    for (const name of ['signal', 'invalidation', 'riskAtStop', 'entry', 'size', 'condition', 'holdingImpulse', 'observation']) form.elements[name].value = '';
    form.querySelectorAll('[name=reason]').forEach(box => { box.checked = false; });
    form.elements.rechecked.checked = false;
    update(form);
  }
  function update(form) {
    const decision = form.elements.decision.value;
    const planned = decision === 'planned';
    const open = decision === 'open';
    const boxes = [...form.querySelectorAll('[name=check]')];
    const group = form.querySelector('[data-checks]');
    group.hidden = !planned && !(form === edit && open && editLegacyChecks);
    form.querySelector('[data-plan]').hidden = decision === 'skipped';
    form.querySelector('[data-signal]').hidden = !planned;
    form.querySelector('[data-position-check]').hidden = !open;
    form.querySelector('[data-terms]').hidden = decision === 'skipped';
    updatePositionFields(form);
    const count = boxes.filter(b => b.checked).length;
    form.querySelector('[data-count]').textContent = count + '/5';
    form.querySelector('[data-ready]').textContent = planned && count === 5 ? '已核对五项。可以保存计划，也可以选“先观察 / 跳过”。' : '';
    const newPlan = planned && (form === create || getTrades().find(t => t.id === editId)?.psychology?.quickRecord?.decision !== 'planned');
    const heated = form.querySelector('[name=reason][value=fomo]:checked, [name=reason][value=retry]:checked, [name=reason][value=revenge]:checked');
    form.querySelector('[data-recheck]').hidden = !(planned && heated);
    form.elements.rechecked.required = !!(newPlan && heated);
    form.querySelector('[data-pause]').textContent = planned && heated ? '先离开下单界面，看一眼刚才写的信号。假如上一笔盈亏是零，你还会做这一笔吗？没有独立的新触发，可以直接选“先观察 / 跳过”。' : '';
    form.elements.signal.required = newPlan;
    form.elements.invalidation.required = newPlan;
    form.elements.condition.required = open && (form === create || getTrades().find(t => t.id === editId)?.psychology?.quickRecord?.decision !== 'open');
    if (form === create) {
      const button = form.querySelector('[type=submit]');
      button.textContent = planned ? '保存待进场计划' : open ? '确认已成交，记录开仓' : '记录这次不进场';
    }
    boxes.forEach(b => { b.required = newPlan; });
  }
  let editLegacyChecks = false;
  function openEdit(t) {
    if (!t?.psychology?.quickRecord) return;
    editId = t.id;
    edit.reset();
    const q = t.psychology.quickRecord;
    edit.elements.asset.value = t.asset;
    edit.elements.entry.value = t.entry || '';
    edit.elements.size.value = t.size || '';
    edit.elements.signal.value = t.thesis || '';
    edit.elements.invalidation.value = t.invalidation || '';
    edit.elements.riskAtStop.value = q.riskAtStop || '';
    fillPositionCheck(edit, t.psychology.openingCheck);
    edit.elements.rechecked.checked = !!q.rechecked;
    editLegacyChecks = q.decision === 'open' && !!q.checks;
    edit.querySelector('[data-terms]').open = !!(t.entry || t.size);
    edit.elements.decision.value = q.decision;
    const selected = savedReasons(q);
    edit.querySelectorAll('[name=reason]').forEach(box => { box.checked = selected.includes(box.value); });
    edit.querySelectorAll('[name=check]').forEach((b, i) => { b.checked = !!q.checks?.[i]; });
    edit.querySelector('[data-checks]').open = false;
    edit.querySelector('[data-feedback]').textContent = '';
    update(edit);
    dialog.showModal();
  }
  for (const form of [create, edit]) {
    form.addEventListener('input', e => {
      if (['signal', 'invalidation', 'riskAtStop', 'decision', 'reason', 'entry', 'size'].includes(e.target.name)) form.elements.rechecked.checked = false;
    });
    form.addEventListener('invalid', event => {
      if (event.target.name === 'check') form.querySelector('[data-checks]').open = true;
    }, true);
    form.addEventListener('change', e => {
      update(form);
      if (e.target.name === 'decision') form.querySelector('[data-checks]').open = form.elements.decision.value === 'planned';
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (form.dataset.saving) return;
      const editing = form === edit;
      const old = editing ? getTrades().find(t => t.id === editId) : null;
      const statusText = editing ? edit.querySelector('[data-feedback]') : feedback;
      if (editing && !old) { statusText.textContent = '这条记录已不存在。'; return; }
      const asset = form.elements.asset.value.trim();
      if (!asset) { form.elements.asset.focus(); statusText.textContent = '请填写标的。'; return; }
      const decision = form.elements.decision.value;
      const reasons = [...form.querySelectorAll('[name=reason]:checked')].map(box => box.value);
      const boxes = [...form.querySelectorAll('[name=check]')].map(b => b.checked);
      const oldQuick = old?.psychology.quickRecord;
      const checks = decision === 'planned' || (editing && decision === oldQuick.decision && oldQuick.checks) ? boxes : null;
      const signal = form.elements.signal.value.trim(), invalidation = form.elements.invalidation.value.trim();
      if (form.elements.signal.required && (!signal || !invalidation)) {
        statusText.textContent = '请写下实际信号与失效条件。想等一等，可以直接保存观察。';
        form.elements[signal ? 'invalidation' : 'signal'].focus();
        return;
      }
      const note = [decisions[decision], quickMotiveLabel({reasons}), checks && '开仓前检查 ' + checks.filter(Boolean).length + '/5'].filter(Boolean).join(' · ');
      const at = stamp();
      const trade = old ? structuredClone(old) : {id: id(), createdAt: at, date: today(), maxRisk: null, actions: []};
      const recordedAt = old?.psychology.recordedAt || trade.createdAt;
      const actions = trade.actions || [];
      // Only the untouched, generated entry belongs to this initial decision.
      const initial = oldQuick?.decision === 'open' && actions.find(a => a.type === 'entry' && a.pnl == null && !a.size && !a.price && a.unrealizedPnl == null && Date.parse(a.at) === Date.parse(recordedAt) && a.note === old.psychology.stateNote);
      const following = actions.filter(a => a !== initial);
      const followStatus = old && (old.status !== oldQuick.decision || following.length > 0 || !!old.psychology.result);
      const status = followStatus && !(decision === 'open' && ['planned', 'skipped'].includes(old.status)) ? old.status : decision;
      const delta = {};
      if (initial && decision !== 'open') { trade.actions = following; delta.removed = initial.id; }
      else if (initial && initial.note !== note) { initial.note = note; delta.changed = initial; }
      else if (decision === 'open' && oldQuick?.decision !== 'open' && !following.some(a => a.type === 'entry')) {
        delta.added = {id: id(), at: recordedAt, type: 'entry', note, pnl: null};
        trade.actions = [delta.added, ...following];
      }
      Object.assign(trade, {asset, status, updatedAt: at});
      if (decision !== 'skipped') {
        trade.entry = form.elements.entry.value.trim();
        trade.size = form.elements.size.value.trim();
      }
      if (decision === 'planned') trade.thesis = signal;
      if (decision !== 'skipped') trade.invalidation = invalidation;
      trade.psychology = {...trade.psychology, recordedAt, stage: decision === 'open' ? 'after' : 'before',
        decisionBasis: reasons.length > 1 ? 'mixed' : motives[reasons[0]]?.[1] || 'unknown', opportunitySkipped: status === 'skipped', stateNote: note,
        quickRecord: {reasons, decision, checks, rechecked: decision === 'planned' && !form.querySelector('[data-recheck]').hidden && form.elements.rechecked.checked, riskAtStop: decision === 'skipped' ? '' : form.elements.riskAtStop.value.trim()}};
      if (decision === 'open') {
        const check = readPositionCheck(form);
        trade.psychology.openingCheck = check ? {...check, at: old?.psychology.openingCheck?.at || at} : null;
      } else if (status !== 'open' && oldQuick?.decision === 'open' && initial && !following.length) {
        delete trade.psychology.openingCheck;
      }
      form.dataset.saving = 'true';
      try {
        if (!(await confirmSave(form))) return;
        if (!(await save(trade, old, delta))) { statusText.textContent = '保存失败，请重试。'; return; }
      } finally {
        delete form.dataset.saving;
      }
      if (editing) dialog.close();
      else { create.reset(); create.elements.asset.value = asset; create.querySelector('[data-terms]').open = false; create.querySelector('[data-checks]').open = true; update(create); }
      lastId = trade.id;
      refreshAssets();
      feedback.textContent = asset + ' · ' + note + (editing ? '，已修改。' : '，已保存。');
      notifySaved((editing ? '修改已保存' : '保存成功') + ' · ' + asset);
    });
  }
  create.elements.asset.addEventListener('input', () => clearChecks(create));
  lastButton.onclick = () => openEdit(getTrades().find(t => t.id === lastId));
  function confirmDialogClose(target) {
    return async event => {
      event?.preventDefault();
      if (!target.querySelector('form').dataset.saving && await confirmCancel(target)) target.close();
    };
  }
  dialog.querySelector('[data-cancel]').onclick = confirmDialogClose(dialog);
  dialog.addEventListener('cancel', confirmDialogClose(dialog));
  const holdingForm = positionDialog.querySelector('form');
  let positionTarget = null;
  function openPositionCheck(t, entryAction = null) {
    if (!t || !['planned', 'skipped', 'open'].includes(t.status)) return;
    positionTarget = {id: t.id, status: t.status, updatedAt: t.updatedAt, entryAction};
    const holding = t.status === 'open';
    holdingForm.reset();
    holdingForm.elements.condition.required = true;
    updatePositionFields(holdingForm);
    positionDialog.querySelector('h2').textContent = t.asset + (holding ? ' · 持仓检查' : ' · 核对成交');
    positionDialog.querySelector('[data-original]').textContent = [
      t.thesis && '原入场依据：' + t.thesis,
      t.invalidation && '原失效条件：' + t.invalidation,
      t.exitPlan && '原退出计划：' + t.exitPlan,
      t.psychology?.quickRecord?.riskAtStop && '原止损预计亏损：' + t.psychology.quickRecord.riskAtStop,
      t.psychology?.plan?.theoreticalLoss > 0 && '原计划预计亏损：' + t.psychology.plan.theoreticalLoss + ' ' + (t.psychology.plan.settlementCurrency || ''),
    ].filter(Boolean).join(' ｜ ') || '这条记录没有写下原计划，可以选择“当时没定，或现在记不清”。';
    holdingForm.querySelector('[type=submit]').textContent = holding ? '保存这次持仓检查' : '确认已成交，记录开仓';
    holdingForm.querySelector('[data-feedback]').textContent = '';
    positionDialog.showModal();
  }
  holdingForm.addEventListener('change', () => updatePositionFields(holdingForm));
  positionDialog.querySelector('[data-back]').onclick = confirmDialogClose(positionDialog);
  positionDialog.addEventListener('cancel', confirmDialogClose(positionDialog));
  holdingForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (holdingForm.dataset.saving) return;
    const t = getTrades().find(trade => trade.id === positionTarget?.id);
    const status = holdingForm.querySelector('[data-feedback]');
    if (!t || t.status !== positionTarget.status || t.updatedAt !== positionTarget.updatedAt) {
      status.textContent = '这条记录已经变化。请返回后重新核对。';
      return;
    }
    const holding = t.status === 'open';
    const check = readPositionCheck(holdingForm);
    const at = stamp();
    const action = positionTarget.entryAction || {id: id(), at, type: holding ? 'reassess' : 'entry',
      note: holding ? '持仓检查 · ' + positionCheckText(check) : '已确认实际进场；当时心理记录保留。', pnl: null};
    const next = structuredClone(t);
    next.actions = [...(next.actions || []), action];
    if (!holding) {
      if (next.psychology?.result) next.psychology.result.stale = true;
      next.psychology = {...next.psychology, entryPreviousStatus: t.status, opportunitySkipped: false, openingCheck: {...check, at}};
      next.status = 'open';
    }
    next.updatedAt = at;
    holdingForm.dataset.saving = 'true';
    try {
      if (!(await confirmSave(holdingForm))) return;
      if (!(await save(next, t, {added: action}))) {
        status.textContent = '保存失败，可以重试。';
        return;
      }
    } finally {
      delete holdingForm.dataset.saving;
    }
    positionDialog.close();
    const message = t.asset + (holding ? ' · 持仓检查已记录' : ' · 已登记进场');
    feedback.textContent = message;
    notifySaved(message);
  });
  enterButton.onclick = () => openPositionCheck(getTrades().find(t => t.id === lastId));
  create.querySelector('[data-checks]').open = true;
  update(create);
  refreshAssets();
  return {refreshAssets, openEdit, openPositionCheck, notifySaved};
}
