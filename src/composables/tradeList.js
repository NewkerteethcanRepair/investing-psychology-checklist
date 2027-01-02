import { canAttachPositionReview, changesPosition, parentTradeId } from './positionReviews.mjs';
import { positionButtons, positionRecordMarkup, decisionReviewMarkup } from './decisionReview';
import { esc, amount, formatTime, isExecutionRecord, latestUnrealizedPnl, money, statusLabel, confirmedEntry, needsReview, actionLabel, localDateTimeValue } from './journalFormat';
import { tradeResult, BASES, basisOf, DISCIPLINES, disciplineOf } from './journalAnalysis.mjs';
import { quickMotiveLabel } from './quickRecord';
import { positionCheckText } from './positionCheck.mjs';
import { biasFieldsMarkup } from './reviewBiases.mjs';
import { okxLive } from './okxLive.mjs';

export function mountTradeList({ state, decisionCards }) {
  function positionReviewMarkup(trade, relations, includeReview) {
    const reviews = [...(relations.reviewsByParent.get(trade.id) || [])]
      .filter(review => !includeReview || includeReview(review))
      .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || ''));
    const locked = Boolean(trade.psychology?.processReview?.archivedAt) && trade.id !== state.archivedEditingId;
    const button = !locked && !okxLive.configured && canAttachPositionReview(trade) && !trade.psychology?.decisionCheck?.action
      ? `<div class="trade-shortcuts">${positionButtons}</div>` : "";
    if (!reviews.length && !button) return "";
    return `<section class="position-reviews" aria-label="加减仓记录">
      ${button}${reviews.length ? `<details open><summary>加减仓记录（${reviews.length}）</summary>${reviews.map(review => positionRecordMarkup(review, esc, false, locked)).join("")}</details>` : ""}
    </section>`;
  }
  function renderTradeList(list, records, sortOrder, relations, includeReview) {
    const orderTime = t => t.psychology?.decisionCheck?.executedAt || t.createdAt || "";
    records.sort((a, b) => sortOrder === "newest" ? orderTime(b).localeCompare(orderTime(a)) : orderTime(a).localeCompare(orderTime(b)));
    if (!records.length) {
      list.innerHTML =
        '<div class="empty"><strong>当前筛选下没有记录</strong></div>';
      return;
    }
    list.innerHTML = records
      .map((t) => {
        const positionReviews = positionReviewMarkup(t, relations, includeReview);
        const missingParent = changesPosition(t.psychology?.decisionCheck?.action) && !relations.parents.has(parentTradeId(t));
        if (t.psychology?.decisionCheck) return decisionReviewMarkup(t, esc, positionReviews, missingParent, false, relations.reviewsByParent.get(t.id), state.trades);
        if (t.psychology?.positionHistory) {
          const p = t.psychology.positionHistory;
          const moneyField = n => n == null ? "未提供" : amount(n, p.currency);
          return `<article class="panel trade-card" data-id="${esc(t.id)}"><div class="trade-name"><h3>${esc(t.asset)}</h3><span class="tag">${p.source === 'okx-api' ? 'OKX API' : 'OKX 仓位 CSV'}</span><span>${esc(t.direction)} · ${p.closed ? "已平仓" : esc(p.type)}</span></div>
            <p>开仓 ${esc(formatTime(p.openedAt))} → 平仓 ${esc(formatTime(p.updated))}</p>
            <strong>${p.closed ? "整笔净盈亏" : "截至同步时已实现净额"} · ${moneyField(p.net)}</strong>
            <p>平仓盈亏 ${moneyField(p.gross)} · 手续费 ${moneyField(p.fee)} · 资金费 ${moneyField(p.funding)} · 强平清算费 ${moneyField(p.liquidation)}</p>${positionReviews}</article>`;
        }
        if (t.psychology?.orderExecution) return orderExecutionMarkup(t, positionReviews);
        const executionRecord = isExecutionRecord(t);
        const result = tradeResult(t);
        const pnl = result.pnl;
        const unrealizedPnl = latestUnrealizedPnl(t);
        const actions = [...(t.actions || [])].sort((a, b) =>
          b.at.localeCompare(a.at),
        );
        const badgeClass =
          t.status === "open"
            ? "open"
            : t.status === "closed"
            ? "closed"
            : t.status === "cancelled"
            ? "cancelled"
            : "planned";
        const tags = [
          t.direction,
          t.timeframe,
          t.size ? `仓位 ${t.size}` : "",
          Number(t.maxRisk) > 0 ? `最大风险 ${money(t.maxRisk)}` : "",
        ].filter(Boolean);
        return `<article class="panel trade-card" data-id="${esc(t.id)}">
      <div class="trade-top"><div><div class="trade-name"><h3>${esc(
        t.asset || "未命名标的",
      )}</h3><span class="record-type-badge ${executionRecord ? "execution" : "decision"}">${executionRecord ? "执行历史" : "心理记录"}</span><span class="badge ${badgeClass}">${statusLabel(
          t.status,
        )}</span>${
          t.direction ? `<span class="tag">${esc(t.direction)}</span>` : ""
        }</div><div class="trade-date">${executionRecord ? "开仓日期" : "交易日期"} ${esc(
          t.date || "未填写",
        )} · ${actions.length} 条后续记录</div></div>
        <div class="trade-stats"><div><div class="metric-label">${t.psychology?.result ? "整笔最终净盈亏" : "已填流水合计"}</div><div class="pnl ${
          pnl > 0 ? "positive" : pnl < 0 ? "negative" : ""
        }">${result.known ? amount(pnl, result.currency) : t.psychology?.result?.stale ? "流水有变，请重新核对" : "未填写"}</div></div>${unrealizedPnl == null ? "" : `<div><div class="metric-label">最新浮动盈亏</div><div class="pnl ${unrealizedPnl > 0 ? "positive" : unrealizedPnl < 0 ? "negative" : ""}">${money(unrealizedPnl)}</div></div>`}</div></div>
      <div class="trade-meta">${tags
        .map((x) => `<span class="tag">${esc(x)}</span>`)
        .join("")}</div>
      ${decisionCards.snapshot(t)}
      <div class="mind-snapshot"><span><small>当时动机</small><strong>${esc(quickMotiveLabel(t.psychology?.quickRecord) || BASES[basisOf(t)])}</strong></span><span><small>情绪 / 冲动</small><strong>${esc(t.psychology?.emotion || "未记录")} · ${t.psychology?.urgeScore == null ? "强度未填" : esc(t.psychology.urgeScore) + "/10"}</strong></span><span><small>最终规则执行</small><strong>${esc(DISCIPLINES[disciplineOf(t)])}</strong></span></div>
      ${t.psychology?.openingCheck ? `<p class="original-plan"><strong>开仓后首次核对</strong> · ${esc(positionCheckText(t.psychology.openingCheck))}</p>` : ""}
      ${executionRecord ? "" : `<div class="trade-controls"><button class="secondary" data-action="edit" type="button">修改下单记录</button>${["planned", "skipped", "open"].includes(t.status) ? `<button class="${t.status === "skipped" ? "quiet" : "secondary"}" data-action="position-check" type="button">${t.status === "open" ? "做一次持仓检查" : "已实际成交？登记开仓"}</button>` : ""}${confirmedEntry(t) ? '<button class="quiet" data-action="undo-entry" type="button">撤销进场确认</button>' : ""}<button class="primary" data-action="review" type="button">${needsReview(t) ? "补结果 / 核对规则" : t.status === "closed" ? "查看 / 修改复盘" : "结束 / 复盘"}</button></div>
      ${reviewMarkup(t)}`}
      ${executionRecord ? '<div class="trade-controls"><span class="tag">OKX 导入 · 事后数据</span></div>' : `<div class="trade-controls"><label class="status-control">当前状态<select data-status-for="${esc(t.id)}" aria-label="修改${esc(t.asset || "该记录")}状态"><option value="skipped" ${t.status === "skipped" ? "selected" : ""}>已跳过机会</option><option value="planned" ${t.status === "planned" ? "selected" : ""}>计划中</option><option value="open" ${t.status === "open" ? "selected" : ""}>持仓中</option><option value="closed" ${t.status === "closed" ? "selected" : ""}>已结束</option><option value="cancelled" ${t.status === "cancelled" ? "selected" : ""}>已取消</option></select></label></div>`}
      <details class="trade-details"><summary>${executionRecord ? "执行数据与盈亏详情" : "当时记录与操作流水"}</summary>
        <div class="detail-grid">
          ${detail("交易理由", t.thesis)}${detail(
          "进场触发",
          t.entry,
        )}${detail("判断失效 / 止损", t.invalidation)}${detail(
          "退出 / 重新评估",
          t.exitPlan,
        )}${detail("下单时心理记录", executionRecord ? "OKX 执行历史（事后导入）；源文件不含事前心理信息。" : psychText(t.psychology))}${detail(
          "事后复盘",
          t.review,
        )}${t.migrationNote ? detail("迁移提醒", t.migrationNote) : ""}
        </div>${t.psychology?.stage === "before" && t.psychology?.gateOutcome === "blocked" ? '<div class="gate-block-notice">事前检查未全部通过 · 请调整后再考虑执行</div>' : ""}
        ${executionRecord ? '<p class="event-note">OKX 仓位历史只提供实际开平仓与盈亏，不包含事前决策和心理记录。</p>' :
          `<h4 class="action-title">追加后续操作</h4>${t.status === "closed" || t.status === "cancelled" ? '<p class="event-note">这条记录已结束 / 取消，补录“执行进场”会重新标记为持仓中。</p>' : ""}<form class="action-form" data-action-form="${esc(
                t.id,
              )}">
          <div><label>操作类型</label><select name="type"><option value="entry">执行进场</option><option value="stop">调整止损</option><option value="exit">完全退出</option><option value="stopped">止损退出</option><option value="mark">浮动盈亏更新</option><option value="reassess">重新评估</option><option value="cancel">取消计划</option><option value="note">备注</option></select></div>
          <div><label>本次数量 / 金额（可空）</label><input name="size" placeholder="例如 0.2 BTC 或 500 USD"></div>
          <div><label>成交 / 观察价格（可空）</label><input name="price" inputmode="decimal" placeholder="例如 68000"></div>
          <p class="wide holding-guidance" data-action-guidance role="status"></p>
          <div class="wide"><label>操作说明</label><textarea name="note" placeholder="发生了什么？为什么这样处理？" required></textarea></div>
          <div><label>本次已实现盈亏 USD（浮动盈亏更新请留空）</label><input name="pnl" type="number" step="0.01" placeholder="亏损填负数"></div>
          <div><label>当前浮动盈亏 USD（仅“浮动盈亏更新”填写）</label><input name="unrealizedPnl" type="number" step="0.01" placeholder="亏损填负数"></div><button class="primary" type="submit">追加记录</button>
        </form>`
        }
        <div class="timeline">${
          actions.length
            ? actions
                .map(
                  (a) =>
                    `<div class="event"><div class="event-time">${formatTime(
                      a.at,
                    )}</div><div><strong>${esc(
                      actionLabel(a.type),
                    )}</strong>${
                      a.note
                        ? `<div class="event-note">${esc(a.note)}</div>`
                        : ""
                    }${a.size || a.price ? `<div class="event-note">${a.size ? `数量 / 金额：${esc(a.size)} ` : ""}${a.price ? `· 价格：${esc(a.price)}` : ""}</div>` : ""}</div><div class="event-pnl ${
                      Number(a.type === "mark" ? a.unrealizedPnl : a.pnl) > 0
                        ? "positive"
                        : Number(a.type === "mark" ? a.unrealizedPnl : a.pnl) < 0
                        ? "negative"
                        : ""
                    }">${
                      a.type === "mark" && a.unrealizedPnl != null ? `浮动 ${money(a.unrealizedPnl)}` : a.pnl == null || a.pnl === "" ? "" : money(a.pnl)
                    } ${executionRecord ? "" : `<button class="event-edit" data-action="edit-event" data-event-id="${esc(
                      a.id,
                    )}" type="button" title="编辑这条操作">编辑</button><button class="event-remove" data-action="remove-event" data-event-id="${esc(
                      a.id,
                    )}" type="button" title="删除这条操作">×</button>`}</div></div>`,
                )
                .join("")
            : '<div class="empty" style="padding:17px">还没有后续操作。进场、调整、退出和复盘都可追加在这里。</div>'
        }</div>
      </details>${positionReviews}${executionRecord ? "" : '<div class="trade-card-delete"><button class="danger" data-action="delete" type="button">删除记录</button></div>'}</article>`;
      })
      .join("");
  }
  function orderExecutionMarkup(t, positionReviews) {
    const x = t.psychology.orderExecution;
    const label = x.complete ? "已平仓" : x.startMissing ? "缺少期初开仓" : x.issue ? "数量或方向待核对" : "导出末尾未平完";
    const net = x.moneyKnown ? amount(x.gross + x.fees, x.currency) : "金额待核对";
    return `<article class="panel trade-card" data-id="${esc(t.id)}">
      <div class="trade-top"><div><div class="trade-name"><h3>${esc(t.asset)}</h3><span class="tag">${esc(t.direction)}</span><span class="badge">${label}</span></div>
      <div class="trade-date">${esc(t.createdAt)} → ${esc(x.lastAt)} · ${x.orders.length} 次委托执行</div></div>
      <div class="trade-stats"><div><div class="metric-label">${x.complete ? "已平仓净额" : "范围内已实现净额"} · 不含资金费</div><div class="pnl ${x.gross + x.fees < 0 ? "negative" : "positive"}">${net}</div></div></div>
      <p class="privacy">已实现盈亏 ${amount(x.gross,x.currency)} · 手续费 ${amount(x.fees,x.currency)}${x.complete ? "" : " · 范围未闭合，不计入完整交易胜率；不代表当前真实持仓。"}</p>
      ${t.review ? `<p class="privacy">备注 · ${esc(t.review)}</p>` : ""}
      <details class="trade-details"><summary>展开开仓、加减仓与平仓明细</summary><div class="timeline">${x.orders.map(o => `<div class="event"><div>${esc(o['Order Time'])}</div><div><strong>${esc(({ 'Open long':'开多', 'Close long':'平多', 'Open short':'开空', 'Close short':'平空' })[o.Side] || o.Side)}</strong><div>${esc(o['Filled Amount'])} ${esc(o['Amount Unit'])} · 均价 ${amount(o['Avg. Filled Price'],o['Price Unit'])}</div><small>订单 ${esc(o['Order ID'])}</small></div><div>盈亏 ${amount(o.PNL,o['Price Unit'])}<br>费用 ${amount(o.Fee,o['Fee Unit'])}</div></div>`).join("")}</div></details>${positionReviews}</article>`;
  }
  function detail(label, value) {
    return `<div class="detail-cell"><strong>${label}</strong><div>${
      value ? esc(value) : '<span style="color:#9aa39d">未填写</span>'
    }</div></div>`;
  }
  function reviewMarkup(t) {
    const result = t.psychology?.result || {};
    const calculated = tradeResult(t);
    const skippedOpportunity = t.status === "skipped" && !(t.actions || []).some(a => ["entry", "add"].includes(a.type));
    return `<details class="review-panel" data-review-panel><summary>整笔结果与执行复盘${needsReview(t) ? " · 待补全" : ""}</summary>
      <p class="psych-intro">填写含手续费、资金费等成本的整笔最终净盈亏。这个数会替代流水合计，不会再与减仓 / 平仓盈亏相加。${skippedOpportunity ? "本次未持仓，C 收益固定为 0，保存后保留已跳过状态。" : "保存后标记为已结束。"}</p>
      <form data-review-form="${esc(t.id)}" class="form-grid process-review-form">
        <label class="field"><span>整笔最终净盈亏 *</span><input name="netPnl" type="number" step="any" required ${skippedOpportunity ? 'readonly value="0"' : `value="${result.netPnl != null ? esc(result.netPnl) : calculated.known ? esc(calculated.pnl) : ""}"`} placeholder="亏损填负数，持平请明确填 0"><small>${result.stale ? "复盘后流水或状态有变，预填的旧净额需要重新核对；确认前不计入结果分析。" : result.netPnl != null ? "已保存的最终净额" : calculated.known ? "已预填流水合计，请核对是否包含所有成本。" : "未填写不会被当作持平。"}</small></label>
        <label class="field"><span>盈亏币种 *</span><input name="currency" required pattern="[A-Za-z0-9]{2,10}" maxlength="10" value="${esc(t.psychology?.decisionCard?.currency || calculated.currency)}" placeholder="如 USDT、USD、BTC"></label>
        ${decisionCards.reviewFields(t)}
        ${biasFieldsMarkup(result.biasTags)}
        <label class="field"><span>整笔交易实际执行情况 *</span><select name="discipline" required><option value="">结束后重新核对</option>${Object.entries(DISCIPLINES).map(([key, label]) => `<option value="${key}" ${result.discipline === key ? "selected" : ""}>${label}</option>`).join("")}</select><small>从进场、持仓到退出一起核对，和入场时的自我判断分开保存。</small></label>
        <label class="field"><span>当时的行情情况（选填）</span><input name="context" value="${esc(result.context || "")}" placeholder="例如：上涨趋势 / 震荡 / 突发消息"></label>
        <label class="field full"><span>实际偏离了哪些规则？（选填）</span><textarea name="deviation" rows="1" placeholder="例如 止损往外移">${esc(result.deviation || "")}</textarea></label>
        <label class="field full"><span>下次想改什么？（选填）</span><textarea name="review" rows="1" placeholder="例如 等待信号确认">${esc(t.review || "")}</textarea></label>
        <div class="form-actions field full"><button class="primary" type="submit">${skippedOpportunity ? "保存机会复盘" : t.status === "closed" ? "保存结束复盘" : "结束交易并保存复盘"}</button><span class="psych-intro">${result.reviewedAt ? `上次复盘：${esc(formatTime(result.reviewedAt))}` : "当时的动机和情绪会原样保留。"}</span></div>
      </form></details>`;
  }
  function psychText(p = {}) {
    if (p.recordType === "execution")
      return "OKX 执行历史（事后导入）；源文件不含事前计划和心理状态。";
    const names = {
      urgency: "害怕错过",
      impulse: "先行动后思考",
      relief: "情绪驱动",
      ruleBreak: "偏离规则",
    };
    const checks = Object.keys(names)
      .map((k) => `${names[k]}：${typeof p[k] === "boolean" ? p[k] ? "是" : "否" : "未记录"}`)
      .join("；");
    return [
      p.stage === "after" ? "下单后补记" : p.stage === "before" ? "下单前记录" : "记录时机未填写",
      p.recordedAt ? `记录时间：${formatTime(p.recordedAt)}` : "",
      `下单动机：${quickMotiveLabel(p.quickRecord) || BASES[p.decisionBasis] || "未记录"}`,
      p.entryDiscipline ? `入场规则情况：${DISCIPLINES[p.entryDiscipline] || "未记录"}` : "",
      p.ruleReference ? `对照规则：${p.ruleReference}` : "",
      p.stateNote ? `当时原话：${p.stateNote}` : "",
      p.quickRecord?.rechecked ? "上头时暂停：已离开下单界面，重新核对信号和计划内亏损" : "",
      p.quickRecord?.riskAtStop ? `原止损预计亏损：${p.quickRecord.riskAtStop}` : "",
      p.urgeScore != null ? `冲动评分：${p.urgeScore}/10${p.cooldownRequired ? "；建议暂停 10 分钟" : ""}` : "",
      p.stage !== "after" && p.gates ? `选填开仓检查：${Object.values(p.gates).every(Boolean) ? "全部通过" : "未全部确认"}` : "",
      p.plan?.theoreticalLoss != null ? `理论到 SL：${p.plan.theoreticalLoss} ${p.plan.settlementCurrency}；理论到 TP：${p.plan.theoreticalProfit} ${p.plan.settlementCurrency}；盈亏比 1:${Number(p.plan.rewardRiskRatio).toFixed(2)}` : "",
      p.emotion ? `情绪：${p.emotion}` : "",
      p.trigger ? `触发点：${p.trigger}` : "",
      `心理信号：${checks}`,
      p.skipped ? `跳过/偏离：${p.skipped}` : "",
    ].filter(Boolean).join("\n");
  }
  function editEventMarkup(action) {
    const types = ["entry", "stop", "exit", "stopped", "mark", "reassess", "cancel", "note"];
    if (!types.includes(action.type)) types.push(action.type);
    return `<form class="event-edit-form" data-event-edit data-event-id="${esc(action.id)}">
      <label>发生时间<input name="at" type="datetime-local" required value="${localDateTimeValue(action.at)}"></label>
      <label>操作类型<select name="type">${types.map((type) => `<option value="${type}" ${action.type === type ? "selected" : ""}>${actionLabel(type)}</option>`).join("")}</select></label>
      <label class="wide">操作说明<textarea name="note" required>${esc(action.note || "")}</textarea></label>
      <label>本次数量 / 金额<input name="size" value="${esc(action.size || "")}"></label>
      <label>成交 / 观察价格<input name="price" value="${esc(action.price || "")}"></label>
      <label>已实现盈亏 USD<input name="pnl" type="number" step="0.01" value="${action.pnl == null ? "" : esc(action.pnl)}" placeholder="亏损填负数"></label>
      <label>当前浮动盈亏 USD<input name="unrealizedPnl" type="number" step="0.01" value="${action.unrealizedPnl == null ? "" : esc(action.unrealizedPnl)}" placeholder="仅浮动盈亏更新填写"></label>
      <div class="event-edit-actions"><button class="primary" type="submit">保存流水修改</button><button class="secondary" type="button" data-action="cancel-event-edit">取消</button></div>
    </form>`;
  }
  return { positionReviewMarkup, renderTradeList, editEventMarkup };
}
