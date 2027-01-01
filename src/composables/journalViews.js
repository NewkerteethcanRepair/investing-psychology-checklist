import { analyzeTrades, psychologySamples, tradeResult } from './journalAnalysis.mjs';
import { $, currencyTotals, percent, esc, isExecutionRecord, localDateTimeValue, needsReview, $$ } from './journalFormat';
import { journalDates, recentDateRange } from './journalDates';
import { groupPositionReviews, changesPosition, parentTradeId } from './positionReviews.mjs';
import { reviewReconciliationMarkup, processSummaryMarkup } from './decisionReview';
import { reconcileExecutions, buildOrderExecutions } from './orderExecutions.mjs';
import { watch } from 'vue';

export function mountJournalViews({
  state, executionRecords, decisionCards, drafts, list,
}) {
  const {positionReviewMarkup, renderTradeList} = list;
  function accountingTrades(records) {
    const positions = records.filter(t => t.psychology?.positionHistory);
    if (positions.length) return positions;
    const orders = records.filter(t => t.psychology?.orderExecution);
    if (orders.length) return orders;
    return records;
  }
  function pnlSourceLabel(records) {
    const source = records[0]?.psychology;
    if (source?.positionHistory) {
      const hasApi = records.some(t => t.psychology?.positionHistory?.source === 'okx-api');
      return hasApi
        ? "按 OKX 仓位汇总（含 API 自动同步与 CSV，已计入手续费与资金费）"
        : "按 OKX 仓位 CSV 汇总，含已计入的手续费与资金费";
    }
    if (source?.orderExecution) return "按 OKX 委托整理的完整交易汇总，未含资金费";
    return "按旧版 OKX 导入记录汇总";
  }
  function renderSummary(candidates) {
    const records = accountingTrades(candidates);
    executionRecords.value = records;
    const all = analyzeTrades(records);
    const bothSources = records[0]?.psychology?.positionHistory &&
      candidates.some(t => t.psychology?.orderExecution);
    $("#pnl-source-label").textContent = bothSources
      ? "当前筛选同时有两种来源，汇总采用仓位 CSV（含手续费与已计入的资金费）"
      : pnlSourceLabel(records);
    $("#journal-summary-empty").classList.toggle("hidden", records.length > 0);
    $("#journal-summary-metrics").classList.toggle("hidden", records.length === 0);
    $("#sample-count").textContent = all.count;
    $("#review-count").textContent = records.filter(t => t.psychology?.positionHistory ? !t.psychology.positionHistory.closed || t.psychology.positionHistory.net == null : t.psychology?.orderExecution && !t.psychology.orderExecution.complete).length;
    $("#settled-pnl").innerHTML = currencyTotals(all.currencies);
    $("#discipline-rate").textContent = percent(all.winRate);
    $("#discipline-scope").textContent = `盈利 ${all.wins} / 亏损 ${all.losses} / 持平 ${all.flats} · 仅完整且有结果的交易`;
  }
  function analysisRows(rows, total, includeShare = true) {
    return rows.map(row => {
      const lossShares = Object.entries(total.currencies).sort(([a], [b]) => a.localeCompare(b)).map(([currency, values]) =>
        `<span class="currency-total">${values.loss ? percent((row.currencies[currency]?.loss || 0) / values.loss) : "—"} ${esc(currency)}</span>`).join("") || "—";
      return `<tr><th scope="row">${esc(row.label)}${row.settled > 0 && row.settled < 20 ? '<small class="sample-warning">结果少于 20 笔，谨慎解读</small>' : ""}</th><td>${row.count}</td>${includeShare ? `<td><span class="share-bar" style="--share:${Math.round(row.share * 100)}%"></span>${percent(row.share)}</td>` : ""}<td>${row.settled} / ${row.pending}</td><td>${row.wins} / ${row.losses} / ${row.flats}</td><td>${percent(row.winRate)}</td><td>${currencyTotals(row.currencies)}</td>${includeShare ? `<td>${currencyTotals(row.currencies, "net", true)}</td><td>${row.rCount ? row.meanR.toFixed(2) + "R · " + row.rCount + " 笔" : "—"}</td><td>${lossShares}</td>` : ""}</tr>`;
    }).join("");
  }
  function renderAnalysis() {
    decisionCards.refresh();
    const decisions = state.trades.filter(t => !isExecutionRecord(t));
    const manualTrades = psychologySamples(decisions);
    const currencySelect = $("#analysis-currency");
    const selected = currencySelect.value;
    const currencies = [...new Set([...manualTrades.map(t => tradeResult(t).currency), ...manualTrades.flatMap(t => t.psychology?.decisionCard ? [t.psychology.decisionCard.currency] : [])])].sort();
    currencySelect.innerHTML = '<option value="all">全部 · 分币种显示</option>' + currencies.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    currencySelect.value = currencies.includes(selected) ? selected : "all";
    const from = journalDates.from, to = journalDates.to;
    const relations = groupPositionReviews(state.trades);
    $("#review-reconciliation").innerHTML = from && to && from > to
      ? '<p class="notice">起始日期不能晚于结束日期。请调整筛选。</p>'
      : reviewReconciliationMarkup(decisions, from, to, esc, state.archivedEditingId, t => positionReviewMarkup(t, relations), relations.reviewsByParent);
    $("#decision-process-summary").innerHTML = processSummaryMarkup(decisions, from, to);
    const legacyOpportunity = $("#legacy-opportunity-section");
    const hasDecisionCards = decisions.some(t => t.psychology?.decisionCard);
    if (legacyOpportunity) legacyOpportunity.hidden = !hasDecisionCards;
    if (from && to && from > to) {
      $("#analysis-scope").textContent = "起始日期不能晚于结束日期。请调整筛选。";
      $("#bias-scope").textContent = "";
      ["analysis-metrics", "analysis-table", "bias-table", "discipline-table", "opportunity-table"].forEach(id => $("#" + id).replaceChildren());
      $("#opportunity-scope").textContent = "请调整日期范围。";
      return;
    }
    if (hasDecisionCards) decisionCards.renderAnalysis({ from, to, stage: $("#analysis-stage").value, currency: currencySelect.value });
    else {
      $("#opportunity-scope").textContent = "";
      $("#opportunity-table").replaceChildren();
    }
    const stats = analyzeTrades(manualTrades, { from, to, stage: $("#analysis-stage").value, currency: currencySelect.value, dimension: $("#analysis-dimension").value });
    $("#analysis-scope").textContent = `按自检与详细交易记录统计。当前筛选含 ${stats.count} 笔交易，其中自检 ${stats.sample.filter(t => t.psychology?.decisionCheck).length} 笔，合计 ${stats.settled} 笔有最终结果。`;
    $("#analysis-metrics").innerHTML = `<div class="metric"><div class="metric-label">当前交易样本</div><div class="metric-value">${stats.count}</div><div class="metric-sub">不含未执行与已取消</div></div><div class="metric"><div class="metric-label">有最终结果</div><div class="metric-value">${stats.settled}</div><div class="metric-sub">盈利 ${stats.wins} / 亏损 ${stats.losses} / 持平 ${stats.flats}</div></div><div class="metric"><div class="metric-label">已结束胜率</div><div class="metric-value">${percent(stats.winRate)}</div><div class="metric-sub">盈利笔数 / 有结果的已结束笔数</div></div><div class="metric"><div class="metric-label">最终净盈亏</div><div class="metric-value compact-value">${currencyTotals(stats.currencies)}</div><div class="metric-sub">按整笔净额，分币种累计</div></div>`;
    $("#analysis-table").innerHTML = stats.count ? `<table class="analysis-table"><caption>按所选维度比较交易占比和最终结果</caption><thead><tr><th scope="col">分组</th><th scope="col">交易笔数</th><th scope="col">交易占比</th><th scope="col">有结果 / 待结果</th><th scope="col">盈 / 亏 / 平</th><th scope="col">胜率</th><th scope="col">净盈亏</th><th scope="col">平均每笔结果</th><th scope="col">平均 R / 有效笔数</th><th scope="col">占全部净亏损</th></tr></thead><tbody>${analysisRows(stats.groups, stats)}</tbody></table>` : '<div class="empty"><strong>还没有可比较的交易</strong>先记录一笔交易的心理状态；实际进场后计入样本，结束后补上盈亏。</div>';
    $("#bias-scope").textContent = stats.biases.length
      ? `当前筛选内有 ${stats.biasTradeCount} 笔交易标记了心理行为标签（单笔可多选，各行笔数与盈亏不可直接相加）。`
      : "在复盘或补录中勾选心理行为标签后，这里会统计各类偏差的频次与盈亏影响。";
    $("#bias-table").innerHTML = stats.biases.length
      ? `<table class="analysis-table"><caption>心理行为标签与交易结果对照</caption><thead><tr><th scope="col">心理行为标签</th><th scope="col">出现笔数</th><th scope="col">占样本比</th><th scope="col">有结果 / 待结果</th><th scope="col">盈 / 亏 / 平</th><th scope="col">胜率</th><th scope="col">净盈亏</th><th scope="col">平均每笔结果</th><th scope="col">平均 R / 有效笔数</th><th scope="col">占全部净亏损</th></tr></thead><tbody>${analysisRows(stats.biases, stats)}</tbody></table>`
      : '<div class="empty"><strong>还没有标记心理行为标签</strong>可在「决策复盘」填写复盘或「补录决策」时勾选对应标签。</div>';
    $("#discipline-table").innerHTML = stats.count ? `<table class="analysis-table"><caption>实际执行与结果对照</caption><thead><tr><th scope="col">最终执行情况</th><th scope="col">交易笔数</th><th scope="col">有结果 / 待结果</th><th scope="col">赚钱 / 亏损 / 持平</th><th scope="col">胜率</th><th scope="col">净盈亏</th></tr></thead><tbody>${analysisRows(stats.discipline, stats, false)}</tbody></table>` : "";
  }
  function matchesDate(day, from, to) {
    if (!from && !to) return true;
    return Boolean(day) && (!from || day >= from) && (!to || day <= to);
  }
  function executionDate(trade) {
    const position = trade.psychology?.positionHistory;
    const updatedAt = position && new Date(position.updated);
    return updatedAt && Number.isFinite(updatedAt.getTime())
      ? localDateTimeValue(updatedAt).slice(0, 10)
      : trade.psychology?.orderExecution?.lastAt?.slice(0, 10) || trade.date;
  }
  function renderExecutions() {
    const {executionFrom: from, executionTo: to} = journalDates;
    const query = $("#execution-search").value.trim().toLowerCase();
    const status = $("#execution-status-filter").value;
    const matchesType = {
      execution: isExecutionRecord,
      position: t => Boolean(t.psychology?.positionHistory),
      order: t => Boolean(t.psychology?.orderExecution),
    }[$("#execution-type-filter").value];
    // Preview the corrected totals without modifying the original backup or storage on read.
    let source = state.trades;
    $("#repair-orders").hidden = !state.repairNeeded;
    if (state.repairNeeded) {
      try {
        source = reconcileExecutions(state.trades, buildOrderExecutions(state.orderHistory)).records;
        $("#repair-save").disabled = false;
        $("#repair-note").textContent = "发现重复委托，当前统计已按原始明细重新整理。保存后将同步修正历史记录。";
      } catch (error) {
        source = state.trades.filter(t => !t.psychology?.orderExecution);
        $("#repair-save").disabled = true;
        $("#repair-note").textContent = "委托存在重叠，暂不纳入统计。" + error.message;
      }
    }
    const records = source.filter(t =>
      matchesType(t) && matchesDate(executionDate(t), from, to) &&
      (status === "all" || status === t.status) &&
      (!query || JSON.stringify(t).toLowerCase().includes(query)));
    renderSummary(records);
    renderTradeList($("#execution-list"), records, $("#execution-sort-filter").value, groupPositionReviews(source));
  }
  function renderHistory() {
    const query = $("#search").value.trim().toLowerCase();
    const decisions = state.trades.filter(t => !isExecutionRecord(t) &&
      (!t.psychology?.processReview?.archivedAt || changesPosition(t.psychology?.decisionCheck?.action)));
    const relations = groupPositionReviews(state.trades);
    const pendingOnly = $("#review-filter").checked;
    const matchesSearch = t => !query || JSON.stringify(t).toLowerCase().includes(query);
    const records = [...decisions.filter(t => !relations.parents.has(parentTradeId(t))),
      ...state.trades.filter(t => isExecutionRecord(t) && relations.reviewsByParent.has(t.id))]
      .filter(t => pendingOnly ? needsReview(t) && matchesSearch(t) :
        (!isExecutionRecord(t) && matchesSearch(t)) || relations.reviewsByParent.get(t.id)?.some(matchesSearch));
    $("#history-count").textContent = decisions.filter(t => !changesPosition(t.psychology?.decisionCheck?.action)).length;
    renderTradeList($("#trade-list"), records, "newest", relations, matchesSearch);
    for (const form of $$("#trade-list [data-process-review]")) {
      const draft = drafts.read("review:" + form.dataset.processReview);
      if (!draft) continue;
      for (const name of ["execution", "evidence", "lesson"]) form.elements[name].value = draft[name] || "";
      for (const input of $$("[name=biasTags]", form)) {
        input.disabled = !draft.biasTags?.includes(input.value);
        input.previousElementSibling.setAttribute("aria-pressed", String(!input.disabled));
      }
      const editor = form.closest("details");
      editor.open = true;
      editor.dataset.unsaved = "";
      $(".review-unsaved", editor).textContent = "已恢复本机草稿";
    }
  }
  $("#search").addEventListener("input", renderHistory);
  $("#review-filter").addEventListener("change", renderHistory);
  $("#execution-search").addEventListener("input", renderExecutions);
  ["execution-type-filter", "execution-status-filter", "execution-sort-filter"].forEach(id =>
    $("#" + id).addEventListener("change", renderExecutions),
  );
  ["analysis-stage", "analysis-currency", "analysis-dimension"].forEach(id =>
    $("#" + id).addEventListener("change", renderAnalysis),
  );
  watch(() => [journalDates.from, journalDates.to], renderAnalysis);
  watch(() => [journalDates.executionFrom, journalDates.executionTo], renderExecutions);
  $("#analysis-reset").addEventListener("click", () => {
    Object.assign(journalDates, recentDateRange({ months: 1 }));
    $("#analysis-stage").value = "all";
    $("#analysis-dimension").value = "basis";
    $("#analysis-currency").value = "all";
    renderAnalysis();
  });
  return { renderHistory, renderExecutions, renderAnalysis };
}
