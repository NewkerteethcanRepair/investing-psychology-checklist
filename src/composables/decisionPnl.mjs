import { readExpectedPnl, readExpectedDollars, hasExecuted, lossBudget, initialRiskAmount, compareExitToPlan, summarizeExitComparisons } from './reconciliationReturns.mjs';
import { signedFormat, pnlDirections, usdtFormat, exitPlanFields, exitSummary, displayTime } from './decisionFields.mjs';
import { currentExitPlan } from './positionReviews.mjs';

function expectationText(review) {
  const amount = readExpectedPnl(review);
  if (amount !== null) return `${signedFormat.format(amount)} USD`;
  return [pnlDirections[review.expectedResult], review.expectedAmount].filter(Boolean).join(' ') || '未填预期';
}

export function pnlClass(value) {
  return value > 0 ? 'positive' : value < 0 ? 'negative' : '';
}

export function actualResultMarkup({actualPnl, actualReturnPct}) {
  const amount = Number.isFinite(actualPnl) ? `<span class="${pnlClass(actualPnl)}">${signedFormat.format(actualPnl)} USD</span>` : '';
  const percent = Number.isFinite(actualReturnPct) ? `<span class="${pnlClass(actualReturnPct)}">${signedFormat.format(actualReturnPct)}%</span>` : '';
  return [amount, percent].filter(Boolean).join(' · ') || '—';
}

const multipleFormat = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2});
const signedMultiple = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2, signDisplay: 'exceptZero'});

function estimateSide(label, amount, level, loss, esc, estimated) {
  const raw = String(amount ?? '').trim();
  const magnitude = readExpectedDollars(raw);
  const prefix = loss ? '−' : '+';
  const value = magnitude !== null
    ? (magnitude ? prefix : '') + usdtFormat.format(magnitude) + (/USDT$/i.test(raw) ? ' USDT' : ' USD')
    : (/^\d+(?:\.\d+)?%$/.test(raw) && parseFloat(raw) ? prefix : '') + raw;
  const price = String(level ?? '').trim();
  return `<div class="estimate-side ${loss ? 'pnl-loss' : 'pnl-gain'}">
    <span>${label}</span><strong>${esc(value || (amount === null ? '待重新计算' : '—'))}</strong>
    ${estimated ? '<small>按仓位比例估算</small>' : ''}
    ${price ? `<small>${loss ? '止损位' : '止盈位'} ${esc(price)}</small>` : ''}
  </div>`;
}

function pnlComparison(trade, esc, records) {
  const {decisionCheck: check} = trade.psychology;
  const review = trade.psychology.processReview || {};
  const original = check.plan || {};
  const estimates = new Set();
  const plan = currentExitPlan(trade, records, undefined, estimates);
  const adjusted = Object.keys(exitPlanFields).some(key => plan[key] !== original[key]);
  const entry = ['entry', 'reentry'].includes(check.action);
  const skipped = review.outcome === 'noTrade' || ['skipped', 'cancelled'].includes(trade.status);
  const final = Boolean(review.archivedAt) || trade.status === 'closed';
  const canMark = entry && !skipped && !final;
  const confirmHolding = canMark && trade.status === 'planned' && !hasExecuted(review.outcome);
  const corrected = Boolean(review.archivedAt) && Object.hasOwn(review, 'correctedRiskAtStop');
  const slAmount = corrected ? review.correctedRiskAtStop : plan.riskAtStop;
  const planned = corrected || plan.riskAtStop === null || plan.profitAtTake === null || Object.keys(exitPlanFields).some(key => String(plan[key] ?? '').trim());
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
    ${planned ? estimateSide(corrected ? 'SL 预计亏损 · 已更正' : 'SL 预计亏损', slAmount, plan.stop, true, esc, !corrected && estimates.has('riskAtStop')) : ''}
    <div class="estimate-current">
      <span>${label}</span><strong>${result}</strong>
      ${latest ? `<small>手动更新 · ${esc(displayTime(latest.at))}</small>` : ''}
      ${editor}
    </div>
    ${planned ? estimateSide('TP 预计盈利', plan.profitAtTake, plan.takeProfit, false, esc, estimates.has('profitAtTake')) : ''}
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

export function comparisonSummaryMarkup(archived) {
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

export function expectedPnlMarkup(trade, esc, records) {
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
