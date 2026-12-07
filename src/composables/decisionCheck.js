import { tradeResult } from './journalAnalysis.mjs';

const moods = {
  unsure: '拿不准', excited: '很兴奋，想马上开', fomo: '怕错过反弹',
  revenge: '止损后想赚回来', loss: '信号到了，但怕亏',
};
const signals = { yes: '已触发', no: '还没触发', unsure: '说不清' };
const risks = { yes: '算过，能接受', over: '超出预算', unsure: '还没算清' };
const legacyOutcomes = { followed: '按计划开仓', deviated: '开了仓，执行有偏离', noTrade: '最后没有开仓' };
const outcomes = { followed: '按计划执行', deviated: '执行了，有偏离', noTrade: '最后没有执行' };
const actions = { entry: '开仓', reentry: '重新开仓', add: '加仓', stop: '改止损', takeProfit: '改止盈' };
const reviewResults = { win: '盈利', loss: '亏损', flat: '基本持平' };
const entryFields = {
  support1: ['支持理由一', '哪条预设信号已经出现？'],
  support2: ['支持理由二', '还有什么独立证据支持入场？'],
  against1: ['反对理由一', '最有分量的反向证据是什么？'],
  invalidation: ['反对理由二 · 失效条件', '出现什么可观察的情况，入场逻辑就失效？'],
  stop: ['计划止损', '写下价格或触发条件'],
  riskAtStop: ['触发止损时预计亏多少？', '例如 20 USDT'],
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
  if (action === 'takeProfit') {
    const {original, proposed, evidence} = adjustmentFields;
    return {original, proposed, evidence};
  }
  return {};
}

function planFieldMarkup(fields) {
  return Object.entries(fields).map(([name, [label, placeholder]]) =>
    `<label class="field"><span>${label}</span><input name="${name}" maxlength="300" placeholder="${placeholder}"></label>`).join('');
}

export function mountDecisionCheck(host, {getTrades, id, today, stamp, save}) {
  host.innerHTML = `<form data-decision-check>
    <label class="field"><span>标的</span><input name="asset" required maxlength="80" placeholder="例如 BTC 或 SNDK"></label>
    <fieldset class="quick-choice stage-choice"><legend>我想做什么？</legend><div class="quick-options">
      ${Object.entries(actions).map(([key, label]) => `<label><input type="radio" name="action" value="${key}" required> ${label}</label>`).join('')}
    </div></fieldset>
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
  const {asset, action, thought, judgment, savePlan} = form.elements;
  const details = form.querySelector('details');
  const fields = details.querySelector('.holding-fields');
  const useJudgment = form.querySelector('[data-use-judgment]');
  const newRecord = form.querySelector('[data-decision-new]');
  const feedback = form.querySelector('[data-saved]');
  let recordId = null;
  let renderedAction = '';

  function updatePlan(plan = {}) {
    renderedAction = action.value;
    const isEntry = renderedAction === 'entry' || renderedAction === 'reentry';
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
    thought.value = check?.thought || '';
    judgment.value = check?.judgment || '';
    updatePlan(check?.plan);
    details.open = Boolean(check?.plan);
    newRecord.hidden = !trade;
    feedback.textContent = '';
    asset.focus();
  }

  newRecord.addEventListener('click', () => loadRecord());
  useJudgment.addEventListener('click', () => {
    const first = form.elements.support1;
    if (!first.value.trim()) first.value = judgment.value.trim();
    first.focus();
  });
  form.addEventListener('change', event => {
    if (event.target.name === 'action' && action.value !== renderedAction) updatePlan();
  });
  form.addEventListener('input', () => { feedback.textContent = ''; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const required = [[asset, '标的'], [thought, '行动的触发点'], [judgment, '对行情的判断和依据']];
    const confirmingPlan = event.submitter === savePlan;
    const selectedFields = Object.entries(planFields(action.value));
    if (confirmingPlan) required.push(...selectedFields.map(([name, [label]]) => [form.elements[name], label]));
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
    const oldCheck = previous?.psychology.decisionCheck;
    const symbol = asset.value.trim();
    const check = {action: action.value, thought: thought.value.trim(), judgment: judgment.value.trim()};
    const subjectChanged = previous && (previous.asset !== symbol || oldCheck.action !== check.action);
    if (subjectChanged && previous.psychology.processReview?.outcome) {
      feedback.textContent = '这条自检已有复盘。要记录其他标的或动作，请点「新记一条」。';
      return;
    }
    const at = stamp();
    const plan = Object.fromEntries(selectedFields.map(([name]) => [name, form.elements[name].value.trim()]));
    if (Object.values(plan).some(Boolean)) {
      const unchanged = oldCheck?.plan && !subjectChanged && oldCheck.thought === check.thought && oldCheck.judgment === check.judgment &&
        Object.keys(plan).every(name => oldCheck.plan[name] === plan[name]);
      check.plan = {...plan, checkedAt: confirmingPlan ? at : (unchanged && oldCheck.plan.checkedAt) || ''};
    }
    const trade = {
      ...(previous || {id: id(), date: today(), status: 'planned', createdAt: at, actions: [], maxRisk: null}),
      asset: symbol, updatedAt: at,
      psychology: {...previous?.psychology, stage: 'before', recordedAt: previous?.psychology.recordedAt || at,
        decisionBasis: 'unknown', decisionCheck: check},
    };
    if (!save(trade, previous || null, {})) { feedback.textContent = '保存失败，请重试。'; return; }
    recordId = trade.id;
    newRecord.hidden = false;
    feedback.textContent = `${symbol} · ${confirmingPlan ? '计划已保存' : '当时的想法已保存'}，可以在「决策复盘」回看。`;
  });
  return {openEdit: loadRecord};
}

function sameAsset(left, right) {
  const normalize = value => String(value || '').trim().toUpperCase().replaceAll('/', '-');
  const a = normalize(left), b = normalize(right);
  const pair = b.replace(/-(SWAP|FUTURES)$/, '');
  return a === b || a === pair || a === pair.replaceAll('-', '') || a === b.split('-')[0];
}

export function processSummaryMarkup(trades, from, to) {
  const notes = trades.filter(t => t.psychology?.decisionCheck && (!from || t.date >= from) && (!to || t.date <= to));
  if (!notes.length) return '<p class="privacy">所选日期范围内还没有看单自检。</p>';
  const rows = Object.entries({...actions, ...moods}).map(([key, label]) => {
    const group = notes.filter(({psychology: {decisionCheck}}) => (decisionCheck.action || decisionCheck.mood) === key);
    if (!group.length) return '';
    const counts = Object.keys(outcomes).map(o => group.filter(t => t.psychology.processReview?.outcome === o).length);
    return `<tr><th>${label}</th><td>${group.length}</td>${counts.map(n => `<td>${n}</td>`).join('')}<td>${group.length - counts.reduce((a,b) => a + b, 0)}</td></tr>`;
  }).join('');
  return `<table class="analysis-table"><caption>看单自检与实际执行 · 按自检日期统计</caption><thead><tr><th>想做的动作或旧记录状态</th><th>次数</th><th>按计划执行</th><th>执行有偏离</th><th>没有执行</th><th>待复盘</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function checkDetailsMarkup(check, esc) {
  if (!check.action) return `<p>入场信号 · ${esc(signals[check.signal] || '未填')}　止损风险 · ${esc(risks[check.risk] || '未填')}</p>
    ${check.fact ? `<p class="original-plan">${esc(check.fact)}</p>` : ''}`;
  const plan = Object.entries(planFields(check.action)).filter(([name]) => check.plan?.[name]);
  return `<dl class="decision-notes">
      <dt>为什么想行动</dt><dd>${esc(check.thought || '')}</dd>
      <dt>当时的判断与依据</dt><dd>${esc(check.judgment || '')}</dd></dl>
    ${plan.length ? `<details class="decision-plan"><summary>${check.plan.checkedAt ? '当时确认的计划' : '当时记录的计划草稿'}</summary>
      <dl class="decision-notes">${plan.map(([name, [label]]) => `<dt>${label}</dt><dd>${esc(check.plan[name])}</dd>`).join('')}</dl></details>` : ''}`;
}

function reconciliationResult(trade, trades) {
  const review = trade.psychology.processReview || {};
  const linked = trades.find(t => t.id === review.executionId);
  const linkedResult = linked && linked.status === 'closed' ? tradeResult(linked) : null;
  if (linkedResult?.known) {
    const key = linkedResult.pnl > 0 ? 'win' : linkedResult.pnl < 0 ? 'loss' : 'flat';
    return {key, label: reviewResults[key], pnl: linkedResult.pnl, currency: linkedResult.currency};
  }
  return {key: review.result || '', label: reviewResults[review.result] || '还不知道', pnl: null};
}

function reconciliationStats(notes, trades) {
  const stats = {known: 0, wins: 0, losses: 0, flats: 0, currencies: {}};
  for (const note of notes) {
    const result = reconciliationResult(note, trades);
    if (!result.key) continue;
    stats.known++;
    if (result.key === 'win') stats.wins++;
    else if (result.key === 'loss') stats.losses++;
    else stats.flats++;
    if (result.pnl !== null) {
      const entry = stats.currencies[result.currency] ||= {net: 0, count: 0};
      entry.net += result.pnl;
      entry.count++;
    }
  }
  return stats;
}

function reconciliationNet(stats, esc) {
  const entries = Object.entries(stats.currencies);
  if (!entries.length) return '—';
  return entries.map(([currency, {net, count}]) =>
    `${net > 0 ? '+' : ''}${net.toLocaleString('zh-CN', {maximumFractionDigits: 8})} ${esc(currency)}${count < stats.known ? ` · 仅 ${count} 笔关联仓位` : ''}`).join('<br>');
}

export function reviewReconciliationMarkup(trades, from, to, esc) {
  const notes = trades.filter(t => t.psychology?.decisionCheck && (!from || t.date >= from) && (!to || t.date <= to));
  if (!notes.length) return '<div class="empty"><strong>还没有可对账的决策</strong>保存看单自检后，回来选择实际行动和结果。</div>';
  const reviewed = notes.filter(t => t.psychology.processReview?.outcome);
  const followed = reviewed.filter(t => t.psychology.processReview.outcome === 'followed');
  const deviated = reviewed.filter(t => t.psychology.processReview.outcome === 'deviated');
  const noTrade = reviewed.filter(t => t.psychology.processReview.outcome === 'noTrade');
  const executed = followed.length + deviated.length;
  const followedStats = reconciliationStats(followed, trades);
  const deviatedStats = reconciliationStats(deviated, trades);
  let conclusion = `已有 ${reviewed.length} 次复盘，先如实对账；满 10 次后再归纳模式。`;
  if (reviewed.length >= 10) {
    if (followedStats.known && deviatedStats.known) {
      const followedLossRate = Math.round(followedStats.losses / followedStats.known * 100);
      const deviatedLossRate = Math.round(deviatedStats.losses / deviatedStats.known * 100);
      conclusion = deviatedLossRate > followedLossRate
        ? `这批记录里，执行偏离后的亏损占比更高（${deviatedLossRate}% vs ${followedLossRate}%）。先减少偏离，不急着归因到某种心理。`
        : '目前「按计划」与「有偏离」的结果差异不明显，继续积累样本。';
    } else {
      conclusion = '执行数据已够初步观察，但结果还不完整。关联已平仓仓位或补选盈亏后再比较。';
    }
  }
  const resultRow = (label, count, stats) => `<tr><th scope="row">${label}</th><td>${count}</td><td>${stats.known}</td><td>${stats.wins} / ${stats.losses} / ${stats.flats}</td><td>${reconciliationNet(stats, esc)}</td></tr>`;
  const recentDeviations = [...deviated].sort((a, b) =>
    (b.psychology.processReview.at || b.psychology.recordedAt || '').localeCompare(a.psychology.processReview.at || a.psychology.recordedAt || '')).slice(0, 5);
  const deviationRows = recentDeviations.map(t => {
    const check = t.psychology.decisionCheck;
    const action = check.action ? actions[check.action] || check.action : moods[check.mood] || '开单前状态';
    return `<tr><td>${esc((t.psychology.processReview.at || t.date || '').slice(0, 10))}</td><th scope="row">${esc(t.asset)} · ${esc(action)}</th><td>${esc(reconciliationResult(t, trades).label)}</td></tr>`;
  }).join('');
  return `<div class="analysis-metrics">
    <div class="metric"><div class="metric-label">已复盘</div><div class="metric-value">${reviewed.length}</div><div class="metric-sub">待复盘 ${notes.length - reviewed.length} 次</div></div>
    <div class="metric"><div class="metric-label">按计划执行率</div><div class="metric-value">${executed ? Math.round(followed.length / executed * 100) + '%' : '—'}</div><div class="metric-sub">按计划 ${followed.length} / 实际有执行 ${executed}</div></div>
    <div class="metric"><div class="metric-label">执行偏离</div><div class="metric-value">${deviated.length}</div><div class="metric-sub">最后没有执行 ${noTrade.length} 次</div></div></div>
    <p class="notice">${conclusion} 这里只描述这批记录，不用小样本推断能力。</p>
    <table class="analysis-table"><caption>计划与实际行动的结果对照</caption><thead><tr><th scope="col">实际行动</th><th scope="col">次数</th><th scope="col">已有结果</th><th scope="col">盈 / 亏 / 平</th><th scope="col">关联仓位净盈亏</th></tr></thead><tbody>${resultRow('按计划执行', followed.length, followedStats)}${resultRow('执行有偏离', deviated.length, deviatedStats)}</tbody></table>
    <p class="psych-intro">盈亏次数包含手选结果；金额只汇总已关联且有完整平仓盈亏的仓位，两种数据不混算。</p>
    ${deviationRows ? `<h3 class="analysis-heading">最近的执行偏离</h3><div class="table-scroll"><table class="analysis-table"><thead><tr><th scope="col">复盘日期</th><th scope="col">标的与当时动作</th><th scope="col">结果</th></tr></thead><tbody>${deviationRows}</tbody></table></div>` : ''}`;
}

export function decisionReviewMarkup(trade, executions, esc) {
  const p = trade.psychology, check = p.decisionCheck, review = p.processReview || {};
  const outcomeLabels = check.action ? outcomes : legacyOutcomes;
  const linked = executions.find(t => t.id === review.executionId);
  const result = linked && tradeResult(linked);
  const time = t => t.psychology?.positionHistory?.openedAt || t.createdAt || t.date;
  const candidates = executions.filter(t => t === linked || sameAsset(trade.asset, t.asset))
    .sort((a, b) => Math.abs(Date.parse(time(a)) - Date.parse(p.recordedAt)) - Math.abs(Date.parse(time(b)) - Date.parse(p.recordedAt)));
  const autoPnl = Boolean(linked && linked.status === 'closed' && result.known);
  return `<article class="panel trade-card" data-id="${esc(trade.id)}"><div class="trade-name"><h3>${esc(trade.asset)}</h3>
    <span class="tag">${check.action ? '想做 · ' + esc(actions[check.action] || check.action) : '开单前 · ' + esc(moods[check.mood] || '状态未填')}</span><span class="badge">${review.outcome ? '已复盘' : '待复盘'}</span></div>
    <p class="trade-date">${esc(new Date(p.recordedAt || trade.createdAt).toLocaleString('zh-CN', {hour12:false}))}</p>
    ${checkDetailsMarkup(check, esc)}
    ${linked ? `<p>关联仓位 · ${esc(linked.asset)} · ${result.known && linked.status === 'closed' ? esc(result.pnl.toLocaleString('zh-CN', {maximumFractionDigits:8}) + ' ' + result.currency) : '尚无完整平仓盈亏'}</p>` : ''}
    <form class="form-grid" data-process-review="${esc(trade.id)}">
      <label class="field"><span>后来实际怎么做了？</span><select name="outcome" required><option value="">选择实际行动</option>${Object.entries(outcomeLabels).map(([key, label]) => `<option value="${key}" ${review.outcome === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label class="field" data-execution-field ${review.outcome === 'noTrade' ? 'hidden' : ''}><span>关联 OKX 仓位（选填）</span><select name="executionId"><option value="">${candidates.length ? '选择对应的真实仓位' : '暂无同标的仓位，可先保存复盘'}</option>
      ${review.executionId && !linked ? `<option selected value="${esc(review.executionId)}">已关联 · 本机暂无对应数据</option>` : ''}
      ${candidates.map(t => `<option value="${esc(t.id)}" ${review.executionId === t.id ? 'selected' : ''}>${esc([t.asset, t.direction, time(t), t.psychology?.positionHistory ? '仓位 CSV' : t.psychology?.orderExecution ? '委托汇总' : '旧仓位记录'].filter(Boolean).join(' · '))}</option>`).join('')}</select></label>
      ${autoPnl ? '' : `<label class="field" data-result-field ${review.outcome === 'noTrade' ? 'hidden' : ''}><span>这笔最终结果如何？</span><select name="result"><option value="">还不知道</option>${Object.entries(reviewResults).map(([key, label]) => `<option value="${key}" ${review.result === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`}
      <label class="field full"><span>一句话备注（选填）</span><input name="lesson" maxlength="400" value="${esc(review.lesson || '')}" placeholder="可留空。只记下次真正用得着的一句。"></label>
      <button type="submit" class="secondary">保存复盘</button></form>
    ${check.action ? '<button type="button" data-action="edit-decision-check" class="quiet">查看或补计划</button>' : ''}
    <button type="button" data-action="delete" class="quiet">删除这条判断</button></article>`;
}
