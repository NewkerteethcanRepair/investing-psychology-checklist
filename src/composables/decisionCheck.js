import MindsetInput from '../components/MindsetInput.vue';
import EntryWarnings from '../components/EntryWarnings.vue';
import SymbolFactorStrip from '../modules/alpha-factors/SymbolFactorStrip.vue';
import {
  buildFactorSnapshot,
  lookupLiveFactor,
  lookupLiveTiming,
  shouldCaptureFactorSnapshot,
} from '../modules/alpha-factors/factorStore.mjs';
import { evaluateEntryTiming } from '../modules/alpha-factors/entryTiming.mjs';
import { buildEntryWarnings } from './entryWarnings.mjs';
import {readMindset, mindsetSummary} from './mindset.mjs';
import {entryMoods} from './journalAnalysis.mjs';
import { decisionFormMarkup } from './decisionFormMarkup.mjs';
import { reactive, render, h } from 'vue';
import { changesPosition, listParentTrades, currentExitPlan, positionRecordDetails } from './positionReviews.mjs';
import { localMinute, investmentText, displayTime, actions, readPositionExit, exitPlanFields, planFields, planFieldMarkup } from './decisionFields.mjs';
import AddPositionPlan from '../components/AddPositionPlan.vue';
import { currentNotional, previewAdd } from './addPosition.mjs';
import { buildEntryDecision, normalizeAssetInput } from './entryDecision.mjs';
import { computeEntryPreview } from './entrySizing.mjs';
import { notifySaved as notifyLocalSaved, notifyInfo, notifyWarning, notifyError } from './journalDialogs';

export function mountDecisionCheck(host, {portfolio, preferences, getTrades, tradeLabel, esc, id, today, stamp, save, saveBatch, drafts, dialog, reopen, notifySaved = notifyLocalSaved}) {
  host.innerHTML = decisionFormMarkup();
  const form = host.querySelector('form');
  const {asset, action, direction, leverage, investment, entryPrice, thought, judgment, invalidation, saveDecision, parentTradeId: parentField, changeSize, positionReason, planOnly} = form.elements;
  const instrument = form.querySelector('[data-entry-instrument]');
  const preview = form.querySelector('.investment-preview');
  const sizingPreview = form.querySelector('[data-sizing-preview]');
  let autoFilledRisk = false;
  let autoFilledProfit = false;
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
  const {timing, occurred, alreadyClosed} = form.elements;
  const mindHost = form.querySelector('[data-mindset]');
  const warningHost = form.querySelector('[data-entry-warnings]');
  const factorHost = form.querySelector('[data-factor-preview]');
  let mindset, entryMood, revision = 0;
  function showFactorPreview() {
    if (!factorHost) return;
    const list = changesPosition(action.value) ? [] : symbols().filter(Boolean);
    const stopField = form.elements.stop;
    const stopPrice = stopField && !stopField.disabled ? parseFloat(stopField.value) : NaN;
    render(
      list.length
        ? h(SymbolFactorStrip, {
          mode: 'entry',
          symbols: list,
          direction: direction.disabled ? '' : direction.value,
          leverage: !leverage.disabled && leverage.value !== '' ? leverage.valueAsNumber : null,
          entryPrice: !entryPrice.disabled && entryPrice.value !== '' ? entryPrice.valueAsNumber : null,
          stopPrice: Number.isFinite(stopPrice) && stopPrice > 0 ? stopPrice : null,
        })
        : null,
      factorHost,
    );
  }
  function showWarnings() {
    const warnings = buildEntryWarnings(getTrades(), { mindset, action: action.value, excludeId: recordId });
    render(warnings.length ? h(EntryWarnings, { warnings }) : null, warningHost);
  }
  function showMindset() {
    render(h(MindsetInput, {
      key: revision, model: mindset, preferences, legacy: entryMoods[entryMood] || '',
      onChange(value) {
        mindset = value;
        showMindset();
        setFeedback();
        cache();
      },
      onLegacyClear() {
        if (!entryMood) return;
        entryMood = '';
        showMindset();
        cache();
      },
    }), mindHost);
    showWarnings();
  }
  function resetMindset(source) {
    revision++;
    mindset = readMindset(source?.mindset);
    entryMood = Object.hasOwn(entryMoods, source?.entryMood) ? source.entryMood : '';
    showMindset();
  }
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
    if (!position) {
      notes.querySelector('summary').textContent = after ? '入场依据与失效条件（选填）' : '开仓前核对：入场依据与失效条件（选填）';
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
  const fields = details.querySelector('.holding-fields');
  const invalidationField = form.querySelector('[data-invalidation-field]');
  const newRecord = form.querySelector('[data-decision-new]');
  const reopenButton = form.querySelector('[data-reopen]');
  reopenButton.onclick = () => {
    const trade = getTrades().find(t => t.id === recordId);
    if (trade) reopen(trade);
  };
  const feedback = form.querySelector('[data-saved]');
  function setFeedback(text = '', state = '') {
    feedback.textContent = text;
    if (state) feedback.dataset.state = state;
    else delete feedback.dataset.state;
  }
  let recordId = null;
  let renderedAction = '';
  let editingPosition = null;

  const draftStatus = form.querySelector('[data-draft-status]');
  const copyLatest = form.querySelector('[data-copy-latest]');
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
    if (!batchMode()) return [normalizeAssetInput(asset.value)];
    const names = asset.value.split(/[，,、；;\s]+/).map(normalizeAssetInput).filter(Boolean);
    return [...new Map(names.map(name => [name.toUpperCase(), name])).values()];
  }
  function latestEntryTrade() {
    const list = getTrades().filter(t => {
      const act = t.psychology?.decisionCheck?.action;
      return !t.psychology?.positionHistory && !t.psychology?.orderExecution && t.psychology?.recordType !== 'execution' &&
        ['entry', 'reentry'].includes(act);
    });
    if (!list.length) return null;
    return list.sort((a, b) =>
      (b.psychology?.recordedAt || b.createdAt || '').localeCompare(a.psychology?.recordedAt || a.createdAt || '') ||
      (b.date || '').localeCompare(a.date || '')
    )[0];
  }
  function updateCopyLatest() {
    if (!copyLatest) return;
    copyLatest.hidden = Boolean(dialog || recordId || changesPosition(action.value) || !latestEntryTrade());
  }
  function duplicate(trade, { sourceLabel = '' } = {}) {
    const check = trade?.psychology?.decisionCheck;
    if (!trade || !check || changesPosition(check.action)) return false;
    const nextAction = check.action === 'reentry' ? 'reentry' : 'entry';
    loadRecord(null, nextAction);
    asset.value = normalizeAssetInput(trade.asset || '');
    timing.value = trade.psychology?.stage === 'before' ? 'before' : 'after';
    direction.value = trade.direction || '';
    investment.value = check.investment ?? '';
    leverage.value = check.leverage ?? '';
    entryPrice.value = '';
    occurred.value = '';
    alreadyClosed.checked = false;
    thought.value = check.thought || '';
    judgment.value = check.judgment || '';
    resetMindset(check);
    updatePlan({ invalidation: check.plan?.invalidation || '' });
    updatePositionFields();
    updateSizing(false);
    notes.open = Boolean(thought.value || judgment.value || (!invalidation.disabled && invalidation.value));
    cache();
    const label = sourceLabel || `${asset.value || '该笔'}开仓参数`;
    setFeedback(`已复制${label}（已清空入场价、止盈止损价与时间，按本次实际调整后保存）。`, 'success');
    notifyInfo(`已复制${label}`);
    (entryPrice.disabled ? asset : entryPrice).focus({ preventScroll: true });
    return true;
  }
  if (copyLatest) {
    copyLatest.onclick = () => {
      if (form.dataset.saving) return;
      const latest = latestEntryTrade();
      if (!latest) {
        notifyWarning('暂时没有可复用的历史开仓记录。');
        return;
      }
      if (!discard.hidden && !window.confirm('用上一笔开仓覆盖当前未保存内容？')) return;
      duplicate(latest, { sourceLabel: `上一笔（${normalizeAssetInput(latest.asset) || '未命名'}）` });
    };
  }
  function formatAmount(value) {
    return Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }
  function updateSizing(allowAutoFill = false) {
    const isEntry = action.value === 'entry' || action.value === 'reentry';
    if (!isEntry || !sizingPreview) {
      if (sizingPreview) {
        sizingPreview.hidden = true;
        sizingPreview.replaceChildren();
      }
      return;
    }
    const riskField = form.elements.riskAtStop;
    const profitField = form.elements.profitAtTake;
    const stopField = form.elements.stop;
    const tpField = form.elements.takeProfit;
    const calc = computeEntryPreview({
      direction: direction.value,
      investment: investment.value === '' ? undefined : investment.valueAsNumber,
      leverage: leverage.value === '' ? undefined : leverage.valueAsNumber,
      entryPrice: entryPrice.value === '' ? undefined : entryPrice.valueAsNumber,
      stop: stopField?.value,
      takeProfit: tpField?.value,
      riskAtStop: autoFilledRisk ? '' : riskField?.value,
      profitAtTake: autoFilledProfit ? '' : profitField?.value,
      equity: portfolio.equity,
      singleRiskPct: portfolio.singleRiskPct,
    });
    if (allowAutoFill) {
      if (riskField && (autoFilledRisk || !riskField.value.trim())) {
        if (calc.autoRisk !== null) {
          riskField.value = Number(calc.autoRisk.toFixed(2)) + ' USDT';
          autoFilledRisk = true;
        } else if (autoFilledRisk) {
          riskField.value = '';
          autoFilledRisk = false;
        }
      }
      if (profitField && (autoFilledProfit || !profitField.value.trim())) {
        if (calc.autoProfit !== null) {
          profitField.value = Number(calc.autoProfit.toFixed(2)) + ' USDT';
          autoFilledProfit = true;
        } else if (autoFilledProfit) {
          profitField.value = '';
          autoFilledProfit = false;
        }
      }
    }
    const lines = [];
    for (const warning of calc.warnings) {
      lines.push(`<div class="sizing-line sizing-line--warn">⚠️ ${esc(warning)}</div>`);
    }
    const parts = [];
    if (calc.stopPct !== null) parts.push(`止损幅度 ${(calc.stopPct * 100).toFixed(2)}%`);
    if (calc.rr !== null) parts.push(`计划盈亏比 1 : ${Number(calc.rr.toFixed(2))}`);
    if (calc.riskPctOfEquity !== null) parts.push(`占总权益 ${calc.riskPctOfEquity.toFixed(2)}%`);
    if (parts.length) lines.push(`<div class="sizing-line">${esc(parts.join(' · '))}</div>`);
    if (calc.inferredStopPrice !== null) {
      lines.push(`<div class="sizing-line">💡 按当前预计亏损推算，${esc(direction.value)}止损价约 <strong>${esc(Number(calc.inferredStopPrice.toPrecision(6)))}</strong></div>`);
    }
    if (calc.maxNotional !== null && calc.riskBudget !== null) {
      lines.push(`<div class="sizing-line${calc.exceedsSingleRisk ? ' sizing-line--warn' : ''}">${calc.exceedsSingleRisk ? '⚠️' : '💡'} 按单笔 ${esc(calc.singleRiskPct)}% 预算（${esc(formatAmount(calc.riskBudget))} USDT）：建议名义仓位 ≤ <strong>${esc(formatAmount(calc.maxNotional))} USDT</strong>（${esc(calc.leverage)}× 保证金 ≤ <strong>${esc(formatAmount(calc.maxMargin))} USDT</strong>）${calc.exceedsSingleRisk ? `；当前预计亏损 ${esc(formatAmount(calc.effectiveRisk))} USDT 已超单笔预算` : ''}</div>`);
    } else if (calc.exceedsSingleRisk && calc.riskBudget !== null) {
      lines.push(`<div class="sizing-line sizing-line--warn">⚠️ 当前预计亏损 ${esc(formatAmount(calc.effectiveRisk))} USDT，已超过单笔风险预算 ${esc(formatAmount(calc.riskBudget))} USDT（${esc(calc.singleRiskPct)}%）。</div>`);
    }
    sizingPreview.innerHTML = lines.join('');
    sizingPreview.hidden = lines.length === 0;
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
    showFactorPreview();
    const count = queued.length + names.length;
    queueEntry.hidden = !enabled;
    asset.maxLength = enabled ? 500 : 80;
    symbolLabel.textContent = enabled ? '标的（可用空格或逗号分隔）' : '标的';
    asset.placeholder = enabled ? '例如 BTC ETH SOL' : '例如 BTC 或 SNDK';
    batchNote.hidden = !enabled || names.length < 2;
    batchNote.textContent = names.join('、') + ' 将共用发生时间、方向、每笔投入金额、杠杆、心理和止盈止损计划。若条件不同，请分开填写。';
    if (enabled) {
      saveDecision.textContent = count > 1 ? '全部保存（' + count + ' 笔）' : isBackfillDialog() ? '保存补录' : timing.value === 'after' ? '保存记录' : '保存自检';
    }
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
      setFeedback('已保存 ' + count + ' 笔，当前表单未提交。', 'success');
      notifySaved('已保存 ' + count + ' 笔记录');
    }
    updateBatch();
    if (queued.length || (!isBackfillDialog() && occurred.value) || entryMood || mindsetSummary(mindset).length || alreadyClosed.checked || asset.value || thought.value || judgment.value || (!invalidation.disabled && invalidation.value) || direction.value || leverage.value || investment.value ||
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
    if (!queued.length && !entryMood && !mindsetSummary(mindset).length && ![...new FormData(form)].some(([name, value]) => !['action', 'timing'].includes(name) && value.trim())) {
      draftConfirm.textContent = '先填一项内容，例如标的或投入金额。';
      notifyWarning('先填一项内容，例如标的或投入金额。');
      return;
    }
    setFeedback();
    const ok = cache();
    draftConfirm.textContent = ok
      ? '已保存到「记录决策 → 本机草稿」，可稍后继续填写。'
      : '保存失败，请确认已允许浏览器存储。';
    if (ok) notifyLocalSaved('本机草稿已保存');
    else notifyError('草稿保存失败，请确认已允许浏览器存储。');
  };
  function cache() {
    if (form.dataset.saving) return;
    draftConfirm.textContent = '';
    const values = {...Object.fromEntries(new FormData(form)), entryMood, mindset};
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
    resetMindset(values);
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
    notes.open = Boolean(draft.notesOpen || thought.value || judgment.value || (!invalidation.disabled && invalidation.value));
    details.open = Boolean(!details.hidden && draft.open);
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
    showWarnings();
    updateCopyLatest();
    const hasParent = changesPosition(action.value);
    const adding = action.value === 'add';
    reduceHost.hidden = adding;
    addHost.hidden = !adding;
    render(adding ? h(AddPositionPlan, {portfolio, editing: editingPosition?.state === 'executed', state: add, onUpdate: updateAdd}) : null, addHost);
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
    showWarnings();
    updateCopyLatest();
    updateBatch();
  }

  function updatePlan(plan = {}) {
    renderedAction = action.value;
    const isEntry = renderedAction === 'entry' || renderedAction === 'reentry';
    instrument.hidden = !isEntry;
    direction.disabled = leverage.disabled = investment.disabled = entryPrice.disabled = !isEntry;
    invalidationField.hidden = !isEntry;
    invalidation.disabled = !isEntry;
    const selectedFields = planFields(renderedAction);
    const legacyAdjust = Boolean(renderedAction) && !isEntry && !changesPosition(renderedAction);
    details.hidden = !legacyAdjust;
    details.querySelector('summary').textContent = '准备调整？核对原计划与新证据（选填）';
    const exitInputs = form.querySelector('[data-entry-exits]');
    exitInputs.hidden = !isEntry;
    for (const input of exitInputs.querySelectorAll('input')) input.disabled = !isEntry;
    fields.innerHTML = legacyAdjust ? planFieldMarkup(selectedFields) : '';
    if (isEntry) {
      invalidation.value = plan.invalidation || '';
      for (const name of Object.keys(exitPlanFields)) form.elements[name].value = plan[name] || '';
    } else if (legacyAdjust) {
      for (const name of Object.keys(selectedFields)) form.elements[name].value = plan[name] || '';
    }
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
    entryPrice.value = check?.entryPrice ?? '';
    autoFilledRisk = false;
    autoFilledProfit = false;
    for (const input of actionInputs) input.disabled = Boolean(trade) &&
      (input.value !== check.action);
    thought.value = check?.thought || '';
    judgment.value = check?.judgment || '';
    timing.value = trade && trade.psychology.stage !== 'after' ? 'before' : 'after';
    occurred.value = check?.executedAt ? localMinute(new Date(check.executedAt)) : '';
    alreadyClosed.checked = trade?.status === 'closed';
    resetMindset(check);
    notes.open = Boolean(trade && (check?.thought || check?.judgment || check?.plan?.invalidation));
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
    updateSizing(false);
    details.open = Boolean(!details.hidden && check?.plan);
    newRecord.hidden = Boolean(dialog) || !trade;
    reopenButton.hidden = newRecord.hidden || Boolean(editingPosition);
    setFeedback();

  }

  newRecord.addEventListener('click', () => {
    if (!form.dataset.saving && (discard.hidden || window.confirm('放弃当前草稿并新记一条？'))) { drafts.write(draftKey, null); loadRecord(null, 'entry'); }
  });
  form.addEventListener('change', event => {
    if (event.target.name === 'action' && action.value !== renderedAction) {
      updatePlan(Object.fromEntries(new FormData(form)));
      refreshParents();
      updatePositionFields();
    }
    if (event.target === timing) notes.open = timing.value === 'before' || Boolean(thought.value || judgment.value || (!invalidation.disabled && invalidation.value));
    if (event.target === timing || event.target === planOnly) updatePositionFields();
    if (event.target === direction) {
      updateSizing(true);
      showFactorPreview();
    }
    if (event.target === asset) updateBatch(false);
    cache();
  });
  form.addEventListener('input', event => {
    setFeedback();
    if (event.target === asset) updateBatch(false);
    if (event.target === changeSize) syncAdd();
    if (event.target === investment || event.target === leverage) updateInvestment();
    if (event.target.name === 'riskAtStop') {
      autoFilledRisk = false;
      updateSizing(false);
    } else if (event.target.name === 'profitAtTake') {
      autoFilledProfit = false;
      updateSizing(false);
    } else if (['investment', 'leverage', 'entryPrice', 'stop', 'takeProfit'].includes(event.target.name)) {
      updateSizing(true);
      if (['leverage', 'entryPrice', 'stop'].includes(event.target.name)) showFactorPreview();
    }
    if (event.target.name !== 'action') cache();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.saving) return;
    const previous = recordId && getTrades().find(t => t.id === recordId);
    if (recordId && !previous) {
      setFeedback('原记录已找不到。你可以点「新记一条」。', 'error');
      return;
    }
    const at = stamp();
    const eventTime = new Date(!occurred.disabled && occurred.value ? occurred.value : at);
    if (!Number.isFinite(eventTime.getTime()) || eventTime > new Date(at)) {
      setFeedback('发生时间不能晚于现在。', 'error');
      occurred.focus();
      return;
    }
    const eventDate = localMinute(eventTime).slice(0, 10);
    if (changesPosition(action.value)) {
      const parent = listParentTrades(getTrades(), recordId).find(t => t.id === parentField.value);
      if (!parent) {
        setFeedback('请选择对应的原交易。', 'error');
        return;
      }
      const size = changeSize.value.trim();
      if (changeSize.required && !size) {
        setFeedback('请填写实际数量或比例。', 'error');
        changeSize.focus();
        return;
      }
      const check = {...previous?.psychology.decisionCheck, action: action.value, parentTradeId: parent.id, thought: positionReason.value.trim()};
      if (check.action === 'add') {
        syncAdd();
        const addition = previewAdd(add);
        check.leverage = Number(add.leverage);
        if (!Number.isFinite(check.leverage) || check.leverage < 1) {
          setFeedback('请填写至少 1 倍的加仓杠杆。', 'error');
          return;
        }
        check.marginInput = true;
        if (Number(add.before) > 0 && Number(add.before) !== currentNotional(parent, getTrades().filter(t => t.id !== recordId))) {
          check.beforeNotional = Number(add.before);
        } else delete check.beforeNotional;
        check.positionExit = addition.patch;
        check.autoEstimates = addition.estimates;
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
      const label = planOnly.checked ? '调整计划已保存' : previous ? '修改已保存' : check.action === 'add' ? '加仓已保存' : '减仓已保存';
      setFeedback(`${parent.asset} · ${label}。`, 'success');
      notifySaved(`${parent.asset} · ${label}`);
      return;
    }
    const isEntry = action.value === 'entry' || action.value === 'reentry';
    const selectedFields = Object.entries(planFields(action.value));
    const prevPlan = previous?.psychology.decisionCheck?.plan || {};
    const plan = Object.fromEntries(selectedFields.map(([name]) => {
      const field = form.elements[name];
      if (field && !field.disabled) return [name, field.value.trim()];
      return [name, isEntry && prevPlan[name] ? prevPlan[name] : ''];
    }));
    const confirmingPlan = timing.value === 'before' && (isEntry
      ? Boolean(judgment.value.trim() && plan.invalidation)
      : selectedFields.length > 0 && selectedFields.every(([name, [, , optional]]) => optional || Boolean(plan[name])));
    if (!asset.value.trim()) {
      setFeedback('请填写「标的」。', 'error');
      asset.focus();
      return;
    }

    if (previous?.psychology.processReview?.archivedAt) {
      setFeedback('这条复盘已归档，可以从「决策对账」的更多操作更正。', 'error');
      return;
    }
    const names = symbols();
    if (!names.length || names.some(name => name.length > 80)) {
      setFeedback('请检查标的，每个名称需为 1 至 80 个字符。', 'error');
      asset.focus();
      return;
    }
    const symbol = names[0];
    const after = timing.value === 'after';
    const canCaptureFactor = shouldCaptureFactorSnapshot({ after, occurred: occurred.value, at });
    const captureSnapshot = sym => {
      if (!canCaptureFactor) return null;
      const match = lookupLiveFactor(sym, { allowDemo: false });
      const timing = lookupLiveTiming(sym);
      const stopVal = parseFloat(plan.stop);
      const timingEval = timing
        ? evaluateEntryTiming(timing, {
          direction: direction.disabled ? '' : direction.value,
          leverage: !leverage.disabled && leverage.value !== '' ? leverage.valueAsNumber : null,
          entryPrice: !entryPrice.disabled && entryPrice.value !== '' ? entryPrice.valueAsNumber : null,
          stopPrice: Number.isFinite(stopVal) && stopVal > 0 ? stopVal : null,
          atr1dPct: match?.coin?.atr14Pct ?? null,
          score1d: match?.coin?.compositeScore ?? null,
        })
        : null;
      return buildFactorSnapshot(match, at, timing, timingEval);
    };
    const factorSnapshot = !previous || previous.asset !== symbol ? captureSnapshot(symbol) : null;
    const {trade, error} = buildEntryDecision(previous, {
      asset: symbol, action: action.value, direction: direction.disabled ? '' : direction.value,
      thought: thought.value.trim(), judgment: judgment.value.trim(), entryMood, mindset,
      investment: investment.disabled || investment.value === '' ? undefined : investment.valueAsNumber,
      leverage: leverage.disabled || leverage.value === '' ? undefined : leverage.valueAsNumber,
      entryPrice: entryPrice.disabled || entryPrice.value === '' ? undefined : entryPrice.valueAsNumber,
      after, closed: alreadyClosed.checked, at, date: after ? eventDate : today(),
      occurred: occurred.value, executedAt: eventTime.toISOString(), confirmingPlan,
      plan, factorSnapshot,
    }, id);
    if (error) {
      setFeedback(error, 'error');
      return;
    }
    const check = trade.psychology.decisionCheck;
    if (batchMode() && (event.submitter === queueEntry || queued.length || names.length > 1)) {
      const entries = names.map((name, index) => {
        const cloned = {...structuredClone(trade), asset: name, id: index ? id() : trade.id};
        if (index > 0) {
          const snap = captureSnapshot(name);
          if (snap) cloned.psychology.decisionCheck.factorSnapshot = snap;
          else delete cloned.psychology.decisionCheck.factorSnapshot;
        }
        return cloned;
      });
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
        notifyInfo('已加入待保存列表（共 ' + batch.length + ' 笔），点击「全部保存」后正式保存');
        asset.focus();
        return;
      }
      if (!(await saveRecord(batch))) return;
      loadRecord(null, 'entry');
      const summary = '已保存 ' + batch.length + ' 笔 · ' + batch.map(t => t.asset).join('、');
      setFeedback(summary, 'success');
      notifySaved(summary);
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
    const savedLabel = confirmingPlan ? '计划已保存' : previous ? '修改已保存' : after ? '开仓记录已保存' : '自检已保存';
    setFeedback(`${symbol} · ${savedLabel}，可以在「决策复盘」回看。`, 'success');
    notifySaved(`${symbol} · ${savedLabel}`);
  });

  async function saveRecord(trade, previous) {
    draftConfirm.textContent = '';
    setFeedback('正在保存…', 'pending');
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
      if (!saved) setFeedback('保存失败，请重试。', 'error');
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
        notes.open = true;
        if (!details.hidden) details.open = true;
        saveDecision.textContent = '保存修改';
      }
    };
    initial();
    restore();
    showFactorPreview();
    if (position) parentField.value = trade.id;
    else saveDecision.textContent = mode === 'edit' ? '保存修改' : '保存为新一笔';
    dialog.querySelector('h2').textContent = trade.asset + ' · ' + (actions[mode] || '修改或补充');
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
  return {open, openBackfill, duplicate, restore, refreshRecord, reset: () => loadRecord(null, 'entry'), refreshParents, refreshSizing: () => updateSizing(false)};
}
