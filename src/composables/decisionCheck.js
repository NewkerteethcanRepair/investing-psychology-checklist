import { tradeResult } from './journalAnalysis.mjs';

const moods = {
  unsure: ['拿不准', 'feeling', '先找一条能推翻这次判断的证据。哪条原定信号已经出现？'],
  excited: ['很兴奋，想马上开', 'impulse', '先把下单窗口放到一边。如果价格接下来横盘，你仍愿意按原来的仓位做这一笔吗？'],
  fomo: ['怕错过反弹', 'fomo', '如果刚才那段涨幅没有发生，现在还有独立的入场信号吗？'],
  revenge: ['止损后想赚回来', 'revenge', '假设上一笔盈亏为零，你还会以同样的仓位开这一单吗？'],
  loss: ['信号到了，但怕亏', 'other', '把这笔止损金额单独拿出来看。上一笔亏损会改变这笔信号或风险预算吗？'],
};
const signals = { yes: '已触发', no: '还没触发', unsure: '说不清' };
const risks = { yes: '算过，能接受', over: '超出预算', unsure: '还没算清' };
const outcomes = { followed: '按计划开仓', deviated: '开了仓，执行有偏离', noTrade: '最后没有开仓' };

function choices(name, title, values) {
  return `<fieldset class="quick-choice stage-choice"><legend>${title}</legend><div class="quick-options">${Object.entries(values).map(([key, label]) =>
    `<label><input type="radio" name="${name}" value="${key}" required> ${Array.isArray(label) ? label[0] : label}</label>`).join('')}</div></fieldset>`;
}

export function mountDecisionCheck(host, {id, today, stamp, save}) {
  host.innerHTML = `<form data-decision-check>
    <label class="field"><span>想开哪个标的？</span><input name="asset" required maxlength="80" placeholder="例如 BTC"></label>
    ${choices('mood', '是什么让你想打开清单？', moods)}
    <p class="holding-guidance" data-mood-prompt role="status"></p>
    ${choices('signal', '原定入场信号触发了吗？', signals)}
    ${choices('risk', '按这次仓位止损，预计亏损能接受吗？', risks)}
    <p class="holding-guidance" data-risk-prompt role="status"></p>
    <label class="field"><span>什么事实会让你改变判断？（选填）</span><input name="fact" maxlength="300" placeholder="例如，1h 收盘收不回区间下沿，这次反弹判断就失效"></label>
    <button type="submit" class="primary">保存这次判断</button>
    <p role="status" data-saved></p></form>`;
  const form = host.querySelector('form');
  const feedback = form.querySelector('[data-saved]');
  function update() {
    form.querySelector('[data-mood-prompt]').textContent = moods[form.elements.mood.value]?.[2] || '';
    const signal = form.elements.signal.value, risk = form.elements.risk.value;
    let prompt = '';
    if (risk === 'over') prompt = '按现在的仓位，止损会超出你的预算。按原止损距离重新核算仓位，再决定是否下单。';
    else if (risk === 'unsure') prompt = '先算清触发原止损会亏多少。此刻的犹豫可以直接记下来。';
    else if (signal === 'no' || signal === 'unsure') prompt = '把仍缺的触发条件写下来。后面复盘时，可以核对自己当时有没有提前动手。';
    else if (signal === 'yes' && risk === 'yes') prompt = '信号和风险都已核对。是否执行由你决定，保存清单只记录此刻的判断。';
    form.querySelector('[data-risk-prompt]').textContent = prompt;
  }
  form.addEventListener('change', update);
  form.addEventListener('input', () => { feedback.textContent = ''; });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const asset = form.elements.asset.value.trim();
    if (!asset) { feedback.textContent = '请填写标的。'; form.elements.asset.focus(); return; }
    const {mood, signal, risk, fact} = Object.fromEntries(new FormData(form));
    const at = stamp();
    const trade = {id: id(), asset, date: today(), status: 'planned', createdAt: at, updatedAt: at, actions: [], maxRisk: null,
      psychology: {stage: 'before', recordedAt: at, decisionBasis: moods[mood][1], emotion: moods[mood][0], decisionCheck: {mood, signal, risk, fact: fact.trim()}}};
    if (!save(trade, null, {})) { feedback.textContent = '保存失败，请重试。'; return; }
    form.reset();
    update();
    feedback.textContent = asset + ' 的开单判断已保存，可以在「决策复盘」回看。';
  });
}

function sameAsset(left, right) {
  const normalize = value => String(value || '').trim().toUpperCase().replaceAll('/', '-');
  const a = normalize(left), b = normalize(right);
  const pair = b.replace(/-(SWAP|FUTURES)$/, '');
  return a === b || a === pair || a === pair.replaceAll('-', '') || a === b.split('-')[0];
}

export function processSummaryMarkup(trades, from, to) {
  const notes = trades.filter(t => t.psychology?.decisionCheck && (!from || t.date >= from) && (!to || t.date <= to));
  if (!notes.length) return '<p class="privacy">所选日期范围内还没有开单前自检。</p>';
  const rows = Object.entries(moods).map(([key, [label]]) => {
    const group = notes.filter(t => t.psychology.decisionCheck.mood === key);
    if (!group.length) return '';
    const counts = Object.keys(outcomes).map(o => group.filter(t => t.psychology.processReview?.outcome === o).length);
    return `<tr><th>${label}</th><td>${group.length}</td>${counts.map(n => `<td>${n}</td>`).join('')}<td>${group.length - counts.reduce((a,b) => a + b, 0)}</td></tr>`;
  }).join('');
  return `<table class="analysis-table"><caption>开单前的状态与后来的动作 · 按自检日期统计</caption><thead><tr><th>当时状态</th><th>次数</th><th>按计划开仓</th><th>执行有偏离</th><th>没有开仓</th><th>待复盘</th></tr></thead><tbody>${rows}</tbody></table>`;
}

export function decisionReviewMarkup(trade, executions, esc) {
  const p = trade.psychology, check = p.decisionCheck, review = p.processReview || {};
  const linked = executions.find(t => t.id === review.executionId);
  const result = linked && tradeResult(linked);
  const time = t => t.psychology?.positionHistory?.openedAt || t.createdAt || t.date;
  const candidates = executions.filter(t => t === linked || sameAsset(trade.asset, t.asset))
    .sort((a, b) => Math.abs(Date.parse(time(a)) - Date.parse(p.recordedAt)) - Math.abs(Date.parse(time(b)) - Date.parse(p.recordedAt)));
  return `<article class="panel trade-card" data-id="${esc(trade.id)}"><div class="trade-name"><h3>${esc(trade.asset)}</h3>
    <span class="tag">开单前 · ${esc(moods[check.mood]?.[0] || '状态未填')}</span><span class="badge">${review.outcome ? '已复盘' : '待复盘'}</span></div>
    <p class="trade-date">${esc(new Date(p.recordedAt || trade.createdAt).toLocaleString('zh-CN', {hour12:false}))}</p>
    <p>入场信号 · ${esc(signals[check.signal] || '未填')}　止损风险 · ${esc(risks[check.risk] || '未填')}</p>
    ${check.fact ? `<p class="original-plan">${esc(check.fact)}</p>` : ''}
    ${linked ? `<p>关联仓位 · ${esc(linked.asset)} · ${result.known && linked.status === 'closed' ? esc(result.pnl.toLocaleString('zh-CN', {maximumFractionDigits:8}) + ' ' + result.currency) : '尚无完整平仓盈亏'}</p>` : ''}
    <form class="form-grid" data-process-review="${esc(trade.id)}">
      <label class="field"><span>后来实际怎么做了？</span><select name="outcome" required><option value="">选择实际行动</option>${Object.entries(outcomes).map(([key, label]) => `<option value="${key}" ${review.outcome === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label class="field" data-execution-field ${review.outcome === 'noTrade' ? 'hidden' : ''}><span>关联 OKX 仓位（选填）</span><select name="executionId"><option value="">${candidates.length ? '选择对应的真实仓位' : '暂无同标的仓位，可先保存复盘'}</option>
      ${review.executionId && !linked ? `<option selected value="${esc(review.executionId)}">已关联 · 本机暂无对应数据</option>` : ''}
      ${candidates.map(t => `<option value="${esc(t.id)}" ${review.executionId === t.id ? 'selected' : ''}>${esc([t.asset, t.direction, time(t), t.psychology?.positionHistory ? '仓位 CSV' : t.psychology?.orderExecution ? '委托汇总' : '旧仓位记录'].filter(Boolean).join(' · '))}</option>`).join('')}</select></label>
      <label class="field full"><span>下次遇到同样的情况，想保留或改变什么？（选填）</span><input name="lesson" maxlength="400" value="${esc(review.lesson || '')}" placeholder="例如，连续止损后，只接受一次新的收盘触发"></label>
      <button type="submit" class="secondary">保存复盘</button></form>
    <button type="button" data-action="delete" class="quiet">删除这条判断</button></article>`;
}
