import { changesPosition, positionRecordDetails, positionChangeActions } from './positionReviews.mjs';
import { actions, exitActions, moods, outcomes, signals, risks, planFields, exitPlanFields, signedFormat, legacyExitActions, newBackfillActions, investmentText, displayTime, pnlDirections } from './decisionFields.mjs';
import { summarizeActualReturns, hasExecuted, canRecordExit } from './reconciliationReturns.mjs';
import { pnlClass, actualResultMarkup, expectedPnlMarkup } from './decisionPnl.mjs';
import { executionChoices } from './journalDrafts.mjs';
import { biasFieldsMarkup, biasTagsMarkup } from './reviewBiases.mjs';
import { exitMethodText, exitMotives, legacyExitMethod, legacyExitText } from './exitReview.mjs';
import { mindsetSummary } from './mindset.mjs';
import { entryMoods } from './journalAnalysis.mjs';
import { exitAdjustmentsMarkup } from './exitAdjustments';
import { okxLive } from './okxLive.mjs';
import { findLivePositionForTrade } from './okxSync.mjs';
import { positionMatches } from './positionMatches.mjs';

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
  const invalidation = check.plan?.invalidation || '';
  const plan = Object.entries(planFields(check.action)).filter(([name]) =>
    !Object.hasOwn(exitPlanFields, name) && name !== 'totalRisk' && name !== 'invalidation' && check.plan?.[name]);
  return `${check.judgment || invalidation || check.thought ? `<dl class="decision-notes">
      ${check.judgment ? `<dt>入场依据</dt><dd>${esc(check.judgment)}</dd>` : ''}
      ${invalidation ? `<dt>反向证据 / 失效条件</dt><dd>${esc(invalidation)}</dd>` : ''}
      ${check.thought ? `<dt>心里原话 / 备注</dt><dd>${esc(check.thought)}</dd>` : ''}</dl>` : ''}
    ${check.originalPlan ? `<details class="decision-plan"><summary>首次保存的计划</summary><dl class="decision-notes">${Object.entries(planFields(check.action)).filter(([name]) => check.originalPlan[name]).map(([name,[label]]) => `<dt>${label}</dt><dd>${esc(check.originalPlan[name])}</dd>`).join('')}</dl></details>` : ''}
    ${plan.length ? `<details class="decision-plan"><summary>${check.plan.checkedAt ? '已确认的计划' : '其他计划明细'}</summary>
      <dl class="decision-notes">${plan.map(([name, [label]]) => `<dt>${label}</dt><dd>${esc(check.plan[name])}</dd>`).join('')}</dl></details>` : ''}`;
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
    ${notes.length
      ? `<table class="analysis-table actual-returns-table"><caption>实际行动与净盈亏</caption><thead><tr><th scope="col">实际行动</th><th scope="col">次数</th><th scope="col">已录盈亏</th><th scope="col">实际盈 / 亏 / 平</th><th scope="col">实际净盈亏</th></tr></thead><tbody>${actualRow('followed', followed)}${actualRow('deviated', deviated)}${noPlan.length ? actualRow('executed', noPlan) : ''}${actualRow('noTrade', noTrade)}</tbody></table>`
      : '<div class="empty"><strong>所选日期内没有决策记录</strong></div>'}
    <div class="analysis-heading"><h3>已归档复盘</h3><span class="tag">${archived.length} 条</span></div>
    ${archivedCards || '<div class="empty"><strong>还没有已归档复盘</strong>在「交易与复盘」点击「复盘」归档后，记录会移到这里并锁定；如需重新复盘可随时撤回归档。</div>'}`;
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
  const okxLocked = Boolean(okxLive.configured);
  const realizedTag = check.action === 'reduce' && Number.isFinite(check.realizedPnl)
    ? `<span class="tag ${check.realizedPnl < 0 ? 'negative' : check.realizedPnl > 0 ? 'positive' : ''}">${check.realizedPnl < 0 ? '已锁定亏损 ' : check.realizedPnl > 0 ? '已锁定盈利 ' : '减仓保本 '}${esc(signedFormat.format(check.realizedPnl))} USDT</span>`
    : '';
  return `<article class="panel position-record" data-id="${esc(trade.id)}">
    <div class="position-record-head"><strong>${esc(trade.asset)} · ${esc(positionChangeActions[check.action])}</strong><span class="tag">${status}</span>
    ${size ? `<span>${esc(size)}</span>` : ''}${realizedTag}${check.action === 'add' && Number.isFinite(check.leverage) ? `<span class="tag">${esc(check.leverage)}× 杠杆</span>` : ''}<time>${esc(date)}</time></div>
    ${check.thought ? `<p>${esc(check.thought)}</p>` : ''}
    ${check.judgment || review?.lesson ? `<details><summary>查看旧备注</summary>${check.judgment ? `<p>${esc(check.judgment)}</p>` : ''}${review?.lesson ? `<p>${esc(review.lesson)}</p>` : ''}</details>` : ''}
    ${missingParent ? '<p class="privacy">原交易未关联，可在编辑时选择。</p>' : ''}
    ${readOnly ? '' : `<div class="position-record-actions">
      ${!okxLocked && state === 'planned' && !missingParent ? '<button type="button" class="quiet" data-action="record-position-plan">记录实际执行</button>' : ''}
      <button type="button" class="quiet" data-action="edit-position-record">${okxLocked ? '修改原因/备注' : (review?.archivedAt ? '特殊修改' : '编辑记录')}</button>
      ${okxLocked || review?.archivedAt ? '' : '<button type="button" class="danger" data-action="delete">删除记录</button>'}
    </div>`}</article>`;
}

export function positionRecordEditorMarkup(trade, esc, parentOptions = '') {
  const {state, size} = positionRecordDetails(trade);
  const okxLocked = Boolean(okxLive.configured);
  if (okxLocked) {
    return `<form class="position-record-edit" data-position-record-edit="${esc(trade.id)}" data-reason-only="true">
      ${parentOptions ? `<label class="field"><span>关联原交易（选填）</span><select name="parentTradeId"><option value="">保持未关联</option>${parentOptions}</select></label>` : ''}
      <p class="privacy">已接入 OKX 实时同步，仓位金额与杠杆以 OKX 为准，仅可修改原因或备注。</p>
      <label class="field"><span>原因 / 备注</span><textarea name="reason" rows="2" maxlength="500" placeholder="记录本次加减仓的思路或备注">${esc(trade.psychology.decisionCheck.thought || '')}</textarea></label>
      <div class="position-record-actions"><button type="submit" class="primary">保存备注</button><button type="button" class="quiet" data-action="cancel-position-edit">取消</button></div>
    </form>`;
  }
  const required = state === 'executed' && Boolean(size);
  const label = state === 'executed' ? '实际数量 / 比例' : '计划数量 / 比例';
  return `<form class="position-record-edit" data-position-record-edit="${esc(trade.id)}">
    ${parentOptions ? `<label class="field"><span>关联原交易（选填）</span><select name="parentTradeId"><option value="">保持未关联</option>${parentOptions}</select></label>` : ''}
    <label class="field"><span>${label}${required ? '' : '（选填）'}</span><input name="size" maxlength="80" value="${esc(size)}" ${required ? 'required' : ''}></label>
    ${trade.psychology.decisionCheck.action === 'add' ? `<label class="field"><span>本次加仓杠杆（倍）</span><input name="addLeverage" type="number" min="1" step="any" required value="${esc(trade.psychology.decisionCheck.leverage ?? 1)}"></label>` : ''}
    ${trade.psychology.decisionCheck.action === 'reduce' && state === 'executed' ? `<label class="field"><span>本次已锁定盈亏（USDT，亏损填负数，选填）</span><input name="realizedPnl" type="number" step="any" placeholder="如 -50 表示止损一半亏 50" value="${esc(trade.psychology.decisionCheck.realizedPnl ?? '')}"></label>` : ''}
    <label class="field"><span>原因（选填）</span><textarea name="reason" rows="1" maxlength="500">${esc(trade.psychology.decisionCheck.thought || '')}</textarea></label>
    <p class="privacy">止损 / 止盈请在主卡片的「止盈止损调整」统一修改，不在这里维护。</p>
    <div class="position-record-actions"><button type="submit" class="primary">保存修改</button><button type="button" class="quiet" data-action="cancel-position-edit">取消</button></div>
  </form>`;
}

export const positionButtons = '<button type="button" class="secondary" data-action="add">加仓</button><button type="button" class="secondary" data-action="reduce">减仓</button>';

function fmtSignedTwo(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sign}${Math.abs(n).toFixed(2)}`;
}

function fmtShortDateTime(value) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  const digits = n >= 1000 ? 2 : n >= 1 ? 4 : 6;
  return n.toLocaleString('en-US', { maximumFractionDigits: digits });
}

function fmtLivePriceList(prices, primary) {
  const list = Array.isArray(prices) && prices.length ? prices : (primary != null ? [primary] : []);
  return list.map(fmtPrice).filter(Boolean).join(' / ');
}

function okxSnapshotMarkup(trade, esc, allTrades = []) {
  const check = trade.psychology?.decisionCheck || {};
  const live = findLivePositionForTrade(trade, okxLive.livePositions);
  const closed = !live && allTrades.length ? positionMatches(trade, allTrades)[0] || null : null;

  const margin = live?.margin ?? (Number(check.investment) > 0 ? Number(check.investment) : null);
  const lever = live?.lever ?? (Number(check.leverage) > 0 ? Number(check.leverage) : null);
  const notional = live?.notionalUsd ?? (margin !== null ? margin * (lever || 1) : null);
  const ccy = live?.ccy || 'USDT';

  let sizeText = '—';
  if (margin !== null) {
    const showNotional = notional !== null && Math.abs(notional - margin) > 0.05;
    sizeText = `${Number(margin).toFixed(2)} ${ccy}${showNotional ? `（名义 ${Number(notional).toFixed(2)}）` : ''}`;
  } else if (notional !== null) {
    sizeText = `名义 ${Number(notional).toFixed(2)} ${ccy}`;
  }

  const entryPx = live?.avgPx ?? (Number(check.entryPrice) > 0 ? Number(check.entryPrice) : null);
  const markPx = live?.markPx ?? null;
  const priceText = entryPx !== null
    ? `${fmtPrice(entryPx)}${markPx !== null ? ` → 现价 ${fmtPrice(markPx)}` : ''}`
    : '';

  let pnlLabel = '盈亏状态';
  let pnlValue = '未在持（待同步平仓）';
  let pnlToneClass = '';
  if (live && Number.isFinite(live.upl)) {
    pnlLabel = '当前浮盈（OKX）';
    const ratio = Number.isFinite(live.uplRatio) ? ` (${live.uplRatio > 0 ? '+' : ''}${(live.uplRatio * 100).toFixed(2)}%)` : '';
    pnlValue = `${fmtSignedTwo(live.upl)} ${ccy}${ratio}`;
    pnlToneClass = pnlClass(live.upl);
  } else if (closed) {
    const closeTime = closed.updated ? `（平仓 ${fmtShortDateTime(closed.updated)}）` : '';
    pnlLabel = `OKX 平仓净盈亏${closeTime}`;
    pnlValue = `${fmtSignedTwo(closed.net)} ${closed.currency || 'USDT'}`;
    pnlToneClass = pnlClass(closed.net);
  }

  const slText = live ? fmtLivePriceList(live.slPrices, live.slTriggerPx) : String(check.plan?.stop || '').trim();
  const tpText = live ? fmtLivePriceList(live.tpPrices, live.tpTriggerPx) : String(check.plan?.takeProfit || '').trim();
  const exitParts = [];
  if (slText) exitParts.push(`SL ${slText}`);
  else if (live) exitParts.push('SL 未挂单');
  if (tpText) exitParts.push(`TP ${tpText}`);

  const cells = [
    `<div><dt>保证金 / 仓位</dt><dd>${esc(sizeText)}</dd></div>`,
    priceText ? `<div><dt>${markPx !== null ? '开仓价 / 现价' : '入场价'}</dt><dd>${esc(priceText)}</dd></div>` : '',
    `<div><dt>${esc(pnlLabel)}</dt><dd class="${pnlToneClass}">${esc(pnlValue)}</dd></div>`,
    exitParts.length ? `<div><dt>止损 / 止盈</dt><dd>${esc(exitParts.join(' · '))}</dd></div>` : '',
  ].filter(Boolean);

  return `<dl class="decision-okx-snapshot">${cells.join('')}</dl>`;
}

export function decisionReviewMarkup(trade, esc, positionReviews = '', missingParent = false, specialEditing = false, records = [], allTrades = []) {
  const p = trade.psychology, check = p.decisionCheck, review = p.processReview || {};
  if (changesPosition(check.action)) return positionRecordMarkup(trade, esc, missingParent);
  const okxManaged = Boolean(okxLive.configured);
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
    tag = okxManaged
      ? (trade.status === 'closed' ? `${timing} · 已平仓` : timing)
      : timing + ' · ' + (trade.status === 'closed' ? '已平仓' : '持仓中') + ' · ' + esc(action || '开仓');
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
    ${showExit && review.positionId ? `<div><dt>盈亏来源</dt><dd>OKX 仓位历史${review.positionIds?.length > 1 ? `（合并 ${review.positionIds.length} 笔）` : ''} · 归档快照</dd></div>` : ''}
    <div><dt>发生日期</dt><dd>${esc(trade.date)}</dd></div>
    <div><dt>执行情况</dt><dd>${esc(executionChoices[review.execution]?.[0] || outcomes[review.outcome] || '未填写')}</dd></div>
    ${showExit ? `<div><dt>实际退出方式</dt><dd>${esc(exitMethod || previousMethod || '未记录')}</dd></div>
    ${exitMotive ? `<div><dt>主要退出原因</dt><dd>${esc(exitMotive)}</dd></div>` : ''}
    ${['entry', 'reentry'].includes(check.action) ? '' : `<div><dt>最终实际净盈亏</dt><dd>${actualResultMarkup(review)}</dd></div>`}` : ''}
  </dl>${review.evidence ? `<p class="backfill-note"><strong>判断验证</strong><br>${esc(review.evidence)}</p>` : ''}${exitNotes}${review.recentEvent ? `<p class="backfill-note"><strong>近期事件</strong><br>${esc(review.recentEvent)}</p>` : ''}${review.lesson ? `<p class="backfill-note"><strong>备注</strong><br>${esc(review.lesson)}</p>` : ''}`;
  const closeButton = !archived
    ? `<button type="button" data-action="archive-review" class="primary">${review.outcome ? '继续复盘并归档' : '复盘'}</button>`
    : '';
  const editor = specialEditing
    ? `<details class="process-review-editor" open>
      <summary>更正复盘内容 <small class="review-unsaved">未保存</small></summary>
      <form class="form-grid process-review-form" data-process-review="${esc(trade.id)}">
      ${reviewFieldsMarkup(review, esc, late || trade.status === 'open')}
      <div class="field full review-save-actions"><button type="submit" class="primary">保存特殊修改</button></div>
      </form></details>`
    : isBackfill
      ? '<button type="button" data-action="edit-decision-backfill" class="secondary">编辑补录</button>'
      : '';
  const editPlanLabel = okxManaged ? '补充理由 / 心理' : '修改或补充';
  const editPlan = !isBackfill && !specialEditing && Object.hasOwn(actions, check.action)
    ? `<button type="button" data-action="edit-decision-check" class="secondary">${editPlanLabel}</button>` : '';
  const entry = ['entry', 'reentry'].includes(check.action);
  const compactOkxCard = okxManaged && !archived && !specialEditing;
  const mindsetTags = mindsetSummary(check.mindset);
  const mindsetBlock = mindsetTags.length
    ? `<div class="decision-mindset">${mindsetTags.map(text => `<span class="decision-mindset-item">${esc(text)}</span>`).join('')}</div>`
    : '';
  const shortcuts = entry && !okxManaged
    ? `<div class="trade-shortcuts">
      <button type="button" class="primary" data-action="reentry">重新开仓</button>
      <button type="button" class="secondary" data-action="copy-entry">复制开仓</button>
      ${!locked ? editPlan : ''}
      ${!locked && review.outcome !== 'noTrade' ? positionButtons : ''}
    </div>`
    : '';
  const corrections = locked ? `<details class="archive-corrections">
    <summary>更多操作</summary>
    ${canRecordExit(trade) ? '<button type="button" class="quiet" data-action="correct-archived-amounts">更正盈亏</button>' : ''}
    <button type="button" class="quiet" data-action="edit-archived-review">更正归档记录</button>
  </details>` : '';
  const actionBar = locked
    ? '<div class="review-card-actions"><button type="button" class="secondary" data-action="unarchive-review">撤回归档（重新复盘）</button></div>'
    : compactOkxCard
      ? `<div class="review-card-actions review-card-actions--okx">
          <div class="review-card-actions-main">${closeButton}${editPlan}${editor}</div>
          <button type="button" data-action="delete" class="quiet review-card-delete-btn">删除</button>
        </div>`
      : `${specialEditing ? '<p class="archive-notice">归档更正仅用于修正记录错误。保存后继续归档，也可直接撤回归档。</p>' : ''}<div class="review-card-actions">${closeButton}${okxManaged ? editPlan : ''}${editor}</div>
        ${specialEditing ? `<button type="button" data-action="unarchive-review" class="secondary">撤回归档</button>${canRecordExit(trade) ? '<button type="button" data-action="edit-archived-exit" class="quiet">更正退出结果</button>' : ''}<button type="button" data-action="cancel-archived-edit" class="quiet">退出更正</button>` : ''}`;
  const footerDelete = locked
    ? corrections
    : compactOkxCard
      ? ''
      : specialEditing
        ? '<details class="archive-corrections"><summary>删除选项</summary><button type="button" data-action="delete" class="quiet">删除这条判断</button></details>'
        : '<div class="trade-card-delete"><button type="button" data-action="delete" class="danger">删除这条判断</button></div>';
  const okxSnapshot = compactOkxCard && entry ? okxSnapshotMarkup(trade, esc, allTrades) : '';
  const hasEstimatedExitAmounts = Boolean(String(check.plan?.riskAtStop ?? '').trim() || String(check.plan?.profitAtTake ?? '').trim());
  const content = `<div class="trade-name"><h3>${esc(trade.asset)}</h3>
    <span class="tag">${tag}</span>${trade.direction ? `<span class="tag">${esc(trade.direction)}</span>` : ''}
    ${Number.isFinite(check.leverage) ? `<span class="tag">${esc(check.leverage)}× 杠杆</span>` : ''}
    <span class="badge">${archived ? '已归档' : review.outcome ? '已复盘' : '待复盘'}</span></div>
    ${shortcuts}
    ${okxSnapshot}
    ${!okxManaged && investmentText(check) ? `<p class="investment-preview">${investmentText(check)}</p>` : ''}
    ${(!compactOkxCard || hasEstimatedExitAmounts) ? expectedPnlMarkup(trade, esc, records) : ''}
    ${isBackfill || locked || review.outcome ? summary : ''}
    ${mindsetBlock}
    ${check.entryMood && entryMoods[check.entryMood] ? `<span class="tag">当时心理 · ${esc(entryMoods[check.entryMood])}</span>` : ''}
    ${!isBackfill ? `<p class="trade-date">${late ? '实际开仓 ' + esc(displayTime(check.executedAt)) + ' · ' : ''}首次记录 ${esc(displayTime(p.recordedAt || trade.createdAt))}${p.supplementedAt ? ' · 最近补充 ' + esc(displayTime(p.supplementedAt)) : ''}</p>${checkDetailsMarkup(check, esc)}` : ''}
    ${archived && Object.hasOwn(pnlDirections, review.result) ? `<p class="privacy">此前手填的实际结果 · ${pnlDirections[review.result]}</p>` : ''}
    ${biasTagsMarkup(review.biasTags, esc)}
    ${exitAdjustmentsMarkup(trade, esc, locked, records)}
    ${actionBar}
    ${positionReviews}
    ${footerDelete}`;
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
