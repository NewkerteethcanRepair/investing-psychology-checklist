import { canRecordExit, exitMethods, hasExecuted, readExpectedPnl, summarizeReconciliationReturns, tradeDirections } from './reconciliationReturns.mjs';
import { biasFieldsMarkup, biasTagsMarkup } from './reviewBiases';
import { exitAdjustmentsMarkup } from './exitAdjustments';
import { exitMethods as exitReviewMethods, legacyExitMethod, legacyExitText } from './exitReview.mjs';
import { changesPosition, listParentTrades, parentTradeId, positionChangeActions, positionRecordDetails } from './positionReviews.mjs';

const moods = {
  unsure: '拿不准', excited: '很兴奋，想马上开', fomo: '怕错过反弹',
  revenge: '止损后想赚回来', loss: '信号到了，但怕亏',
};
const signals = { yes: '已触发', no: '还没触发', unsure: '说不清' };
const risks = { yes: '算过，能接受', over: '超出预算', unsure: '还没算清' };
export const outcomes = { followed: '按计划执行', deviated: '执行有偏离', executed: '已执行 · 无计划可对照', noTrade: '没有执行' };
const actions = { entry: '开仓', reentry: '重新开仓', ...positionChangeActions };
const exitActions = { stop: '改止损', takeProfit: '改止盈' };
export const newBackfillActions = {entry: actions.entry, reentry: actions.reentry, ...exitActions, other: '其他'};
export const legacyExitActions = {stopExit: exitMethods.stopExit, profitExit: exitMethods.profitExit, exit: exitMethods.exit};
export const pnlDirections = { win: '盈利', loss: '亏损', flat: '基本持平' };
const signedFormat = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 8, signDisplay: 'exceptZero'});
const entryFields = {
  support1: ['支持理由一', '哪条预设信号已经出现？'],
  support2: ['支持理由二', '还有什么独立证据支持入场？'],
  against1: ['反对理由一', '最有分量的反向证据是什么？'],
  invalidation: ['反对理由二 · 失效条件', '出现什么可观察的情况，入场逻辑就失效？'],
  stop: ['计划止损', '写下价格或触发条件'],
  riskAtStop: ['触发止损时预计亏多少？', '例如 20 USDT'],
  takeProfit: ['计划止盈', '写下价格或触发条件', true],
  profitAtTake: ['触发止盈时预计赚多少？', '例如 40 USDT', true],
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

function planFieldMarkup(fields) {
  return Object.entries(fields).map(([name, [label, placeholder, optional]]) =>
    `<label class="field${['riskAtStop', 'profitAtTake', 'totalRisk'].includes(name) ? ' expected-pnl-field' : ''}"><span>${label}${optional ? '（选填）' : ''}</span><input name="${name}" maxlength="300" placeholder="${placeholder}"></label>`).join('');
}

export function mountDecisionCheck(host, {getTrades, tradeLabel, esc, id, today, stamp, save}) {
  host.innerHTML = `<form data-decision-check>
    <fieldset class="quick-choice stage-choice"><legend>要记录什么？</legend><div class="quick-options">
      ${Object.entries(actions).map(([key, label]) => `<label><input type="radio" name="action" value="${key}" required> ${label}</label>`).join('')}
    </div></fieldset>
    <div data-entry-instrument class="holding-fields" hidden>
      <label class="field"><span>方向（选填）</span><select name="direction"><option value="">选择方向</option>${Object.values(tradeDirections).map(direction => `<option>${direction}</option>`).join('')}</select></label>
      <label class="field"><span>杠杆倍数（选填）</span><input name="leverage" type="number" min="1" step="any" placeholder="1 表示无杠杆"></label>
    </div>
    <div data-position-parent hidden>
      <label class="field"><span>对应的原交易</span><select name="parentTradeId"></select></label>
      <label class="field"><span data-position-size-label>实际数量 / 比例</span><input name="changeSize" maxlength="80" placeholder="例如 150 USDT 或 25%"></label>
      <label class="field"><span>原因（选填）</span><textarea name="positionReason" rows="1" maxlength="500"></textarea></label>
      <label class="check" data-position-plan><input type="checkbox" name="planOnly"> 只记计划，尚未执行</label>
    </div>
    <div data-decision-context>
    <label class="field"><span>标的</span><input name="asset" required maxlength="80" placeholder="例如 BTC 或 SNDK"></label>
    <label class="field"><span>我为什么突然想行动？</span><textarea name="thought" required rows="2" maxlength="500" placeholder="写下心里的原话。例如，刚止损，看到价格拉起来，怕再错过反弹。"></textarea></label>
    <label class="field"><span>我现在对行情的判断是什么？依据是什么？</span><textarea name="judgment" required rows="2" maxlength="500" placeholder="写下判断和新出现的证据。还没看到新信号，也可以直接写下来。"></textarea></label>
    <p class="holding-guidance">假设上一笔盈亏为零，我还会现在做同一个动作吗？</p>
    </div>
    <div class="quick-options">
      <button type="submit" class="primary" name="saveDecision">保存当下</button>
      <button type="button" class="quiet" data-decision-new hidden>新记一条</button>
    </div>
    <details class="decision-plan" hidden><summary></summary>
      <fieldset class="decision-plan-fields" aria-label="计划检查"><div class="holding-fields"></div></fieldset>
      <button type="button" class="quiet" data-use-judgment hidden>把上面的判断填入支持理由一</button>
      <button type="submit" class="secondary" name="savePlan"></button>
    </details>
    <p role="status" data-saved></p></form>`;
  const form = host.querySelector('form');
  const {asset, action, direction, leverage, thought, judgment, savePlan, saveDecision, parentTradeId: parentField, changeSize, positionReason, planOnly} = form.elements;
  const instrument = form.querySelector('[data-entry-instrument]');
  const parentArea = form.querySelector('[data-position-parent]');
  const context = form.querySelector('[data-decision-context]');
  const planOnlyField = form.querySelector('[data-position-plan]');
  const sizeLabel = form.querySelector('[data-position-size-label]');
  const actionInputs = [...action];
  const details = form.querySelector('details');
  const fields = details.querySelector('.holding-fields');
  const useJudgment = form.querySelector('[data-use-judgment]');
  const newRecord = form.querySelector('[data-decision-new]');
  const feedback = form.querySelector('[data-saved]');
  let recordId = null;
  let renderedAction = '';
  let editingPosition = null;

  function refreshParents(selected = parentField.value) {
    const hasParent = changesPosition(action.value);
    parentArea.hidden = !hasParent;
    parentField.required = hasParent;
    if (!hasParent) {
      parentField.replaceChildren();
      return;
    }
    const parents = listParentTrades(getTrades(), recordId);
    parentField.innerHTML = `<option value="">${parents.length ? '请选择这次操作对应的原交易' : '先记录开仓决策或导入 OKX 仓位'}</option>` +
      parents.map(t => `<option value="${esc(t.id)}">${esc(tradeLabel(t))}</option>`).join('');
    parentField.value = parents.some(t => t.id === selected) ? selected : '';
  }

  function updatePositionFields() {
    const position = changesPosition(action.value);
    const planned = planOnly.checked;
    context.hidden = position;
    for (const field of [asset, thought, judgment]) field.disabled = position;
    planOnlyField.hidden = Boolean(editingPosition);
    changeSize.required = position && !planned && (!editingPosition || Boolean(editingPosition.size));
    sizeLabel.textContent = planned ? '计划数量 / 比例（选填）' : '实际数量 / 比例' + (changeSize.required ? '' : '（选填）');
    saveDecision.textContent = !position ? '保存当下' : planned ? '保存计划' : action.value === 'add' ? '保存加仓' : '保存减仓';
  }

  function updatePlan(plan = {}) {
    renderedAction = action.value;
    const isEntry = renderedAction === 'entry' || renderedAction === 'reentry';
    instrument.hidden = !isEntry;
    direction.disabled = leverage.disabled = !isEntry;
    const selectedFields = planFields(renderedAction);
    details.hidden = !renderedAction || changesPosition(renderedAction);
    savePlan.disabled = details.hidden;
    details.querySelector('summary').textContent = isEntry ? '准备开仓？核对正反理由与风险' : '准备调整？核对原计划与新证据';
    savePlan.textContent = isEntry ? '保存开仓计划' : '保存调整计划';
    useJudgment.hidden = !isEntry;
    fields.innerHTML = planFieldMarkup(selectedFields);
    for (const name of Object.keys(selectedFields)) form.elements[name].value = plan[name] || '';
  }

  function loadRecord(trade, startingAction = '', parentId = '', plan = null) {
    const check = trade?.psychology.decisionCheck;
    recordId = trade?.id || null;
    editingPosition = changesPosition(check?.action) ? positionRecordDetails(trade) : null;
    form.reset();
    asset.value = trade?.asset || '';
    action.value = check?.action || startingAction;
    direction.value = trade?.direction || '';
    leverage.value = check?.leverage ?? '';
    for (const input of actionInputs) input.disabled = Boolean(trade) &&
      (editingPosition ? input.value !== check.action : changesPosition(input.value));
    thought.value = check?.thought || '';
    judgment.value = check?.judgment || '';
    changeSize.value = editingPosition?.size ?? plan?.changeSize ?? '';
    positionReason.value = check?.thought ?? plan?.thought ?? '';
    planOnly.checked = Boolean(editingPosition && editingPosition.state !== 'executed');
    updatePlan(check?.plan);
    refreshParents(check?.parentTradeId || parentId);
    updatePositionFields();
    details.open = Boolean(check?.plan);
    newRecord.hidden = !trade;
    feedback.textContent = '';
    (changesPosition(action.value) ? (parentField.value ? changeSize : parentField) : asset).focus();
  }

  newRecord.addEventListener('click', () => {
    if (!form.dataset.saving) loadRecord();
  });
  useJudgment.addEventListener('click', () => {
    const first = form.elements.support1;
    if (!first.value.trim()) first.value = judgment.value.trim();
    first.focus();
  });
  form.addEventListener('change', event => {
    if (event.target.name === 'action' && action.value !== renderedAction) {
      updatePlan();
      refreshParents();
      updatePositionFields();
    }
    if (event.target === planOnly) updatePositionFields();
  });
  form.addEventListener('input', () => { feedback.textContent = ''; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.saving) return;
    const previous = recordId && getTrades().find(t => t.id === recordId);
    if (recordId && !previous) {
      feedback.textContent = '原记录已找不到。你可以点「新记一条」。';
      return;
    }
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
      const at = stamp();
      const check = {...previous?.psychology.decisionCheck, action: action.value, parentTradeId: parent.id, thought: positionReason.value.trim()};
      check.leverage = parent.psychology?.decisionCheck?.leverage;
      if (planOnly.checked) check.changeSize = size;
      else {
        check.actualSize = size;
        if (!previous) check.executedAt = at;
      }
      const trade = {
        ...(previous || {id: id(), date: today(), status: 'planned', createdAt: at, actions: [], maxRisk: null}),
        asset: parent.asset, direction: parent.direction || '', updatedAt: at,
        psychology: {...previous?.psychology, recordedAt: previous?.psychology.recordedAt || at, decisionCheck: check},
      };
      if (!(await saveRecord(trade, previous))) return;
      loadRecord(trade);
      feedback.textContent = planOnly.checked ? '调整计划已保存。' : (check.action === 'add' ? '加仓已记录。' : '减仓已记录。');
      return;
    }
    const required = [[asset, '标的'], [thought, '行动的触发点'], [judgment, '对行情的判断和依据']];
    const confirmingPlan = event.submitter === savePlan;
    const selectedFields = Object.entries(planFields(action.value));
    if (confirmingPlan) {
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
    const symbol = asset.value.trim();
    const check = {action: action.value, thought: thought.value.trim(), judgment: judgment.value.trim()};
    if (!leverage.disabled && leverage.value !== '') check.leverage = leverage.valueAsNumber;
    const tradeDirection = direction.disabled ? '' : direction.value;
    const subjectChanged = previous && (previous.asset !== symbol || oldCheck.action !== check.action);
    if (subjectChanged && previous.psychology.processReview?.outcome) {
      feedback.textContent = '这条自检已有复盘。要记录其他标的或动作，请点「新记一条」。';
      return;
    }
    const at = stamp();
    const plan = Object.fromEntries(selectedFields.map(([name]) => [name, form.elements[name].value.trim()]));
    if (Object.values(plan).some(Boolean)) {
      const unchanged = oldCheck?.plan && !subjectChanged && oldCheck.thought === check.thought && oldCheck.judgment === check.judgment &&
        (previous.direction || '') === tradeDirection && oldCheck.leverage === check.leverage &&
        Object.keys(plan).every(name => oldCheck.plan[name] === plan[name]);
      check.plan = {...plan, checkedAt: confirmingPlan ? at : (unchanged && oldCheck.plan.checkedAt) || ''};
    }
    const trade = {
      ...(previous || {id: id(), date: today(), status: 'planned', createdAt: at, actions: [], maxRisk: null}),
      asset: symbol, direction: tradeDirection, updatedAt: at,
      psychology: {...previous?.psychology, stage: 'before', recordedAt: previous?.psychology.recordedAt || at,
        decisionBasis: 'unknown', decisionCheck: check},
    };
    if (!(await saveRecord(trade, previous))) return;
    recordId = trade.id;
    for (const input of actionInputs) input.disabled = changesPosition(input.value);
    newRecord.hidden = false;
    feedback.textContent = `${symbol} · ${confirmingPlan ? '计划已保存' : '当时的想法已保存'}，可以在「决策复盘」回看。`;
  });

  async function saveRecord(trade, previous) {
    form.dataset.saving = 'true';
    try {
      const saved = await save(trade, previous || null, {});
      if (!saved) feedback.textContent = '保存失败，请重试。';
      return saved;
    } finally {
      delete form.dataset.saving;
    }
  }

  return {openEdit: loadRecord, openPosition: (parentId, plan) => loadRecord(null, plan?.action || 'add', parentId, plan), reset: () => loadRecord(), refreshParents};
}

export function processSummaryMarkup(trades, from, to) {
  const notes = trades.filter(t => t.psychology?.decisionCheck && !changesPosition(t.psychology.decisionCheck.action) && t.psychology.stage !== 'after' &&
    (!from || t.date >= from) && (!to || t.date <= to));
  if (!notes.length) return '<p class="privacy">所选日期范围内还没有看单自检。</p>';
  const rows = Object.entries({...actions, ...exitActions, ...moods}).map(([key, label]) => {
    const group = notes.filter(({psychology: {decisionCheck}}) => (decisionCheck.action || decisionCheck.mood) === key);
    if (!group.length) return '';
    const counts = Object.keys(outcomes).map(o => group.filter(t => t.psychology.processReview?.outcome === o).length);
    return `<tr><th>${label}</th><td>${group.length}</td>${counts.map(n => `<td>${n}</td>`).join('')}<td>${group.length - counts.reduce((a,b) => a + b, 0)}</td></tr>`;
  }).join('');
  return `<table class="analysis-table"><caption>看单自检与实际执行 · 按自检日期统计</caption><thead><tr><th>想做的动作或旧记录状态</th><th>次数</th>${Object.values(outcomes).map(label => `<th>${label}</th>`).join('')}<th>待复盘</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function checkDetailsMarkup(check, esc) {
  if (!check.action) return `<p>入场信号 · ${esc(signals[check.signal] || '未填')}　止损风险 · ${esc(risks[check.risk] || '未填')}</p>
    ${check.fact ? `<p class="original-plan">${esc(check.fact)}</p>` : ''}`;
  const plan = Object.entries(planFields(check.action)).filter(([name]) =>
    !['riskAtStop', 'profitAtTake', 'totalRisk'].includes(name) && check.plan?.[name]);
  return `<dl class="decision-notes">
      <dt>为什么想行动</dt><dd>${esc(check.thought || '')}</dd>
      <dt>当时的判断与依据</dt><dd>${esc(check.judgment || '')}</dd></dl>
    ${plan.length ? `<details class="decision-plan"><summary>${check.plan.checkedAt ? '当时确认的计划' : '当时记录的计划草稿'}</summary>
      <dl class="decision-notes">${plan.map(([name, [label]]) => `<dt>${label}</dt><dd>${esc(check.plan[name])}</dd>`).join('')}</dl></details>` : ''}`;
}

function expectationStats(notes) {
  const counts = {win: 0, loss: 0, flat: 0};
  for (const {psychology: {processReview}} of notes) {
    const direction = processReview.expectedResult;
    if (Object.hasOwn(counts, direction)) counts[direction]++;
  }
  const {win, loss, flat} = counts;
  return {known: win + loss + flat, wins: win, losses: loss, flats: flat};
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

function expectedPnlMarkup(check, review, esc) {
  const plan = check.plan || {};
  const estimates = [
    ['预计亏损 · 触发止损', plan.riskAtStop, 'negative'],
    ['预计盈利 · 触发止盈', plan.profitAtTake, 'positive'],
    ['调整后预计止损亏损', plan.totalRisk, 'negative'],
  ];
  const amount = readExpectedPnl(review);
  if (amount !== null || review.expectedResult || review.expectedAmount) {
    estimates.push(['初次预期盈亏', expectationText(review), amount === null
      ? ({win: 'positive', loss: 'negative'})[review.expectedResult] || '' : pnlClass(amount)]);
  }
  const rows = estimates.filter(([, value]) => value).map(([label, value, color]) =>
    `<div><dt>${label}</dt><dd class="${color}">${esc(value)}</dd></div>`).join('');
  return rows ? `<dl class="expected-pnl-summary">${rows}</dl>` : '';
}

export function reviewReconciliationMarkup(trades, from, to, esc, editingId = '', positionRecords = () => '') {
  const notes = trades.filter(t => t.psychology?.decisionCheck && !changesPosition(t.psychology.decisionCheck.action) && (!from || t.date >= from) && (!to || t.date <= to));
  const reviewed = notes.filter(t => t.psychology.processReview?.outcome);
  const followed = reviewed.filter(t => t.psychology.processReview.outcome === 'followed');
  const deviated = reviewed.filter(t => t.psychology.processReview.outcome === 'deviated');
  const noPlan = reviewed.filter(t => t.psychology.processReview.outcome === 'executed');
  const noTrade = reviewed.filter(t => t.psychology.processReview.outcome === 'noTrade');
  const comparable = followed.length + deviated.length;
  const tradeReviews = reviewed.filter(t => hasExecuted(t.psychology.processReview.outcome) && !parentTradeId(t))
    .map(t => t.psychology.processReview);
  const returns = summarizeReconciliationReturns(tradeReviews);
  const actualAmounts = tradeReviews.map(review => review.actualPnl).filter(Number.isFinite);
  const actualNet = actualAmounts.reduce((total, amount) => total + amount, 0);
  const expectationRow = (label, group) => {
    const {known, wins, losses, flats} = expectationStats(group);
    return `<tr><th scope="row">${label}</th><td>${group.length}</td><td>${known}</td><td>${wins} / ${losses} / ${flats}</td></tr>`;
  };
  const archived = notes.filter(t => t.psychology.processReview?.archivedAt).sort((a, b) =>
    (b.psychology.processReview.archivedAt || '').localeCompare(a.psychology.processReview.archivedAt || '') ||
    (b.date || '').localeCompare(a.date || ''));
  const archivedCards = archived.map(t => decisionReviewMarkup(t, esc, positionRecords(t), false, t.id === editingId)).join('');
  return `<div class="analysis-metrics">
    <div class="metric"><div class="metric-label">已复盘</div><div class="metric-value">${reviewed.length}</div><div class="metric-sub">待复盘 ${notes.length - reviewed.length} 次</div></div>
    <div class="metric"><div class="metric-label">按计划执行率</div><div class="metric-value">${comparable ? Math.round(followed.length / comparable * 100) + '%' : '—'}</div><div class="metric-sub">按计划 ${followed.length} / 有计划可对照 ${comparable}</div></div>
    <div class="metric"><div class="metric-label">执行偏离</div><div class="metric-value">${deviated.length}</div><div class="metric-sub">最后没有执行 ${noTrade.length} 次</div></div>
    <div class="metric reconciliation-return"><div class="metric-label">对账收益 · 最终实际</div><div id="reconciliation-return" class="metric-value compact-value ${pnlClass(actualNet)}">${actualAmounts.length ? `${signedFormat.format(actualNet)} USD` : '—'}</div>
    <div class="metric-sub">整笔实际金额覆盖 ${actualAmounts.length} / ${tradeReviews.length} 笔</div>
    ${returns.included ? `<div class="reconciliation-estimate">单值预期净额 ${signedFormat.format(returns.net)} USD（${returns.included} / ${tradeReviews.length} 笔）</div>` : ''}</div></div>
    ${notes.length
      ? `<table class="analysis-table expectation-table"><caption>实际行动与单值盈亏预期</caption><thead><tr><th scope="col">实际行动</th><th scope="col">次数</th><th scope="col">已填单值预期</th><th scope="col">预期盈 / 亏 / 平</th></tr></thead><tbody>${expectationRow(outcomes.followed, followed)}${expectationRow(outcomes.deviated, deviated)}${noPlan.length ? expectationRow(outcomes.executed, noPlan) : ''}${expectationRow(outcomes.noTrade, noTrade)}</tbody></table>`
      : '<div class="empty"><strong>所选日期内没有决策记录</strong></div>'}
    <div class="analysis-heading"><h3>已归档复盘</h3><span class="tag">${archived.length} 条</span></div>
    ${archivedCards || '<div class="empty"><strong>还没有已归档复盘</strong>保存复盘后点击「归档复盘」，记录会移到这里并锁定。</div>'}`;
}

function reviewFieldsMarkup(review, esc) {
  return `<label class="field"><span>实际行动</span><select name="outcome" required><option value="">选择实际行动</option>${Object.entries(outcomes).map(([key, label]) => `<option value="${key}" ${review.outcome === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
    <label class="field"><span>备注（选填）</span><textarea name="lesson" rows="1" maxlength="400" placeholder="下次想改的一件事">${esc(review.lesson || '')}</textarea></label>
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
    ${size ? `<span>${esc(size)}</span>` : ''}<time>${esc(date)}</time></div>
    ${check.thought ? `<p>${esc(check.thought)}</p>` : ''}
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
    <label class="field"><span>原因（选填）</span><textarea name="reason" rows="1" maxlength="500">${esc(trade.psychology.decisionCheck.thought || '')}</textarea></label>
    <div class="position-record-actions"><button type="submit" class="primary">保存修改</button><button type="button" class="quiet" data-action="cancel-position-edit">取消</button></div>
  </form>`;
}

export function decisionReviewMarkup(trade, esc, positionReviews = '', missingParent = false, specialEditing = false) {
  const p = trade.psychology, check = p.decisionCheck, review = p.processReview || {};
  if (changesPosition(check.action)) return positionRecordMarkup(trade, esc, missingParent);
  const isBackfill = p.stage === 'after';
  const archived = Boolean(review.archivedAt);
  const locked = archived && !specialEditing;
  const legacyExit = Object.hasOwn(legacyExitActions, check.action);
  const action = legacyExit ? '平仓' : newBackfillActions[check.action] || check.action;
  const tag = isBackfill ? '事后补录 · ' + esc(action) : check.action ? '想做 · ' + esc(action) : '开单前 · ' + esc(moods[check.mood] || '状态未填');
  const exitRecord = p.exitReview || {};
  const exitMethod = Object.hasOwn(exitReviewMethods, exitRecord.method) ? exitReviewMethods[exitRecord.method] : '';
  const previousMethod = legacyExitMethod(trade);
  const previousDetails = legacyExitText(exitRecord);
  const showExit = archived && review.outcome !== 'noTrade' &&
    (canRecordExit(trade) || exitMethod || previousMethod || Number.isFinite(review.actualPnl) || Number.isFinite(review.actualReturnPct));
  const exitNotes = showExit ? `${exitRecord.note ? `<p class="backfill-note"><strong>退出备注</strong><br>${esc(exitRecord.note)}</p>` : ''}
    ${previousDetails || (exitMethod && previousMethod) ? `<details><summary>查看旧退出明细</summary><p>${esc([exitMethod ? previousMethod : '', previousDetails].filter(Boolean).join(' · '))}</p></details>` : ''}` : '';
  const summary = `<dl class="backfill-summary">
    <div><dt>发生日期</dt><dd>${esc(trade.date)}</dd></div>
    <div><dt>执行情况</dt><dd>${esc(outcomes[review.outcome] || '未填写')}</dd></div>
    ${showExit ? `<div><dt>退出方式</dt><dd>${esc(exitMethod || previousMethod || '未记录')}</dd></div>
    <div><dt>最终实际净盈亏</dt><dd>${actualResultMarkup(review)}</dd></div>` : ''}
  </dl>${exitNotes}${review.recentEvent ? `<p class="backfill-note"><strong>近期事件</strong><br>${esc(review.recentEvent)}</p>` : ''}${review.lesson ? `<p class="backfill-note"><strong>备注</strong><br>${esc(review.lesson)}</p>` : ''}`;
  const archiveButton = !archived && review.outcome ? '<button type="button" data-action="archive-review" class="secondary review-archive">归档复盘</button>' : '';
  const editor = isBackfill
    ? '<button type="button" data-action="edit-decision-backfill" class="secondary">编辑补录</button>'
    : `<details class="process-review-editor">
      <summary>${review.outcome ? '编辑复盘' : '填写复盘'} <small class="review-unsaved">未保存</small></summary>
      <form class="form-grid process-review-form" data-process-review="${esc(trade.id)}">
      ${reviewFieldsMarkup(review, esc)}
      <div class="field full review-save-actions"><button type="submit" class="primary">${specialEditing ? '保存特殊修改' : '保存复盘'}</button></div>
      </form></details>`;
  const editPlan = !isBackfill && !specialEditing && Object.hasOwn(actions, check.action)
    ? '<button type="button" data-action="edit-decision-check" class="quiet">查看或补计划</button>' : '';
  return `<article class="panel trade-card ${archived ? 'archived-review' : ''}" data-id="${esc(trade.id)}"><div class="trade-name"><h3>${esc(trade.asset)}</h3>
    <span class="tag">${tag}</span>${trade.direction ? `<span class="tag">${esc(trade.direction)}</span>` : ''}
    ${Number.isFinite(check.leverage) ? `<span class="tag">${esc(check.leverage)}× 杠杆</span>` : ''}
    <span class="badge">${archived ? '已归档' : review.outcome ? '已复盘' : '待复盘'}</span></div>
    ${expectedPnlMarkup(check, review, esc)}
    ${isBackfill || locked || review.outcome ? summary : ''}
    ${!isBackfill ? `<p class="trade-date">${esc(new Date(p.recordedAt || trade.createdAt).toLocaleString('zh-CN', {hour12:false}))}</p>${checkDetailsMarkup(check, esc)}` : ''}
    ${archived && Object.hasOwn(pnlDirections, review.result) ? `<p class="privacy">此前手填的实际结果 · ${pnlDirections[review.result]}</p>` : ''}
    ${biasTagsMarkup(review.biasTags, esc)}
    ${exitAdjustmentsMarkup(trade, esc, locked)}
    ${locked ? '<details class="archive-corrections"><summary>更多操作</summary><button type="button" data-action="edit-archived-review" class="quiet">更正归档记录</button></details>'
      : `${specialEditing ? '<p class="archive-notice">归档更正仅用于修正记录错误。保存后继续归档。</p>' : ''}<div class="review-card-actions">${editor}${archiveButton}</div>${editPlan}
        ${specialEditing ? `${canRecordExit(trade) ? '<button type="button" data-action="edit-archived-exit" class="quiet">更正退出结果</button>' : ''}<button type="button" data-action="cancel-archived-edit" class="quiet">退出更正</button>` : ''}`}
    ${positionReviews}
    ${locked ? '' : specialEditing ? '<details class="archive-corrections"><summary>删除选项</summary><button type="button" data-action="delete" class="quiet">删除这条判断</button></details>' : '<div class="trade-card-delete"><button type="button" data-action="delete" class="danger">删除这条判断</button></div>'}</article>`;
}
