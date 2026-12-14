import { h, reactive, render } from 'vue';
import AddPositionPlan from '../components/AddPositionPlan.vue';
import { currentNotional, previewAdd } from './addPosition.mjs';
import { executionChoices } from './journalDrafts.mjs';
import {
  canRecordExit, compareExitToPlan, exitMethods, hasExecuted, initialRiskAmount, lossBudget, readExpectedDollars,
  readExpectedPnl, rememberInitialAmounts, summarizeActualReturns, summarizeExitComparisons, tradeDirections,
} from './reconciliationReturns.mjs';
import { biasFieldsMarkup, biasTagsMarkup } from './reviewBiases';
import { exitAdjustmentsMarkup } from './exitAdjustments';
import { exitMethodText, exitMotives, legacyExitMethod, legacyExitText } from './exitReview.mjs';
import { currentExitPlan, changesPosition, listParentTrades, positionChangeActions, positionRecordDetails } from './positionReviews.mjs';

const moods = {
  unsure: '拿不准', excited: '很兴奋，想马上开', fomo: '怕错过反弹',
  revenge: '止损后想赚回来', loss: '信号到了，但怕亏',
};
const entryMoods = {normal: '正常信号', fomo: '怕错过', bottom: '想抄底', revenge: '想回本', unsure: '拿不准', impulse: '临时起意'};
function localMinute(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const displayTime = value => new Date(value).toLocaleString('zh-CN', {hour12: false});
const signals = { yes: '已触发', no: '还没触发', unsure: '说不清' };
const risks = { yes: '算过，能接受', over: '超出预算', unsure: '还没算清' };
export const outcomes = { followed: '按计划执行', deviated: '执行有偏离', executed: '已执行 · 无计划可对照', noTrade: '没有执行' };
const actions = { entry: '开仓', reentry: '重新开仓', ...positionChangeActions };
const exitActions = { stop: '改止损', takeProfit: '改止盈' };
export const newBackfillActions = {entry: actions.entry, reentry: actions.reentry, ...exitActions, other: '其他'};
export const legacyExitActions = {stopExit: exitMethods.stopExit, profitExit: exitMethods.profitExit, exit: exitMethods.exit};
export const pnlDirections = { win: '盈利', loss: '亏损', flat: '基本持平' };
const signedFormat = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 8, signDisplay: 'exceptZero'});
export const exitPlanFields = {
  stop: ['止损位 SL', '价格或触发条件', true],
  riskAtStop: ['SL 预计亏损', '例如 20 USDT', true],
  takeProfit: ['止盈位 TP', '价格或触发条件', true],
  profitAtTake: ['TP 预计盈利', '例如 40 USDT', true],
};
const entryFields = {
  support1: ['支持理由一', '哪条预设信号已经出现？'],
  support2: ['支持理由二', '还有什么独立证据支持入场？'],
  against1: ['反对理由一', '最有分量的反向证据是什么？'],
  invalidation: ['反对理由二 · 失效条件', '出现什么可观察的情况，入场逻辑就失效？'],
  ...exitPlanFields,
};
const adjustmentFields = {
  original: ['原计划是什么？', '写下原仓位、止损或止盈计划'],
  proposed: ['现在想改成什么？', '写下调整后的仓位、价格或条件'],
  evidence: ['什么新证据值得我改？', '还没有新证据时，可以直接写下来'],
  totalRisk: ['调整后，整笔仓位触发止损预计亏多少？', '例如 30 USDT'],
};

function planFields(action) {
  if (action === 'entry' || action === 'reentry') return entryFields;
  if (action === 'stop') return adjustmentFields;
  if (action === 'takeProfit') {
    const {original, proposed, evidence} = adjustmentFields;
    return {original, proposed, evidence};
  }
  return {};
}

export function estimateFieldClass(name) {
  if (name === 'riskAtStop' || name === 'totalRisk') return 'expected-pnl-field pnl-loss';
  return name === 'profitAtTake' ? 'expected-pnl-field pnl-gain' : '';
}

function planFieldMarkup(fields) {
  return Object.entries(fields).map(([name, [label, placeholder, optional]]) =>
    `<label class="field ${estimateFieldClass(name)}"><span>${label}${optional ? '（选填）' : ''}</span><input name="${name}" maxlength="300" placeholder="${placeholder}"></label>`).join('');
}

function positionExitFields(values = {}, esc = String) {
  return `<p class="privacy">变动后整笔仓位的 SL / TP，留空沿用上次值。金额需手动重算，只记计划时不会更新持仓。</p>
    <div class="holding-fields exit-plan-inputs">${Object.entries(exitPlanFields).map(([key, [label, placeholder]]) =>
      `<label class="field ${estimateFieldClass(key)}"><span>${label}（选填）</span><input name="position_${key}" maxlength="300" placeholder="${placeholder}" value="${esc(values[key] ?? '')}"></label>`).join('')}</div>`;
}

export function readPositionExit(form) {
  return Object.fromEntries(Object.keys(exitPlanFields).map(key =>
    [key, form.elements['position_' + key].value.trim()]).filter(([, value]) => value));
}

function exitSummary(values, esc) {
  return Object.entries(exitPlanFields).filter(([key]) => values?.[key])
    .map(([key, [label]]) => label + ' ' + esc(values[key])).join(' · ');
}

const usdtFormat = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 8});
function investmentText({investment, leverage = 1}, count = 1) {
  if (!Number.isFinite(investment) || investment <= 0 || !Number.isFinite(leverage) || leverage < 1) return '';
  const notional = investment * leverage;
  if (!Number.isFinite(notional * count)) return '';
  const total = count > 1 ? ` · ${count} 笔合计投入 ${usdtFormat.format(investment * count)} USDT，名义仓位 ${usdtFormat.format(notional * count)} USDT` : '';
  return `${count > 1 ? '每笔' : ''}计划投入 ${usdtFormat.format(investment)} USDT · 名义仓位约 ${usdtFormat.format(notional)} USDT${total}`;
}

export function mountDecisionCheck(host, {getTrades, tradeLabel, esc, id, today, stamp, save, saveBatch, drafts, dialog, reopen}) {
  host.innerHTML = `<form data-decision-check>
    <div class="draft-bar"><small data-draft-status role="status"></small><button type="button" class="quiet" data-discard hidden>放弃草稿</button></div>
    <div class="entry-pending" hidden></div>
    <fieldset class="quick-choice stage-choice"><legend>要记录什么？</legend><div class="quick-options">
      ${Object.entries(actions).map(([key, label]) => `<label><input type="radio" name="action" value="${key}" required> ${label}</label>`).join('')}
    </div></fieldset>
    <div data-symbol-area>
    <label class="field"><span data-symbol-label>标的</span><input name="asset" required maxlength="80" placeholder="例如 BTC 或 SNDK"></label>
    <small data-batch-note hidden></small>
    </div>
    <div class="entry-timing">
      <label class="field" data-timing><span>记录时机</span><select name="timing"><option value="after">已开仓 / 补录</option><option value="before">开仓前自检</option></select></label>
      <label class="field" data-time><span>实际发生时间（留空按现在）</span><input type="datetime-local" name="occurred"></label>
      <button type="button" class="secondary" data-yesterday>昨天</button>
      <button type="button" class="quiet" data-now>现在</button>
      <label class="check" data-closed><input type="checkbox" name="alreadyClosed"> 已平仓</label>
    </div>
    <div data-entry-instrument class="holding-fields" hidden>
      <label class="field"><span>方向（选填）</span><select name="direction"><option value="">选择方向</option>${Object.values(tradeDirections).map(direction => `<option>${direction}</option>`).join('')}</select></label>
      <label class="field"><span>每笔投入金额（选填，USDT）</span><input name="investment" type="number" inputmode="decimal" min="0.00000001" step="any" placeholder="现货填本金，合约填保证金"></label>
      <label class="field"><span>杠杆倍数（选填）</span><input name="leverage" type="number" min="1" step="any" placeholder="留空按 1 倍估算"></label>
      <output class="investment-preview" hidden></output>
    </div>
    <div class="holding-fields exit-plan-inputs" data-entry-exits hidden>${planFieldMarkup(exitPlanFields)}</div>
    <div data-position-parent hidden>
      <label class="field"><span>对应的原交易</span><select name="parentTradeId"></select></label>
      <label class="field"><span data-position-size-label>实际数量 / 比例</span><input name="changeSize" maxlength="80" placeholder="例如 150 USDT 或 25%"></label>
      <label class="field"><span>原因（选填）</span><textarea name="positionReason" rows="1" maxlength="500"></textarea></label>
      <label class="check" data-position-plan><input type="checkbox" name="planOnly"> 只记计划，尚未执行</label>
      <div data-add-plan></div>
      <div data-reduce-plan>${positionExitFields()}</div>
    </div>
    <div data-decision-context>
    <div class="quick-options mood-options">
      ${Object.entries(entryMoods).map(([key, label]) => `<label><input type="radio" name="entryMood" value="${key}"> ${label}</label>`).join('')}
      <button type="button" class="quiet" data-clear-mood hidden>清除</button>
    </div>
    <details class="entry-notes"><summary>当时的想法与判断（选填）</summary>
    <label class="field"><span>我为什么突然想行动？（选填）</span><textarea name="thought" rows="2" maxlength="500" placeholder="写下心里的原话。例如，刚止损，看到价格拉起来，怕再错过反弹。"></textarea></label>
    <label class="field"><span>当时对行情的判断和依据</span><textarea name="judgment" rows="2" maxlength="500" placeholder="写下判断和新出现的证据。还没看到新信号，也可以直接写下来。"></textarea></label>
    <p class="holding-guidance">假设上一笔盈亏为零，我还会现在做同一个动作吗？</p>
    </details>
    </div>
    <div class="quick-options">
      <button type="submit" class="primary" name="saveDecision">保存当下</button>
      <button type="button" class="secondary" data-save-draft>保存草稿</button>
      <button type="submit" class="secondary" name="queueEntry" hidden>＋ 再加一笔</button>
      <button type="button" class="secondary" data-reopen hidden>重新开仓</button>
      <button type="button" class="quiet" data-decision-new hidden>新记一条</button>
    </div>
    <small data-draft-confirm role="status"></small>
    <details class="decision-plan" hidden><summary></summary>
      <fieldset class="decision-plan-fields" aria-label="计划检查"><div class="holding-fields"></div></fieldset>
      <button type="button" class="quiet" data-use-judgment hidden>把上面的判断填入支持理由一</button>
      <button type="submit" class="secondary" name="savePlan"></button>
    </details>
    <p role="status" data-saved></p></form>`;
  const form = host.querySelector('form');
  const {asset, action, direction, leverage, investment, thought, judgment, savePlan, saveDecision, parentTradeId: parentField, changeSize, positionReason, planOnly} = form.elements;
  const instrument = form.querySelector('[data-entry-instrument]');
  const preview = form.querySelector('.investment-preview');
  const parentArea = form.querySelector('[data-position-parent]');
  const addHost = form.querySelector('[data-add-plan]');
  const reduceHost = form.querySelector('[data-reduce-plan]');
  const add = reactive({parent: '', leverage: '1', before: '', size: '', plan: {}, edits: {}, planned: false});
  function updateAdd(key, value) {
    add[key] = value;
    cache();
  }
  function syncAdd() {
    add.size = changeSize.value.trim();
    add.planned = planOnly.checked;
  }
  const context = form.querySelector('[data-decision-context]');
  const planOnlyField = form.querySelector('[data-position-plan]');
  const sizeLabel = form.querySelector('[data-position-size-label]');
  const actionInputs = [...action];
  const details = form.querySelector('.decision-plan');
  const notes = form.querySelector('.entry-notes');
  const {timing, occurred, alreadyClosed, entryMood} = form.elements;
  const clearMood = form.querySelector('[data-clear-mood]');
  const yesterday = form.querySelector('[data-yesterday]');
  const now = form.querySelector('[data-now]');
  function updateTiming() {
    const position = changesPosition(action.value);
    const after = !position && timing.value === 'after';
    const showTime = position ? !planOnly.checked && !recordId : after;
    form.querySelector('[data-symbol-area]').hidden = position;
    form.querySelector('[data-timing]').hidden = position || isBackfillDialog();
    timing.disabled = Boolean(recordId) || position;
    occurred.disabled = !showTime;
    form.querySelector('[data-time]').hidden = yesterday.hidden = now.hidden = !showTime;
    form.querySelector('[data-closed]').hidden = alreadyClosed.disabled = !after;
    clearMood.hidden = !entryMood.value;
    if (!position) {
      details.querySelector('summary').textContent = after ? '补充正反理由与失效条件（选填）' : '核对正反理由与失效条件';
      savePlan.textContent = after ? '保存记录与计划' : '保存开仓计划';
    }
  }
  yesterday.onclick = () => {
    const date = new Date();
    date.setDate(date.getDate() - 1);
    occurred.value = localMinute(date).slice(0, 10) + (occurred.value || localMinute(date)).slice(10);
    cache();
    occurred.focus();
  };
  now.onclick = () => { occurred.value = ''; cache(); };
  clearMood.onclick = () => {
    for (const input of entryMood) input.checked = false;
    clearMood.hidden = true;
    cache();
  };
  const fields = details.querySelector('.holding-fields');
  const useJudgment = form.querySelector('[data-use-judgment]');
  const newRecord = form.querySelector('[data-decision-new]');
  const reopenButton = form.querySelector('[data-reopen]');
  reopenButton.onclick = () => {
    const trade = getTrades().find(t => t.id === recordId);
    if (trade) reopen(trade);
  };
  const feedback = form.querySelector('[data-saved]');
  let recordId = null;
  let renderedAction = '';
  let editingPosition = null;

  const draftStatus = form.querySelector('[data-draft-status]');
  const discard = form.querySelector('[data-discard]');
  let draftKey = 'entry';
  const queueEntry = form.elements.queueEntry;
  const pending = form.querySelector('.entry-pending');
  const batchNote = form.querySelector('[data-batch-note]');
  const symbolLabel = form.querySelector('[data-symbol-label]');
  let queued = [];
  const isBackfillDialog = () => draftKey === 'backfill';
  const batchMode = () => (!dialog || isBackfillDialog()) && !recordId && !changesPosition(action.value);
  function symbols() {
    if (!batchMode()) return [asset.value.trim()];
    const names = asset.value.split(/[，,、；;\s]+/).filter(Boolean);
    return [...new Map(names.map(name => [name.toUpperCase(), name])).values()];
  }
  function updateInvestment(count = symbols().length) {
    preview.textContent = investment.disabled ? '' : investmentText({
      investment: investment.valueAsNumber, leverage: leverage.value ? leverage.valueAsNumber : 1,
    }, count);
    preview.hidden = !preview.textContent;
  }
  function updateBatch(renderQueue = true) {
    const enabled = batchMode();
    const names = symbols();
    updateInvestment(names.length);
    const count = queued.length + names.length;
    queueEntry.hidden = !enabled;
    asset.maxLength = enabled ? 500 : 80;
    symbolLabel.textContent = enabled ? '标的（可用空格或逗号分隔）' : '标的';
    asset.placeholder = enabled ? '例如 BTC ETH SOL' : '例如 BTC 或 SNDK';
    batchNote.hidden = !enabled || names.length < 2;
    batchNote.textContent = names.join('、') + ' 将共用发生时间、方向、每笔投入金额、杠杆、心理和止盈止损计划。若条件不同，请分开填写。';
    if (enabled) {
      saveDecision.textContent = count > 1 ? '全部保存（' + count + ' 笔）' : isBackfillDialog() ? '保存补录' : timing.value === 'after' ? '保存记录' : '保存自检';
      savePlan.textContent = count > 1 ? '确认当前计划并全部保存' : '保存开仓计划';
    }
    if (timing.value === 'after') savePlan.textContent = count > 1 ? '全部保存（含计划）' : '保存记录与计划';
    if (!renderQueue) return;
    pending.hidden = !queued.length;
    pending.innerHTML = queued.length ? '<strong>待保存 · ' + queued.length + ' 笔</strong>' +
      queued.map((t,i) => `<div><span>${esc(t.asset)} · ${t.psychology.stage === 'after' ? esc(displayTime(t.psychology.decisionCheck.executedAt)) : '开仓前'} · ${esc(actions[t.psychology.decisionCheck.action])} ${esc(t.direction)} · ${investmentText(t.psychology.decisionCheck) ? investmentText(t.psychology.decisionCheck) + " · " : ""}${esc(t.psychology.decisionCheck.judgment)}</span><button type="button" class="quiet" data-drop="${i}">移除</button></div>`).join('') +
      '<button type="button" class="secondary" data-save-queued>保存以上记录</button>' : '';
    if (!recordId && (!dialog || isBackfillDialog())) {
      for (const input of actionInputs) input.disabled = (isBackfillDialog() || queued.length > 0) && changesPosition(input.value);
    }
  }
  pending.onclick = async event => {
    const button = event.target.closest('button');
    if (!button || form.dataset.saving) return;
    if (button.hasAttribute('data-drop')) {
      queued.splice(Number(button.dataset.drop), 1);
    } else {
      const count = queued.length;
      if (!(await saveRecord(queued))) return;
      queued = [];
      feedback.textContent = '已保存 ' + count + ' 笔，当前表单未提交。';
    }
    updateBatch();
    if (queued.length || (!isBackfillDialog() && occurred.value) || entryMood.value || alreadyClosed.checked || asset.value || thought.value || judgment.value || direction.value || leverage.value || investment.value ||
      [...form.querySelectorAll('.exit-plan-inputs input, .decision-plan-fields input')].some(field => field.value)) cache();
    else {
      drafts.write(draftKey, null);
      discard.hidden = true;
      draftStatus.textContent = '';
    }
  };
  let initial;
  const draftConfirm = form.querySelector('[data-draft-confirm]');
  form.querySelector('[data-save-draft]').onclick = () => {
    if (form.dataset.saving) return;
    if (!queued.length && ![...new FormData(form)].some(([name, value]) => !['action', 'timing'].includes(name) && value.trim())) {
      draftConfirm.textContent = '先填一项内容，例如标的或投入金额。';
      return;
    }
    feedback.textContent = '';
    draftConfirm.textContent = cache()
      ? '已保存到「记录决策 → 本机草稿」，可稍后继续填写。'
      : '保存失败，请确认已允许浏览器存储。';
  };
  function cache() {
    if (form.dataset.saving) return;
    draftConfirm.textContent = '';
    const values = Object.fromEntries(new FormData(form));
    if (action.value === 'add') values.addPlan = {leverage: add.leverage, before: add.before, edits: add.edits};
    if (!occurred.disabled && !occurred.value) values.occurred = localMinute(new Date());
    const ok = drafts.write(draftKey, {recordId, values, open: details.open, notesOpen: notes.open, queued});
    draftStatus.textContent = ok ? '本机草稿已保存 · ' + new Date().toLocaleTimeString('zh-CN', {hour12: false}) : '未缓存，请检查浏览器存储';
    discard.hidden = false;
    return ok;
  }
  function restore() {
    draftConfirm.textContent = '';
    const draft = drafts.read(draftKey);
    if (!draft?.values) return;
    const values = draft.values;
    if ((!dialog || isBackfillDialog()) && !draft.recordId && Array.isArray(draft.queued)) queued = draft.queued;
    if (draft.recordId && draft.recordId !== recordId) {
      const trade = getTrades().find(t => t.id === draft.recordId);
      if (!trade || trade.psychology.processReview?.archivedAt) return;
      loadRecord(trade);
    }
    if (!recordId && Object.hasOwn(actions, values.action)) action.value = values.action;
    if (!recordId) timing.value = values.timing || (changesPosition(values.action) ? 'after' : 'before');
    for (const input of entryMood) input.checked = input.value === values.entryMood;
    updatePlan(values);
    refreshParents(values.parentTradeId);
    for (const field of form.querySelectorAll('input:not([type=radio]), textarea, select')) {
      if (field.type === 'checkbox') field.checked = Boolean(values[field.name]);
      else if (Object.hasOwn(values, field.name)) field.value = values[field.name];
    }
    if (action.value === 'add') {
      if (values.addPlan) Object.assign(add, values.addPlan);
      else add.edits = readPositionExit(form);
    }
    updatePositionFields();
    notes.open = Boolean(draft.notesOpen || thought.value || judgment.value);
    details.open = Boolean(draft.open);
    discard.hidden = false;
    draftStatus.textContent = '已恢复本机草稿';
  }
  discard.onclick = () => {
    if (form.dataset.saving || !window.confirm('放弃这份未保存的内容？')) return;
    drafts.write(draftKey, null);
    if (dialog) initial();
    else loadRecord(getTrades().find(t => t.id === recordId));
  };

  function refreshParents(selected = parentField.value) {
    const hasParent = changesPosition(action.value);
    const adding = action.value === 'add';
    reduceHost.hidden = adding;
    addHost.hidden = !adding;
    render(adding ? h(AddPositionPlan, {state: add, onUpdate: updateAdd}) : null, addHost);
    parentArea.hidden = !hasParent;
    parentField.required = hasParent;
    for (const input of parentArea.querySelectorAll('[name^="position_"]')) input.disabled = !hasParent || adding;
    if (!hasParent) {
      parentField.replaceChildren();
      return;
    }
    const parents = listParentTrades(getTrades(), recordId);
    parentField.innerHTML = `<option value="">${parents.length ? '请选择这次操作对应的原交易' : '先记录开仓决策或导入 OKX 仓位'}</option>` +
      parents.map(t => `<option value="${esc(t.id)}">${esc(tradeLabel(t))}</option>`).join('');
    parentField.value = parents.some(t => t.id === selected) ? selected : '';
    showCurrentExit();
  }

  parentField.addEventListener('change', showCurrentExit);
  function showCurrentExit() {
    const trades = getTrades();
    const parent = trades.find(t => t.id === parentField.value);
    const records = trades.filter(t => t.id !== recordId);
    const plan = parent ? currentExitPlan(parent, records) : {};
    if (action.value === 'add') {
      if (add.parent !== parentField.value) {
        add.parent = parentField.value;
        add.edits = {};
        add.leverage = String(parent?.psychology.decisionCheck?.leverage ?? 1);
        add.before = parent ? String(currentNotional(parent, records) ?? '') : '';
      }
      add.plan = plan;
      syncAdd();
    }
    for (const [key, [, placeholder]] of Object.entries(exitPlanFields)) {
      form.elements['position_' + key].placeholder = plan[key] ? '当前 ' + plan[key] : placeholder;
    }
  }

  function updatePositionFields() {
    const position = changesPosition(action.value);
    const planned = planOnly.checked;
    context.hidden = position;
    updateTiming();
    for (const field of [asset, thought, judgment]) field.disabled = position;
    planOnlyField.hidden = Boolean(editingPosition);
    changeSize.required = position && !planned && (!editingPosition || Boolean(editingPosition.size));
    const unit = action.value === 'add' ? '加仓保证金（USDT）或比例' : '数量 / 比例';
    sizeLabel.textContent = (planned ? '计划' : '实际') + unit + (changeSize.required ? '' : '（选填）');
    if (action.value === 'add') syncAdd();
    saveDecision.textContent = !position ? (recordId ? '更新这笔记录' : '保存当下') : planned ? '保存计划' : action.value === 'add' ? '保存加仓' : '保存减仓';
    updateBatch();
  }

  function updatePlan(plan = {}) {
    renderedAction = action.value;
    const isEntry = renderedAction === 'entry' || renderedAction === 'reentry';
    instrument.hidden = !isEntry;
    direction.disabled = leverage.disabled = investment.disabled = !isEntry;
    const selectedFields = planFields(renderedAction);
    details.hidden = !renderedAction || changesPosition(renderedAction);
    savePlan.disabled = details.hidden;
    details.querySelector('summary').textContent = isEntry ? '准备开仓？核对正反理由与风险' : '准备调整？核对原计划与新证据';
    savePlan.textContent = isEntry ? '保存开仓计划' : '保存调整计划';
    useJudgment.hidden = !isEntry;
    const exitInputs = form.querySelector('[data-entry-exits]');
    exitInputs.hidden = !isEntry;
    for (const input of exitInputs.querySelectorAll('input')) input.disabled = !isEntry;
    fields.innerHTML = planFieldMarkup(Object.fromEntries(Object.entries(selectedFields).filter(([key]) => !Object.hasOwn(exitPlanFields, key))));
    for (const name of Object.keys(selectedFields)) form.elements[name].value = plan[name] || '';
  }

  function loadRecord(trade, startingAction = '', parentId = '', plan = null) {
    const check = trade?.psychology.decisionCheck;
    queued = [];
    recordId = trade?.id || null;
    editingPosition = changesPosition(check?.action) ? positionRecordDetails(trade) : null;
    render(null, addHost);
    form.reset();
    draftConfirm.textContent = '';
    draftStatus.textContent = '';
    discard.hidden = true;
    asset.value = trade?.asset || '';
    action.value = check?.action || startingAction;
    direction.value = trade?.direction || '';
    leverage.value = check?.leverage ?? '';
    investment.value = check?.investment ?? '';
    for (const input of actionInputs) input.disabled = Boolean(trade) &&
      (input.value !== check.action);
    thought.value = check?.thought || '';
    judgment.value = check?.judgment || '';
    timing.value = trade && trade.psychology.stage !== 'after' ? 'before' : 'after';
    occurred.value = check?.executedAt ? localMinute(new Date(check.executedAt)) : '';
    alreadyClosed.checked = trade?.status === 'closed';
    if (check?.entryMood) entryMood.value = check.entryMood;
    notes.open = Boolean(trade);
    changeSize.value = editingPosition?.size ?? plan?.changeSize ?? '';
    positionReason.value = check?.thought ?? plan?.thought ?? '';
    for (const key of Object.keys(exitPlanFields)) {
      form.elements['position_' + key].value = (check || plan)?.positionExit?.[key] || '';
    }
    planOnly.checked = Boolean(editingPosition && editingPosition.state !== 'executed');
    updatePlan(check?.plan);
    add.parent = null;
    refreshParents(check?.parentTradeId || parentId);
    const savedAdd = check || plan;
    if (action.value === 'add' && savedAdd) {
      add.leverage = String(savedAdd.leverage ?? add.leverage);
      if (savedAdd.beforeNotional) add.before = String(savedAdd.beforeNotional);
      add.edits = {...savedAdd.positionExit};
      for (const field of savedAdd.autoEstimates || []) delete add.edits[field];
    }
    updatePositionFields();
    details.open = Boolean(check?.plan);
    newRecord.hidden = Boolean(dialog) || !trade;
    reopenButton.hidden = newRecord.hidden || Boolean(editingPosition);
    feedback.textContent = '';

  }

  newRecord.addEventListener('click', () => {
    if (!form.dataset.saving && (discard.hidden || window.confirm('放弃当前草稿并新记一条？'))) { drafts.write(draftKey, null); loadRecord(null, 'entry'); }
  });
  useJudgment.addEventListener('click', () => {
    const first = form.elements.support1;
    if (!first.value.trim()) first.value = judgment.value.trim();
    cache();
    first.focus();
  });
  form.addEventListener('change', event => {
    if (event.target.name === 'action' && action.value !== renderedAction) {
      updatePlan(Object.fromEntries(new FormData(form)));
      refreshParents();
      updatePositionFields();
    }
    if (event.target === timing) notes.open = timing.value === 'before' || Boolean(thought.value || judgment.value);
    if (event.target === timing || event.target === planOnly) updatePositionFields();
    if (event.target.name === 'entryMood') clearMood.hidden = false;
    if (event.target === asset) updateBatch(false);
    cache();
  });
  form.addEventListener('input', event => {
    feedback.textContent = '';
    if (event.target === asset) updateBatch(false);
    if (event.target === changeSize) syncAdd();
    if (event.target === investment || event.target === leverage) updateInvestment();
    if (event.target.name !== 'action') cache();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.saving) return;
    const previous = recordId && getTrades().find(t => t.id === recordId);
    if (recordId && !previous) {
      feedback.textContent = '原记录已找不到。你可以点「新记一条」。';
      return;
    }
    const at = stamp();
    const eventTime = new Date(!occurred.disabled && occurred.value ? occurred.value : at);
    if (!Number.isFinite(eventTime.getTime()) || eventTime > new Date(at)) {
      feedback.textContent = '发生时间不能晚于现在。';
      occurred.focus();
      return;
    }
    const eventDate = localMinute(eventTime).slice(0, 10);
    if (changesPosition(action.value)) {
      const parent = listParentTrades(getTrades(), recordId).find(t => t.id === parentField.value);
      if (!parent) {
        feedback.textContent = '请选择对应的原交易。';
        return;
      }
      const size = changeSize.value.trim();
      if (changeSize.required && !size) {
        feedback.textContent = '请填写实际数量或比例。';
        changeSize.focus();
        return;
      }
      const check = {...previous?.psychology.decisionCheck, action: action.value, parentTradeId: parent.id, thought: positionReason.value.trim()};
      if (check.action === 'add') {
        syncAdd();
        const preview = previewAdd(add);
        check.leverage = Number(add.leverage);
        if (!Number.isFinite(check.leverage) || check.leverage < 1) {
          feedback.textContent = '请填写至少 1 倍的加仓杠杆。';
          return;
        }
        check.marginInput = true;
        if (Number(add.before) > 0 && Number(add.before) !== currentNotional(parent, getTrades().filter(t => t.id !== recordId))) {
          check.beforeNotional = Number(add.before);
        } else delete check.beforeNotional;
        check.positionExit = preview.patch;
        check.autoEstimates = preview.estimates;
      } else {
        check.positionExit = readPositionExit(form);
        check.leverage = parent.psychology?.decisionCheck?.leverage;
      }
      if (planOnly.checked) check.changeSize = size;
      else {
        check.actualSize = size;
        if (!previous) check.executedAt = eventTime.toISOString();
      }
      const trade = {
        ...(previous || {id: id(), date: eventDate, status: 'planned', createdAt: at, actions: [], maxRisk: null}),
        asset: parent.asset, direction: parent.direction || '', updatedAt: at,
        psychology: {...previous?.psychology, recordedAt: previous?.psychology.recordedAt || at, decisionCheck: check},
      };
      if (!(await saveRecord(trade, previous))) return;
      loadRecord(trade);
      feedback.textContent = planOnly.checked ? '调整计划已保存。' : (check.action === 'add' ? '加仓已记录。' : '减仓已记录。');
      return;
    }
    const required = [[asset, '标的']];
    const confirmingPlan = event.submitter === savePlan;
    const selectedFields = Object.entries(planFields(action.value));
    if (confirmingPlan && timing.value === 'before') {
      for (const [name, [label, , optional]] of selectedFields) {
        if (!optional) required.push([form.elements[name], label]);
      }
    }
    const missing = required.find(([field]) => !field.value.trim());
    if (missing) {
      const [field, label] = missing;
      feedback.textContent = `请填写「${label}」。`;
      field.focus();
      return;
    }

    if (previous?.psychology.processReview?.archivedAt) {
      feedback.textContent = '这条复盘已归档，可以从「决策对账」的更多操作更正。';
      return;
    }
    const oldCheck = previous?.psychology.decisionCheck;
    const names = symbols();
    if (!names.length || names.some(name => name.length > 80)) {
      feedback.textContent = '请检查标的，每个名称需为 1 至 80 个字符。';
      asset.focus();
      return;
    }
    const symbol = names[0];
    const check = {...oldCheck, action: action.value, thought: thought.value.trim(), judgment: judgment.value.trim()};
    delete check.plan;
    delete check.leverage;
    delete check.investment;
    if (!investment.disabled && investment.value !== '') check.investment = investment.valueAsNumber;
    if (!leverage.disabled && leverage.value !== '') check.leverage = leverage.valueAsNumber;
    const tradeDirection = direction.disabled ? '' : direction.value;
    const subjectChanged = previous && (previous.asset !== symbol || oldCheck.action !== check.action);
    if (subjectChanged && previous.psychology.processReview?.outcome) {
      feedback.textContent = '这条自检已有复盘。要记录其他标的或动作，请点「新记一条」。';
      return;
    }
    const after = timing.value === 'after';
    if (entryMood.value) check.entryMood = entryMood.value;
    else delete check.entryMood;
    if (after) {
      check.executedAt = oldCheck?.executedAt && occurred.value === localMinute(new Date(oldCheck.executedAt))
        ? oldCheck.executedAt : eventTime.toISOString();
    }
    const plan = Object.fromEntries(selectedFields.map(([name]) => [name, form.elements[name].value.trim()]));
    if (Object.values(plan).some(Boolean)) {
      const unchanged = oldCheck?.plan && !subjectChanged && oldCheck.thought === check.thought && oldCheck.judgment === check.judgment &&
        (previous.direction || '') === tradeDirection && oldCheck.leverage === check.leverage && oldCheck.investment === check.investment &&
        Object.keys(plan).every(name => oldCheck.plan[name] === plan[name]);
      check.plan = {...plan, checkedAt: confirmingPlan && !after ? at : (unchanged && oldCheck.plan.checkedAt) || ''};
    }
    if (oldCheck?.plan && !oldCheck.originalPlan && selectedFields.some(([name]) => oldCheck.plan[name] !== plan[name]))
      check.originalPlan = oldCheck.plan;
    rememberInitialAmounts(check, oldCheck);
    const trade = {
      ...(previous || {id: id(), createdAt: at, actions: [], maxRisk: null}),
      date: after ? eventDate : previous?.date || today(),
      status: after ? (alreadyClosed.checked ? 'closed' : 'open') : previous?.status || 'planned',
      asset: symbol, direction: tradeDirection, updatedAt: at,
      psychology: {...previous?.psychology, stage: after ? 'after' : 'before', recordedAt: previous?.psychology.recordedAt || at,
        ...(previous && {supplementedAt: at}), decisionBasis: 'unknown', decisionCheck: check},
    };
    if (batchMode() && (event.submitter === queueEntry || queued.length || names.length > 1)) {
      const entries = names.map((name, index) => ({...structuredClone(trade), asset: name, id: index ? id() : trade.id}));
      const batch = [...queued, ...entries];
      if (event.submitter === queueEntry) {
        const mode = action.value;
        const stage = timing.value;
        const date = occurred.value;
        loadRecord(null, mode);
        timing.value = stage;
        notes.open = stage === 'before';
        occurred.value = date;
        updateTiming();
        queued = batch;
        updateBatch();
        cache();
        asset.focus();
        return;
      }
      if (!(await saveRecord(batch))) return;
      loadRecord(null, 'entry');
      feedback.textContent = '已保存 ' + batch.length + ' 笔 · ' + batch.map(t => t.asset).join('、');
      return;
    }
    if (!(await saveRecord(trade, previous))) return;
    recordId = trade.id;
    asset.value = symbol;
    if (after) occurred.value = localMinute(new Date(check.executedAt));
    updateTiming();
    updateBatch();
    for (const input of actionInputs) input.disabled = input.value !== check.action;
    newRecord.hidden = reopenButton.hidden = Boolean(dialog);
    saveDecision.textContent = '更新这笔记录';
    feedback.textContent = `${symbol} · ${confirmingPlan ? '计划已保存' : after ? '开仓记录已保存' : '自检已保存'}，可以在「决策复盘」回看。`;
  });

  async function saveRecord(trade, previous) {
    draftConfirm.textContent = '';
    form.dataset.saving = 'true';
    form.inert = true;
    try {
      const saved = Array.isArray(trade) ? await saveBatch(trade) : await save(trade, previous || null, {});
      if (saved) {
        drafts.write(draftKey, null);
        draftStatus.textContent = '';
        discard.hidden = true;
        dialog?.close();
      }
      if (!saved) feedback.textContent = '保存失败，请重试。';
      return saved;
    } finally {
      form.inert = false;
      delete form.dataset.saving;
    }
  }

  function openBackfill() {
    draftKey = 'backfill';
    initial = () => {
      loadRecord(null, 'entry');
      form.querySelector('.stage-choice').hidden = false;
      for (const input of actionInputs) input.closest('label').hidden = changesPosition(input.value);
      judgment.placeholder = '补记开仓时的判断和依据，可以稍后再填。';
    };
    initial();
    restore();
    dialog.querySelector('h2').textContent = '补录决策';
    dialog.showModal();
    dialog.scrollTop = 0;
    asset.focus({preventScroll: true});
  }

  function open(trade, mode, source = trade) {
    const position = changesPosition(mode);
    draftKey = mode + ':' + source.id;
    initial = () => {
      loadRecord(mode === 'edit' ? trade : null, mode, trade.id, source !== trade ? source.psychology.decisionCheck : null);
      form.querySelector('.stage-choice').hidden = true;
      parentField.closest('label').hidden = position;
      judgment.placeholder = '写下判断和新出现的证据。';
      if (mode === 'reentry') {
        asset.value = trade.asset;
        direction.value = trade.direction || '';
        leverage.value = trade.psychology.decisionCheck?.leverage ?? '';
        judgment.placeholder = '这次出现了什么新信号？上一笔的判断哪里变了？';
        saveDecision.textContent = '保存为新一笔';
      } else if (mode === 'edit') {
        details.querySelector('summary').textContent = '开仓计划 · 中途移动止盈止损请用「记录调整」';
        details.open = true;
        saveDecision.textContent = '保存修改';
      }
    };
    initial();
    restore();
    if (position) parentField.value = trade.id;
    else saveDecision.textContent = mode === 'edit' ? '保存修改' : '保存为新一笔';
    dialog.querySelector('h2').textContent = trade.asset + ' · ' + (actions[mode] || '查看 / 补充计划');
    dialog.showModal();
    dialog.scrollTop = 0;
    (position ? changeSize : asset).focus({preventScroll: true});
  }
  if (dialog) {
    dialog.oncancel = event => { if (form.dataset.saving) event.preventDefault(); };
    dialog.querySelector('[data-close]').onclick = () => { if (!form.dataset.saving) dialog.close(); };
  } else loadRecord(null, 'entry');
  function refreshRecord(trade) {
    if (trade.id === recordId && discard.hidden) loadRecord(trade);
  }
  return {open, openBackfill, restore, refreshRecord, reset: () => loadRecord(null, 'entry'), refreshParents};
}

export function processSummaryMarkup(trades, from, to) {
  const notes = trades.filter(t => t.psychology?.decisionCheck && !changesPosition(t.psychology.decisionCheck.action) && t.psychology.stage !== 'after' &&
    (!from || t.date >= from) && (!to || t.date <= to));
  if (!notes.length) return '<p class="privacy">所选日期范围内还没有开仓前自检。</p>';
  const rows = Object.entries({...actions, ...exitActions, ...moods}).map(([key, label]) => {
    const group = notes.filter(({psychology: {decisionCheck}}) => (decisionCheck.action || decisionCheck.mood) === key);
    if (!group.length) return '';
    const counts = Object.keys(outcomes).map(o => group.filter(t => t.psychology.processReview?.outcome === o).length);
    return `<tr><th>${label}</th><td>${group.length}</td>${counts.map(n => `<td>${n}</td>`).join('')}<td>${group.length - counts.reduce((a,b) => a + b, 0)}</td></tr>`;
  }).join('');
  return `<table class="analysis-table"><caption>开仓前自检与实际执行 · 按自检日期统计</caption><thead><tr><th>想做的动作或旧记录状态</th><th>次数</th>${Object.values(outcomes).map(label => `<th>${label}</th>`).join('')}<th>待复盘</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function checkDetailsMarkup(check, esc) {
  if (!check.action) return `<p>入场信号 · ${esc(signals[check.signal] || '未填')}　止损风险 · ${esc(risks[check.risk] || '未填')}</p>
    ${check.fact ? `<p class="original-plan">${esc(check.fact)}</p>` : ''}`;
  const plan = Object.entries(planFields(check.action)).filter(([name]) =>
    !Object.hasOwn(exitPlanFields, name) && name !== 'totalRisk' && check.plan?.[name]);
  return `${check.thought || check.judgment ? `<dl class="decision-notes">
      ${check.thought ? `<dt>为什么想行动</dt><dd>${esc(check.thought)}</dd>` : ''}
      ${check.judgment ? `<dt>当时的判断与依据</dt><dd>${esc(check.judgment)}</dd>` : ''}</dl>` : ''}
    ${check.originalPlan ? `<details class="decision-plan"><summary>首次保存的计划</summary><dl class="decision-notes">${Object.entries(planFields(check.action)).filter(([name]) => check.originalPlan[name]).map(([name,[label]]) => `<dt>${label}</dt><dd>${esc(check.originalPlan[name])}</dd>`).join('')}</dl></details>` : ''}
    ${plan.length ? `<details class="decision-plan"><summary>${check.plan.checkedAt ? '已确认的计划' : '计划草稿'}</summary>
      <dl class="decision-notes">${plan.map(([name, [label]]) => `<dt>${label}</dt><dd>${esc(check.plan[name])}</dd>`).join('')}</dl></details>` : ''}`;
}

function expectationText(review) {
  const amount = readExpectedPnl(review);
  if (amount !== null) return `${signedFormat.format(amount)} USD`;
  return [pnlDirections[review.expectedResult], review.expectedAmount].filter(Boolean).join(' ') || '未填预期';
}

function pnlClass(value) {
  return value > 0 ? 'positive' : value < 0 ? 'negative' : '';
}

function actualResultMarkup({actualPnl, actualReturnPct}) {
  const amount = Number.isFinite(actualPnl) ? `<span class="${pnlClass(actualPnl)}">${signedFormat.format(actualPnl)} USD</span>` : '';
  const percent = Number.isFinite(actualReturnPct) ? `<span class="${pnlClass(actualReturnPct)}">${signedFormat.format(actualReturnPct)}%</span>` : '';
  return [amount, percent].filter(Boolean).join(' · ') || '—';
}

const multipleFormat = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2});
const signedMultiple = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2, signDisplay: 'exceptZero'});

function estimateSide(label, amount, level, loss, esc) {
  const raw = String(amount ?? '').trim();
  const magnitude = readExpectedDollars(raw);
  const prefix = loss ? '−' : '+';
  const value = magnitude !== null
    ? (magnitude ? prefix : '') + usdtFormat.format(magnitude) + (/USDT$/i.test(raw) ? ' USDT' : ' USD')
    : (/^\d+(?:\.\d+)?%$/.test(raw) && parseFloat(raw) ? prefix : '') + raw;
  const price = String(level ?? '').trim();
  return `<div class="estimate-side ${loss ? 'pnl-loss' : 'pnl-gain'}">
    <span>${label}</span><strong>${esc(value || '—')}</strong>
    ${price ? `<small>${loss ? '止损位' : '止盈位'} ${esc(price)}</small>` : ''}
  </div>`;
}

function pnlComparison(trade, esc, records) {
  const {decisionCheck: check} = trade.psychology;
  const review = trade.psychology.processReview || {};
  const original = check.plan || {};
  const plan = currentExitPlan(trade, records);
  const adjusted = Object.keys(exitPlanFields).some(key => plan[key] !== original[key]);
  const entry = ['entry', 'reentry'].includes(check.action);
  const skipped = review.outcome === 'noTrade' || ['skipped', 'cancelled'].includes(trade.status);
  const final = Boolean(review.archivedAt) || trade.status === 'closed';
  const canMark = entry && !skipped && !final;
  const confirmHolding = canMark && trade.status === 'planned' && !hasExecuted(review.outcome);
  const corrected = Boolean(review.archivedAt) && Object.hasOwn(review, 'correctedRiskAtStop');
  const slAmount = corrected ? review.correctedRiskAtStop : plan.riskAtStop;
  const planned = corrected || Object.keys(exitPlanFields).some(key => String(plan[key] ?? '').trim());
  if (!planned && (!entry || skipped)) return '';

  const latest = canMark ? (trade.actions || []).reduce((last, item) =>
    item.type === 'mark' && Number.isFinite(item.unrealizedPnl) && (!last || Date.parse(item.at) > Date.parse(last.at))
      ? item : last, null) : null;
  const amount = skipped ? null : final ? review.actualPnl : latest?.unrealizedPnl;
  const label = skipped ? '未执行' : final ? '最终净盈亏' : canMark ? '当前浮动盈亏' : '待确认开仓';
  const result = !skipped && final ? actualResultMarkup(review)
    : Number.isFinite(amount) ? `<span class="${pnlClass(amount)}">${signedFormat.format(amount)} USD</span>` : '—';
  const editor = canMark ? `<details class="pnl-update">
    <summary>${latest ? '更新' : '填写浮盈亏'}</summary>
    ${confirmHolding ? '<small>已开仓才填写，保存后会标记为持仓中。</small>' : ''}
    <form data-pnl-mark data-action-form="${esc(trade.id)}">
      <input type="hidden" name="type" value="mark">
      <input type="hidden" name="note" value="">
      <label class="field"><span>浮动盈亏（USD）</span><input type="number" name="unrealizedPnl" step="any" required
        placeholder="亏损填负数" value="${latest?.unrealizedPnl ?? ''}"></label>
      <button class="primary" type="submit">保存</button>
    </form>
  </details>` : '';

  const risk = readExpectedDollars(slAmount);
  const reward = readExpectedDollars(plan.profitAtTake);
  const initialRisk = review.archivedAt ? lossBudget(trade.psychology) : initialRiskAmount(check);
  const ratios = [];
  if (risk > 0 && reward !== null) ratios.push('计划风险收益比 1 : ' + multipleFormat.format(reward / risk));
  if (initialRisk > 0 && Number.isFinite(amount)) {
    ratios.push(`${adjusted ? '初始 ' : ''}1R = ${usdtFormat.format(initialRisk)}`);
    ratios.push(`${final ? '实际' : '浮动'}收益 <b class="${pnlClass(amount)}">${signedMultiple.format(amount / initialRisk)}R</b>`);
  }
  const baseline = adjusted ? `<details class="decision-plan"><summary>调整后整仓预估 · 查看开仓计划</summary><p>${exitSummary(original, esc) || '开仓时未填写'}</p><small>复盘对比和 R 仍按初始预算计算。</small></details>` : '';
  return `${baseline}<div class="estimate-comparison${planned ? '' : ' result-only'}">
    ${planned ? estimateSide(corrected ? 'SL 预计亏损 · 已更正' : 'SL 预计亏损', slAmount, plan.stop, true, esc) : ''}
    <div class="estimate-current">
      <span>${label}</span><strong>${result}</strong>
      ${latest ? `<small>手动更新 · ${esc(displayTime(latest.at))}</small>` : ''}
      ${editor}
    </div>
    ${planned ? estimateSide('TP 预计盈利', plan.profitAtTake, plan.takeProfit, false, esc) : ''}
  </div>${ratios.length ? `<div class="estimate-ratios">${ratios.map(text => `<span>${text}</span>`).join('')}</div>` : ''}`;
}

const percentFormat = new Intl.NumberFormat('zh-CN', {style: 'percent', maximumFractionDigits: 2});
const percentText = ratio => Number.isFinite(ratio) ? percentFormat.format(ratio) : '—';
const tpRatioLabel = '实际止盈 ÷ 预期止盈';
const slRatioLabel = '实际止损 ÷ 预期止损';

function exitComparisonMarkup(trade) {
  const comparison = compareExitToPlan(trade);
  if (!comparison) return '';
  const {kind, target, ratio, gap} = comparison;
  const unavailable = {
    missingActual: '未填最终净盈亏，暂不计算偏差',
    missingTP: '缺少有效的预期止盈金额，不计入止盈比例均值',
    missingSL: '缺少有效的预期止损金额，不计入止损比例均值',
    flat: '净盈亏持平，单独计数',
  };
  if (unavailable[kind]) return `<p class="comparison-note">${unavailable[kind]}</p>`;

  const win = kind === 'win';
  const direction = win ? (gap > 0 ? '高于目标' : '低于目标') : (gap > 0 ? '超出预算' : '少亏');
  const difference = gap === 0 ? (win ? '刚好达标' : '符合预算')
    : `${direction} ${percentText(Math.abs(gap) / target)}（${usdtFormat.format(Math.abs(gap))} USD）`;
  return `<div class="exit-comparison">
    <span>${win ? tpRatioLabel : slRatioLabel}（USD）${comparison.fromExpectation ? ' · 采用初次预期盈亏' : ''}</span>
    <strong>${usdtFormat.format(Math.abs(trade.psychology.processReview.actualPnl))} ÷ ${usdtFormat.format(target)} = ${percentText(ratio)}</strong>
    <strong class="${pnlClass(win ? gap : -gap)}">${difference}</strong>
  </div>`;
}

function comparisonSummaryMarkup(archived) {
  const stats = summarizeExitComparisons(archived);
  if (!stats.eligible) return '';
  const overrunTone = stats.overBudgetCount ? 'negative' : '';
  const noLossSample = '暂无可对比的亏损单';
  const metric = (label, value, note, tone = '') => `<div class="metric">
    <div class="metric-label">${label}</div><div class="metric-value compact-value ${tone}">${value}</div>
    <div class="metric-sub">${note}</div></div>`;
  return `<section class="comparison-summary" aria-label="实际与预期对比">
    <h3>实际与预期对比</h3>
    <div class="analysis-metrics">
      ${metric(tpRatioLabel, percentText(stats.meanTP), stats.win ? `${stats.win} 笔盈利单的平均比例` : stats.missingTP ? `${stats.missingTP} 笔盈利单缺有效预期盈利金额` : '暂无盈利单')}
      ${metric(slRatioLabel, percentText(stats.meanSL), stats.loss ? `${stats.loss} 笔亏损单的平均比例` : stats.missingSL ? `${stats.missingSL} 笔亏损单缺有效预期亏损金额` : '暂无亏损单', stats.meanSL > 1 ? 'negative' : '')}
      ${metric('超预算发生率', percentText(stats.overBudgetRate), stats.loss ? `超预算 ${stats.overBudgetCount} / ${stats.loss} 笔` : noLossSample, overrunTone)}
      ${metric('平均超亏幅度', percentText(stats.meanLossOverrun), stats.loss ? `整体影响 ${percentText(stats.overallLossOverrun)}` : noLossSample, overrunTone)}
    </div>
    <details><summary>统计口径 · 有效对账样本 ${stats.included} / ${stats.eligible} 笔 · 持平 ${stats.flat} 笔</summary>
      <p>缺实际盈亏 ${stats.missingActual} 笔，缺有效 TP ${stats.missingTP} 笔，缺有效 SL ${stats.missingSL} 笔。</p>
      <p>先算每笔的比例，再分别取平均，每笔权重相同。两笔比例为 50% 和 120% 时，平均为 85%。</p>
      <p>按整笔最终净盈亏分组，含手动和分批平仓。盈利单用净盈利除以初始 TP 预计盈利，亏损单用净亏损绝对值除以初始 SL 预计亏损。</p>
      <p>超预算发生率是超预算笔数占可对比亏损单的比例。平均超亏幅度只看超预算的交易，逐笔用超出金额除以预计亏损，再取平均。</p>
      <p>整体影响按全部可对比亏损单取平均，未超预算的按 0% 计。比如 10 笔中只有 1 笔超亏 50%，发生率为 10%，平均超亏幅度为 50%，整体影响为 5%。</p>
      <p>默认取 TP 或 SL 首次有效的预计金额。缺少时，盈利单可用「初次预期盈亏」中的正数，亏损单可用负数的绝对值。更正过 SL 的交易按更正后的金额计算。</p>
      <p>USD 和 USDT 按相同面值比较。空白、零目标、百分比或价格条件不作分母。实际净盈亏为 0 的交易只计入持平。持仓浮盈亏、未成交和加减仓记录不参与。</p>
    </details>
  </section>`;
}

function expectedPnlMarkup(trade, esc, records) {
  const {decisionCheck: check} = trade.psychology;
  const review = trade.psychology.processReview || {};
  const plan = check.plan || {};
  const estimates = [['调整后预计止损亏损', plan.totalRisk, 'negative']];
  const amount = readExpectedPnl(review);
  if (amount !== null || review.expectedResult || review.expectedAmount) {
    estimates.push(['初次预期盈亏', expectationText(review), amount === null
      ? ({win: 'positive', loss: 'negative'})[review.expectedResult] || '' : pnlClass(amount)]);
  }
  const rows = estimates.filter(([, value]) => value != null && value !== '').map(([label, value, color]) =>
    `<div><dt>${label}</dt><dd class="${color}">${esc(value)}</dd></div>`).join('');
  return pnlComparison(trade, esc, records) + exitComparisonMarkup(trade) +
    (rows ? `<dl class="expected-pnl-summary">${rows}</dl>` : '');
}

export function reviewReconciliationMarkup(trades, from, to, esc, editingId = '', positionRecords = () => '', reviewsByParent = new Map()) {
  const notes = trades.filter(t => t.psychology?.decisionCheck && !changesPosition(t.psychology.decisionCheck.action) && (!from || t.date >= from) && (!to || t.date <= to));
  const reviewed = notes.filter(t => t.psychology.processReview?.outcome);
  const followed = reviewed.filter(t => t.psychology.processReview.outcome === 'followed');
  const deviated = reviewed.filter(t => t.psychology.processReview.outcome === 'deviated');
  const noPlan = reviewed.filter(t => t.psychology.processReview.outcome === 'executed');
  const noTrade = reviewed.filter(t => t.psychology.processReview.outcome === 'noTrade');
  const comparable = followed.length + deviated.length;
  const actual = summarizeActualReturns(reviewed);
  const actualRow = (outcome, group) => {
    const {included, wins, losses, flats, net} = summarizeActualReturns(group);
    return `<tr><th scope="row">${outcomes[outcome]}</th><td>${group.length}</td><td>${hasExecuted(outcome) ? included : '—'}</td>
      <td>${included ? `${wins} / ${losses} / ${flats}` : '—'}</td>
      <td class="reconciliation-actual ${pnlClass(net)}">${included ? `${signedFormat.format(net)} USD` : '—'}</td></tr>`;
  };
  const archived = notes.filter(t => t.psychology.processReview?.archivedAt).sort((a, b) =>
    (b.psychology.processReview.archivedAt || '').localeCompare(a.psychology.processReview.archivedAt || '') ||
    (b.date || '').localeCompare(a.date || ''));
  const archivedCards = archived.map(t => decisionReviewMarkup(t, esc, positionRecords(t), false, t.id === editingId, reviewsByParent.get(t.id))).join('');
  return `<div class="analysis-metrics">
    <div class="metric"><div class="metric-label">已复盘</div><div class="metric-value">${reviewed.length}</div><div class="metric-sub">待复盘 ${notes.length - reviewed.length} 次</div></div>
    <div class="metric"><div class="metric-label">按计划执行率</div><div class="metric-value">${comparable ? Math.round(followed.length / comparable * 100) + '%' : '—'}</div><div class="metric-sub">按计划 ${followed.length} / 有计划可对照 ${comparable}</div></div>
    <div class="metric"><div class="metric-label">执行偏离</div><div class="metric-value">${deviated.length}</div><div class="metric-sub">最后没有执行 ${noTrade.length} 次</div></div>
    <div class="metric reconciliation-return"><div class="metric-label">对账收益 · 实际净盈亏</div><div id="reconciliation-return" class="metric-value compact-value ${pnlClass(actual.net)}">${actual.included ? `${signedFormat.format(actual.net)} USD` : '—'}</div>
    <div class="metric-sub">已录实际盈亏 ${actual.included} / ${actual.eligible} 笔</div></div></div>
    ${comparisonSummaryMarkup(archived)}
    ${notes.length
      ? `<table class="analysis-table actual-returns-table"><caption>实际行动与净盈亏</caption><thead><tr><th scope="col">实际行动</th><th scope="col">次数</th><th scope="col">已录盈亏</th><th scope="col">实际盈 / 亏 / 平</th><th scope="col">实际净盈亏</th></tr></thead><tbody>${actualRow('followed', followed)}${actualRow('deviated', deviated)}${noPlan.length ? actualRow('executed', noPlan) : ''}${actualRow('noTrade', noTrade)}</tbody></table>`
      : '<div class="empty"><strong>所选日期内没有决策记录</strong></div>'}
    <div class="analysis-heading"><h3>已归档复盘</h3><span class="tag">${archived.length} 条</span></div>
    ${archivedCards || '<div class="empty"><strong>还没有已归档复盘</strong>保存复盘后点击「归档复盘」，记录会移到这里并锁定。</div>'}`;
}

function reviewFieldsMarkup(review, esc, executed) {
  const choice = review.execution || ({executed:'unplanned', noTrade:'skipped'})[review.outcome];
  const legacy = !choice && review.outcome ? `<option selected value="${esc(review.outcome)}">保留旧记录 · ${esc(outcomes[review.outcome])}</option>` : '';
  return `<label class="field full"><span>对照开仓时的条件，实际发生了什么？</span>
    <select name="execution" required><option value="">选择最影响结果的一项</option>${legacy}${Object.entries(executionChoices).filter(([key]) => !executed || key !== "skipped").map(([key,[label]]) => `<option value="${key}" ${choice === key ? 'selected' : ''}>${label}</option>`).join('')}</select>
    <small>事先约定的移动止损算按计划。临时依据新信号调整也算计划外，单独记录原因。</small></label>
    <label class="field"><span>哪个判断被验证或推翻？（选填）</span><textarea name="evidence" rows="2" maxlength="400" placeholder="例如，突破后没有站稳，原来的入场依据失效">${esc(review.evidence || '')}</textarea></label>
    <label class="field"><span>再遇到这种情况，我会怎么做？（选填）</span><textarea name="lesson" rows="2" maxlength="400" placeholder="写一条具体的触发条件和动作">${esc(review.lesson || '')}</textarea></label>
    ${biasFieldsMarkup(review.biasTags)}`;
}

export function positionRecordMarkup(trade, esc, missingParent = false, readOnly = false) {
  const {decisionCheck: check, processReview: review, recordedAt} = trade.psychology;
  const {state, size} = positionRecordDetails(trade);
  const timestamp = new Date(check.executedAt || recordedAt || trade.createdAt);
  const date = Number.isFinite(timestamp.getTime()) ? timestamp.toLocaleString('zh-CN', {hour12: false}) : trade.date;
  const status = {planned: '计划', skipped: '未执行', executed: '已执行'}[state];
  return `<article class="panel position-record" data-id="${esc(trade.id)}">
    <div class="position-record-head"><strong>${esc(trade.asset)} · ${esc(positionChangeActions[check.action])}</strong><span class="tag">${status}</span>
    ${size ? `<span>${esc(size)}</span>` : ''}${check.action === 'add' && Number.isFinite(check.leverage) ? `<span class="tag">${esc(check.leverage)}× 杠杆</span>` : ''}<time>${esc(date)}</time></div>
    ${check.thought ? `<p>${esc(check.thought)}</p>` : ''}
    ${exitSummary(check.positionExit, esc) ? `<p>整仓调整 · ${exitSummary(check.positionExit, esc)}</p>` : ''}
    ${check.judgment || review?.lesson ? `<details><summary>查看旧备注</summary>${check.judgment ? `<p>${esc(check.judgment)}</p>` : ''}${review?.lesson ? `<p>${esc(review.lesson)}</p>` : ''}</details>` : ''}
    ${missingParent ? '<p class="privacy">原交易未关联，可在编辑时选择。</p>' : ''}
    ${readOnly ? '' : `<div class="position-record-actions">
      ${state === 'planned' && !missingParent ? '<button type="button" class="quiet" data-action="record-position-plan">记录实际执行</button>' : ''}
      <button type="button" class="quiet" data-action="edit-position-record">${review?.archivedAt ? '特殊修改' : '编辑记录'}</button>
      ${review?.archivedAt ? '' : '<button type="button" class="danger" data-action="delete">删除记录</button>'}
    </div>`}</article>`;
}

export function positionRecordEditorMarkup(trade, esc, parentOptions = '') {
  const {state, size} = positionRecordDetails(trade);
  const required = state === 'executed' && Boolean(size);
  const label = state === 'executed' ? '实际数量 / 比例' : '计划数量 / 比例';
  return `<form class="position-record-edit" data-position-record-edit="${esc(trade.id)}">
    ${parentOptions ? `<label class="field"><span>关联原交易（选填）</span><select name="parentTradeId"><option value="">保持未关联</option>${parentOptions}</select></label>` : ''}
    <label class="field"><span>${label}${required ? '' : '（选填）'}</span><input name="size" maxlength="80" value="${esc(size)}" ${required ? 'required' : ''}></label>
    ${trade.psychology.decisionCheck.action === 'add' ? `<label class="field"><span>本次加仓杠杆（倍）</span><input name="addLeverage" type="number" min="1" step="any" required value="${esc(trade.psychology.decisionCheck.leverage ?? 1)}"></label>` : ''}
    <label class="field"><span>原因（选填）</span><textarea name="reason" rows="1" maxlength="500">${esc(trade.psychology.decisionCheck.thought || '')}</textarea></label>
    ${positionExitFields(trade.psychology.decisionCheck.positionExit, esc)}
    <div class="position-record-actions"><button type="submit" class="primary">保存修改</button><button type="button" class="quiet" data-action="cancel-position-edit">取消</button></div>
  </form>`;
}

export const positionButtons = '<button type="button" class="secondary" data-action="add">加仓</button><button type="button" class="secondary" data-action="reduce">减仓</button>';

export function decisionReviewMarkup(trade, esc, positionReviews = '', missingParent = false, specialEditing = false, records = []) {
  const p = trade.psychology, check = p.decisionCheck, review = p.processReview || {};
  if (changesPosition(check.action)) return positionRecordMarkup(trade, esc, missingParent);
  const late = p.stage === 'after' && Boolean(check.executedAt);
  const isBackfill = p.stage === 'after' && !late;
  const archived = Boolean(review.archivedAt);
  const locked = archived && !specialEditing;
  const legacyExit = Object.hasOwn(legacyExitActions, check.action);
  const action = legacyExit ? '平仓' : newBackfillActions[check.action] || check.action;
  let tag = check.action ? '想做 · ' + esc(action) : '开单前 · ' + esc(moods[check.mood] || '状态未填');
  if (isBackfill) tag = '事后补录 · ' + esc(action);
  else if (late || trade.status === 'open' || trade.status === 'closed') {
    const timing = late ? '开仓后补记' : '开仓前自检';
    tag = timing + ' · ' + (trade.status === 'closed' ? '已平仓' : '持仓中') + ' · ' + esc(action || '开仓');
  }
  const exitRecord = p.exitReview || {};
  const exitMethod = exitMethodText(exitRecord);
  const exitMotive = Object.hasOwn(exitMotives, exitRecord.motive) ? exitMotives[exitRecord.motive] : '';
  const previousMethod = legacyExitMethod(trade);
  const previousDetails = legacyExitText(exitRecord);
  const showExit = archived && review.outcome !== 'noTrade' &&
    (canRecordExit(trade) || exitMethod || exitMotive || previousMethod || Number.isFinite(review.actualPnl) || Number.isFinite(review.actualReturnPct));
  const exitNotes = showExit ? `${exitRecord.note ? `<p class="backfill-note"><strong>退出备注</strong><br>${esc(exitRecord.note)}</p>` : ''}
    ${previousDetails || (exitMethod && previousMethod) ? `<details><summary>查看旧退出明细</summary><p>${esc([exitMethod ? previousMethod : '', previousDetails].filter(Boolean).join(' · '))}</p></details>` : ''}` : '';
  const summary = `<dl class="backfill-summary">
    <div><dt>发生日期</dt><dd>${esc(trade.date)}</dd></div>
    <div><dt>执行情况</dt><dd>${esc(executionChoices[review.execution]?.[0] || outcomes[review.outcome] || '未填写')}</dd></div>
    ${showExit ? `<div><dt>实际退出方式</dt><dd>${esc(exitMethod || previousMethod || '未记录')}</dd></div>
    ${exitMotive ? `<div><dt>主要退出原因</dt><dd>${esc(exitMotive)}</dd></div>` : ''}
    ${['entry', 'reentry'].includes(check.action) ? '' : `<div><dt>最终实际净盈亏</dt><dd>${actualResultMarkup(review)}</dd></div>`}` : ''}
  </dl>${review.evidence ? `<p class="backfill-note"><strong>判断验证</strong><br>${esc(review.evidence)}</p>` : ''}${exitNotes}${review.recentEvent ? `<p class="backfill-note"><strong>近期事件</strong><br>${esc(review.recentEvent)}</p>` : ''}${review.lesson ? `<p class="backfill-note"><strong>备注</strong><br>${esc(review.lesson)}</p>` : ''}`;
  const archiveButton = !archived && review.outcome ? '<button type="button" data-action="archive-review" class="secondary review-archive">归档复盘</button>' : '';
  const editor = isBackfill
    ? '<button type="button" data-action="edit-decision-backfill" class="secondary">编辑补录</button>'
    : `<details class="process-review-editor">
      <summary>${review.outcome ? '编辑复盘' : '填写复盘'} <small class="review-unsaved">未保存</small></summary>
      <form class="form-grid process-review-form" data-process-review="${esc(trade.id)}">
      ${reviewFieldsMarkup(review, esc, late || trade.status === 'open')}
      <div class="field full review-save-actions">${specialEditing ? '' : '<button type="button" class="quiet" data-action="discard-review">放弃草稿</button>'}<button type="submit" class="primary">${specialEditing ? '保存特殊修改' : '保存复盘'}</button></div>
      </form></details>`;
  const editPlan = !isBackfill && !specialEditing && Object.hasOwn(actions, check.action)
    ? '<button type="button" data-action="edit-decision-check" class="secondary">补充判断与计划</button>' : '';
  const entry = ['entry', 'reentry'].includes(check.action);
  const corrections = locked ? `<details class="archive-corrections">
    <summary>更多操作</summary>
    ${canRecordExit(trade) ? '<button type="button" class="quiet" data-action="correct-archived-amounts">更正盈亏</button>' : ''}
    <button type="button" class="quiet" data-action="edit-archived-review">更正归档记录</button>
  </details>` : '';
  const content = `<div class="trade-name"><h3>${esc(trade.asset)}</h3>
    <span class="tag">${tag}</span>${trade.direction ? `<span class="tag">${esc(trade.direction)}</span>` : ''}
    ${Number.isFinite(check.leverage) ? `<span class="tag">${esc(check.leverage)}× 杠杆</span>` : ''}
    <span class="badge">${archived ? '已归档' : review.outcome ? '已复盘' : '待复盘'}</span></div>
    ${entry ? `<div class="trade-shortcuts">
      <button type="button" class="primary" data-action="reentry">重新开仓</button>
      ${!locked ? editPlan : ''}
      ${!locked && review.outcome !== 'noTrade' ? positionButtons : ''}
    </div>` : ''}
    ${investmentText(check) ? `<p class="investment-preview">${investmentText(check)}</p>` : ''}
    ${expectedPnlMarkup(trade, esc, records)}
    ${isBackfill || locked || review.outcome ? summary : ''}
    ${check.entryMood && entryMoods[check.entryMood] ? `<span class="tag">当时心理 · ${esc(entryMoods[check.entryMood])}</span>` : ''}
    ${!isBackfill ? `<p class="trade-date">${late ? '实际开仓 ' + esc(displayTime(check.executedAt)) + ' · ' : ''}首次记录 ${esc(displayTime(p.recordedAt || trade.createdAt))}${p.supplementedAt ? ' · 最近补充 ' + esc(displayTime(p.supplementedAt)) : ''}</p>${checkDetailsMarkup(check, esc)}` : ''}
    ${archived && Object.hasOwn(pnlDirections, review.result) ? `<p class="privacy">此前手填的实际结果 · ${pnlDirections[review.result]}</p>` : ''}
    ${biasTagsMarkup(review.biasTags, esc)}
    ${exitAdjustmentsMarkup(trade, esc, locked)}
    ${locked ? '' : `${specialEditing ? '<p class="archive-notice">归档更正仅用于修正记录错误。保存后继续归档。</p>' : ''}<div class="review-card-actions">${editor}${archiveButton}</div>
        ${specialEditing ? `${canRecordExit(trade) ? '<button type="button" data-action="edit-archived-exit" class="quiet">更正退出结果</button>' : ''}<button type="button" data-action="cancel-archived-edit" class="quiet">退出更正</button>` : ''}`}
    ${positionReviews}
    ${locked ? corrections : specialEditing ? '<details class="archive-corrections"><summary>删除选项</summary><button type="button" data-action="delete" class="quiet">删除这条判断</button></details>' : '<div class="trade-card-delete"><button type="button" data-action="delete" class="danger">删除这条判断</button></div>'}`;
  if (!archived) return `<article class="panel trade-card" data-id="${esc(trade.id)}">${content}</article>`;

  const outcome = review.outcome === 'executed' ? '无计划可对照' : outcomes[review.outcome] || '未填写';
  return `<article class="panel trade-card archived-review" data-id="${esc(trade.id)}">
    <details class="archive-entry"${specialEditing ? ' open' : ''}>
      <summary>
        <span class="archive-symbol"><strong>${esc(trade.asset)}</strong> ${esc(trade.direction || action || '')}</span>
        <time>${esc(trade.date)}</time>
        <span class="archive-outcome">${esc(outcome)}</span>
        <span class="archive-result">${showExit ? actualResultMarkup(review) : '—'}</span>
        <span class="archive-toggle"><span>展开</span><span>收起</span></span>
      </summary>
      <div class="archive-body">${content}</div>
    </details>
  </article>`;
}
