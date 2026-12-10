import { canRecordExit, exitMethods, hasExecuted, readExpectedPnl, summarizeReconciliationReturns, tradeDirections } from './reconciliationReturns.mjs';
import { confirmCancel, confirmSave } from './journalDialogs';
import { biasFieldsMarkup, biasTagsMarkup } from './reviewBiases';
import { exitAdjustmentsMarkup } from './exitAdjustments';
import { changesPosition, listParentTrades, parentTradeId, positionChangeActions } from './positionReviews.mjs';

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
export const backfillActions = {...newBackfillActions, ...legacyExitActions, ...positionChangeActions};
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
  if (action === 'add' || action === 'stop') return adjustmentFields;
  if (action === 'takeProfit' || action === 'reduce') {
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
    <label class="field"><span>标的</span><input name="asset" required maxlength="80" placeholder="例如 BTC 或 SNDK"></label>
    <fieldset class="quick-choice stage-choice"><legend>我想做什么？</legend><div class="quick-options">
      ${Object.entries(actions).map(([key, label]) => `<label><input type="radio" name="action" value="${key}" required> ${label}</label>`).join('')}
    </div></fieldset>
    <div data-entry-instrument class="holding-fields" hidden>
      <label class="field"><span>方向（选填）</span><select name="direction"><option value="">选择方向</option>${Object.values(tradeDirections).map(direction => `<option>${direction}</option>`).join('')}</select></label>
      <label class="field"><span>杠杆倍数（选填）</span><input name="leverage" type="number" min="1" step="any" placeholder="1 表示无杠杆"></label>
    </div>
    <div data-position-parent hidden>
      <label class="field"><span>对应的原交易</span><select name="parentTradeId"></select></label>
      <label class="field"><span>计划调整数量 / 比例（选填）</span><input name="changeSize" maxlength="80" placeholder="例如减当前仓位的 50%"></label>
    </div>
    <label class="field"><span>我为什么突然想行动？</span><textarea name="thought" required rows="2" maxlength="500" placeholder="写下心里的原话。例如，刚止损，看到价格拉起来，怕再错过反弹。"></textarea></label>
    <label class="field"><span>我现在对行情的判断是什么？依据是什么？</span><textarea name="judgment" required rows="2" maxlength="500" placeholder="写下判断和新出现的证据。还没看到新信号，也可以直接写下来。"></textarea></label>
    <p class="holding-guidance">假设上一笔盈亏为零，我还会现在做同一个动作吗？</p>
    <div class="quick-options">
      <button type="submit" class="primary">保存当下</button>
      <button type="button" class="quiet" data-decision-new hidden>新记一条</button>
    </div>
    <details class="decision-plan" hidden><summary></summary>
      <fieldset class="decision-plan-fields" aria-label="计划检查"><div class="holding-fields"></div></fieldset>
      <button type="button" class="quiet" data-use-judgment hidden>把上面的判断填入支持理由一</button>
      <button type="submit" class="secondary" name="savePlan"></button>
    </details>
    <p role="status" data-saved></p></form>`;
  const form = host.querySelector('form');
  const {asset, action, direction, leverage, thought, judgment, savePlan, parentTradeId: parentField, changeSize} = form.elements;
  const instrument = form.querySelector('[data-entry-instrument]');
  const parentArea = form.querySelector('[data-position-parent]');
  const details = form.querySelector('details');
  const fields = details.querySelector('.holding-fields');
  const useJudgment = form.querySelector('[data-use-judgment]');
  const newRecord = form.querySelector('[data-decision-new]');
  const feedback = form.querySelector('[data-saved]');
  let recordId = null;
  let renderedAction = '';

  function refreshParents(selected = parentField.value) {
    const hasParent = changesPosition(action.value);
    parentArea.hidden = !hasParent;
    parentField.required = hasParent;
    asset.readOnly = hasParent;
    if (!hasParent) {
      parentField.replaceChildren();
      return;
    }
    const parents = listParentTrades(getTrades(), recordId);
    parentField.innerHTML = `<option value="">${parents.length ? '请选择这次操作对应的原交易' : '先记录开仓决策或导入 OKX 仓位'}</option>` +
      parents.map(t => `<option value="${esc(t.id)}">${esc(tradeLabel(t))}</option>`).join('');
    parentField.value = parents.some(t => t.id === selected) ? selected : '';
    const parent = parents.find(t => t.id === parentField.value);
    if (parent) asset.value = parent.asset;
  }

  function updatePlan(plan = {}) {
    renderedAction = action.value;
    const isEntry = renderedAction === 'entry' || renderedAction === 'reentry';
    instrument.hidden = !isEntry;
    direction.disabled = leverage.disabled = !isEntry;
    const selectedFields = planFields(renderedAction);
    details.hidden = !renderedAction;
    details.querySelector('summary').textContent = isEntry ? '准备开仓？核对正反理由与风险' : '准备调整？核对原计划与新证据';
    savePlan.textContent = isEntry ? '保存开仓计划' : '保存调整计划';
    useJudgment.hidden = !isEntry;
    fields.innerHTML = planFieldMarkup(selectedFields);
    for (const name of Object.keys(selectedFields)) form.elements[name].value = plan[name] || '';
  }

  function loadRecord(trade) {
    const check = trade?.psychology.decisionCheck;
    recordId = trade?.id || null;
    form.reset();
    asset.value = trade?.asset || '';
    action.value = check?.action || '';
    direction.value = trade?.direction || '';
    leverage.value = check?.leverage ?? '';
    thought.value = check?.thought || '';
    judgment.value = check?.judgment || '';
    changeSize.value = check?.changeSize || '';
    updatePlan(check?.plan);
    refreshParents(check?.parentTradeId || '');
    details.open = Boolean(check?.plan);
    newRecord.hidden = !trade;
    feedback.textContent = '';
    asset.focus();
  }

  newRecord.addEventListener('click', async () => { if (await confirmCancel()) loadRecord(); });
  useJudgment.addEventListener('click', () => {
    const first = form.elements.support1;
    if (!first.value.trim()) first.value = judgment.value.trim();
    first.focus();
  });
  form.addEventListener('change', event => {
    if (event.target.name === 'action' && action.value !== renderedAction) {
      updatePlan();
      refreshParents();
    }
    if (event.target === parentField) refreshParents();
  });
  form.addEventListener('input', () => { feedback.textContent = ''; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.saving) return;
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

    const previous = recordId && getTrades().find(t => t.id === recordId);
    if (recordId && !previous) {
      feedback.textContent = '原记录已找不到。你可以点「新记一条」。';
      return;
    }
    if (previous?.psychology.processReview?.archivedAt) {
      feedback.textContent = '这条复盘已归档，可以从「决策对账」的更多操作更正。';
      return;
    }
    const oldCheck = previous?.psychology.decisionCheck;
    const parent = changesPosition(action.value) ? listParentTrades(getTrades(), recordId).find(t => t.id === parentField.value) : null;
    if (changesPosition(action.value) && !parent) {
      feedback.textContent = '请选择对应的原交易。';
      return;
    }
    const symbol = parent?.asset || asset.value.trim();
    const check = {action: action.value, thought: thought.value.trim(), judgment: judgment.value.trim()};
    if (parent) Object.assign(check, {parentTradeId: parent.id, changeSize: changeSize.value.trim(), leverage: parent.psychology?.decisionCheck?.leverage});
    else if (leverage.value !== '') check.leverage = leverage.valueAsNumber;
    const tradeDirection = parent ? parent.direction || '' : direction.value;
    const subjectChanged = previous && (previous.asset !== symbol || oldCheck.action !== check.action);
    if (subjectChanged && previous.psychology.processReview?.outcome && !(parent && oldCheck.action === check.action)) {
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
    form.dataset.saving = 'true';
    try {
      if (!(await confirmSave(form))) return;
      if (!(await save(trade, previous || null, {}))) { feedback.textContent = '保存失败，请重试。'; return; }
    } finally {
      delete form.dataset.saving;
    }
    recordId = trade.id;
    newRecord.hidden = false;
    feedback.textContent = `${symbol} · ${confirmingPlan ? '计划已保存' : '当时的想法已保存'}，可以在「决策复盘」回看。`;
  });
  return {openEdit: loadRecord, reset: () => loadRecord(), refreshParents};
}

export function processSummaryMarkup(trades, from, to) {
  const notes = trades.filter(t => t.psychology?.decisionCheck && t.psychology.stage !== 'after' &&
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

export function reviewReconciliationMarkup(trades, from, to, esc, editingId = '') {
  const notes = trades.filter(t => t.psychology?.decisionCheck && (!from || t.date >= from) && (!to || t.date <= to));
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
  const archivedCards = archived.map(t => decisionReviewMarkup(t, esc, '', false, t.id === editingId)).join('');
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

export function decisionReviewMarkup(trade, esc, positionReviews = '', missingParent = false, specialEditing = false) {
  const p = trade.psychology, check = p.decisionCheck, review = p.processReview || {};
  const isBackfill = p.stage === 'after';
  const archived = Boolean(review.archivedAt);
  const locked = archived && !specialEditing;
  const legacyExit = Object.hasOwn(legacyExitActions, check.action);
  const action = legacyExit ? '平仓' : backfillActions[check.action] || check.action;
  const tag = isBackfill ? '事后补录 · ' + esc(action) : check.action ? '想做 · ' + esc(action) : '开单前 · ' + esc(moods[check.mood] || '状态未填');
  const exitMethod = review.exitMethod ?? (legacyExit ? check.action : '');
  const showExit = archived && review.outcome !== 'noTrade' &&
    (canRecordExit(trade) || exitMethod || Number.isFinite(review.actualPnl) || Number.isFinite(review.actualReturnPct));
  const summary = `<dl class="backfill-summary">
    <div><dt>发生日期</dt><dd>${esc(trade.date)}</dd></div>
    <div><dt>执行情况</dt><dd>${esc(outcomes[review.outcome] || '未填写')}</dd></div>
    ${showExit ? `<div><dt>退出方式</dt><dd>${Object.hasOwn(exitMethods, exitMethod) ? exitMethods[exitMethod] : '未记录'}</dd></div>
    <div><dt>最终实际净盈亏</dt><dd>${actualResultMarkup(review)}</dd></div>` : ''}
  </dl>${review.recentEvent ? `<p class="backfill-note"><strong>近期事件</strong><br>${esc(review.recentEvent)}</p>` : ''}${review.lesson ? `<p class="backfill-note"><strong>备注</strong><br>${esc(review.lesson)}</p>` : ''}`;
  const archiveButton = !archived && review.outcome ? '<button type="button" data-action="archive-review" class="secondary review-archive">归档复盘</button>' : '';
  const editor = isBackfill
    ? '<button type="button" data-action="edit-decision-backfill" class="secondary">编辑补录</button>'
    : `<details class="process-review-editor"${specialEditing ? ' open' : ''}>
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
    ${check.changeSize ? `<p class="privacy">${isBackfill ? '本次调整' : '计划调整'} · ${esc(check.changeSize)}</p>` : ''}
    ${missingParent && !isBackfill ? '<p class="privacy">可在「查看或补计划」里关联原交易。</p>' : ''}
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
