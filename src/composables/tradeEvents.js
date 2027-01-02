import { $, esc, tradeLabel, confirmedEntry, stamp, id } from './journalFormat';
import { changesPosition, canAttachPositionReview, parentTradeId, listParentTrades } from './positionReviews.mjs';
import { confirmSave, confirmCancel, notifySaved, notifyWarning, notifyError } from './journalDialogs';
import { positionRecordEditorMarkup } from './decisionReview';
import { DISCIPLINES } from './journalAnalysis.mjs';
import { readBiasTags } from './reviewBiases.mjs';
import { journalNav } from './journalNavigation';
import { okxLive } from './okxLive.mjs';

export function mountTradeEvents({
  session, state, drafts, views, editors, tradeEditor, list, decisionCheck, cardEditor, quickRecord, decisionCards,
  render, setTab, confirmTradeDeletion, saveQuickTrade, notifySaved: notifyJournalSaved, reportError,
}) {
  function invalidateReview(t, type, pnl = null) {
    if (t.psychology?.result && (!["note", "mark", "reassess"].includes(type) || (pnl != null && pnl !== "")))
      t.psychology.result.stale = true;
  }
  function markReviewUnsaved(target) {
    const editor = target.closest("[data-process-review]")?.closest(".process-review-editor");
    if (!editor) return;
    editor.dataset.unsaved = "";
    const form = target.closest("[data-process-review]");
    if (!form.closest("#trade-list")) return;
    const data = new FormData(form);
    const ok = drafts.write("review:" + form.dataset.processReview, {...Object.fromEntries(data), biasTags: data.getAll("biasTags")});
    $(".review-unsaved", editor).textContent = ok ? "草稿已存到本机" : "未缓存";
  }
  document.addEventListener("input", e => markReviewUnsaved(e.target));
  document.addEventListener("click", async (e) => {
    const biasButton = e.target.closest("[data-bias-option]");
    if (biasButton) {
      const selected = biasButton.getAttribute("aria-pressed") !== "true";
      biasButton.setAttribute("aria-pressed", String(selected));
      biasButton.nextElementSibling.disabled = !selected;
      markReviewUnsaved(biasButton);
      return;
    }
    const tab = e.target.closest("[data-tab]");
    if (tab) {
      setTab(tab.dataset.tab);
      return;
    }
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const card = btn.closest("[data-id]");
    if (!card) return;
    const t = state.trades.find((x) => x.id === card.dataset.id);
    if (!t) return;
    if (btn.dataset.action === "discard-review") {
      if (!window.confirm("放弃未保存的复盘内容？")) return;
      drafts.write("review:" + t.id, null);
      views.renderHistory();
      return;
    }
    if (btn.dataset.action === "archive-review" && !changesPosition(t.psychology?.decisionCheck?.action) && !t.psychology?.processReview?.archivedAt) {
      editors.openArchive(t);
    }
    const correctAmounts = btn.dataset.action === "correct-archived-amounts";
    if (correctAmounts || (btn.dataset.action === "edit-archived-exit" && t.id === state.archivedEditingId)) {
      if ($("#review-reconciliation .process-review-editor[data-unsaved]")) {
        notifyWarning("请先保存复盘修改，再更正盈亏或退出结果。");
        return;
      }
      editors.openArchive(t, { correctAmounts });
    }
    if (btn.dataset.action === "unarchive-review" && t.psychology?.processReview?.archivedAt) {
      if (btn.disabled) return;
      if (!(await confirmSave(null, `${t.asset} 将撤回归档并退回「决策复盘」，已填写的复盘内容和关联记录会保留，可继续修改或重新复盘。`, "确认撤回归档", "撤回归档"))) return;
      btn.disabled = true;
      const account = state.journalUser?.id;
      try {
        const res = await session.unarchiveDecision(t.id, { expectedUserId: account });
        if (!res.ok) {
          notifyError(res.error || "撤回归档失败，请重试。");
          return;
        }
        render();
        notifyJournalSaved(res.label);
        journalNav.locateTrade(res.trade.id, { view: "history-view" });
      } catch (error) {
        reportError(error);
        notifyError(error?.message || "撤回归档失败，请重试。");
      } finally {
        btn.disabled = false;
      }
      return;
    }
    if (btn.dataset.action === "edit-archived-review" && t.psychology?.processReview?.archivedAt) {
      if (!(await confirmSave(null, "这条复盘已归档。确认进入更正？"))) return;
      state.archivedEditingId = t.id;
      views.renderAnalysis();
      requestAnimationFrame(() => $(`#review-reconciliation [data-id="${CSS.escape(t.id)}"]`)?.scrollIntoView({behavior: "smooth", block: "start"}));
    }
    if (btn.dataset.action === "cancel-archived-edit" && t.id === state.archivedEditingId) {
      if (card.querySelector(".process-review-editor[data-unsaved]") && !(await confirmCancel())) return;
      state.archivedEditingId = null;
      views.renderAnalysis();
    }
    if (btn.dataset.action === "review") {
      const panel = card.querySelector("[data-review-panel]");
      panel.open = true;
      panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      panel.querySelector("input").focus({ preventScroll: true });
    }
    if (btn.dataset.action === "position-check") quickRecord.openPositionCheck(t);
    if (btn.dataset.action === "edit-decision-check") cardEditor.open(t, "edit");
    if (btn.dataset.action === "reentry" && !okxLive.configured) cardEditor.open(t, "reentry");
    if (btn.dataset.action === "copy-entry" && decisionCheck && !okxLive.configured) {
      setTab("new-view");
      decisionCheck.duplicate(t);
      requestAnimationFrame(() => $("#decision-check")?.scrollIntoView({ behavior: "smooth", block: "start" }));
      return;
    }
    if (changesPosition(btn.dataset.action) && canAttachPositionReview(t) && !okxLive.configured) cardEditor.open(t, btn.dataset.action);
    if (btn.dataset.action === "record-position-plan" && changesPosition(t.psychology?.decisionCheck?.action) && !okxLive.configured) {
      const parent = state.trades.find(item => item.id === parentTradeId(t));
      if (parent) cardEditor.open(parent, t.psychology.decisionCheck.action, t);
    }
    if (btn.dataset.action === "edit-position-record" && changesPosition(t.psychology?.decisionCheck?.action)) {
      if ($("[data-position-record-edit]", card)) return;
      const missingParent = !state.trades.some(trade => trade.id === parentTradeId(t));
      const options = missingParent ? listParentTrades(state.trades, t.id)
        .map(trade => `<option value="${esc(trade.id)}">${esc(tradeLabel(trade))}</option>`).join("") : "";
      card.insertAdjacentHTML("beforeend", positionRecordEditorMarkup(t, esc, options));
      $(".position-record-actions", card).classList.add("hidden");
      ($("[data-position-record-edit] [name=size]", card) || $("[data-position-record-edit] [name=reason]", card))?.focus({preventScroll: true});
    }
    if (btn.dataset.action === "cancel-position-edit") {
      const editor = btn.closest("[data-position-record-edit]");
      if (!editor || editor.dataset.saving) return;
      editor.remove();
      $(".position-record-actions", card).classList.remove("hidden");
      $("[data-action=edit-position-record]", card).focus({preventScroll: true});
    }
    if (btn.dataset.action === "edit-decision-backfill") editors.openBackfill(t);
    if (btn.dataset.action === "edit-exit-adjustments") editors.openAdjustments(t);
    if (btn.dataset.action === "undo-entry" && confirmedEntry(t)) {
      if (!(await confirmTradeDeletion(btn, "撤销这次进场确认并删除对应的操作流水？", "确认撤销"))) return;
      const current = state.trades.find(item => item.id === t.id);
      if (!current || !confirmedEntry(current)) return;
      const next = structuredClone(current);
      const previous = next.psychology.entryPreviousStatus || (next.psychology.quickRecord?.decision === "skipped" || next.psychology.decisionCard?.actual === "skip" ? "skipped" : "planned");
      const action = next.actions.pop();
      next.status = previous;
      next.psychology.opportunitySkipped = previous === "skipped";
      delete next.psychology.entryPreviousStatus;
      delete next.psychology.openingCheck;
      next.updatedAt = stamp();
      if (await saveQuickTrade(next, current, {removed: action.id})) {
        notifyJournalSaved(next.asset + " · 已撤销进场确认");
      }
    }
    if (btn.dataset.action === "edit") {
      if (t.psychology?.quickRecord) quickRecord.openEdit(t);
      else tradeEditor.startEdit(t);
    }
    if (btn.dataset.action === "edit-event") {
      const action = t.actions.find((item) => item.id === btn.dataset.eventId);
      const row = btn.closest(".event");
      if (action && row) row.innerHTML = list.editEventMarkup(action);
    }
    if (btn.dataset.action === "cancel-event-edit") render();
    if (btn.dataset.action === "delete") {
      if (okxLive.configured && changesPosition(t.psychology?.decisionCheck?.action)) return;
      if (t.psychology?.processReview?.archivedAt && t.id !== state.archivedEditingId) return;
      const what = changesPosition(t.psychology?.decisionCheck?.action) ? "这条加减仓记录" : `${t.asset} 的整笔记录及其操作流水`;
      if (!(await confirmTradeDeletion(btn, `删除${what}？此操作无法撤销。`)) ||
        !state.trades.some(trade => trade.id === t.id)) return;
      try {
        const deleted = await session.deleteTrade(t.id);
        if (!deleted.ok) return;
        render();
        notifySaved("记录已删除");
      } catch (error) { reportError(error); alert(error.message); }
    }
    if (btn.dataset.action === "remove-event") {
      if (!(await confirmTradeDeletion(btn, "删除这条操作及其盈亏记录？"))) return;
      const eventId = btn.dataset.eventId;
      const current = state.trades.find(item => item.id === t.id);
      const removedAction = current?.actions.find(a => a.id === eventId);
      if (!removedAction) return;
      const next = structuredClone(current);
      invalidateReview(next, removedAction.type, removedAction.pnl);
      next.actions = next.actions.filter(a => a.id !== eventId);
      next.updatedAt = stamp();
      if (await saveQuickTrade(next, current, {removed: eventId})) notifySaved("操作记录已删除");
      else notifyError("删除失败，请重试。");
    }
  });
  document.addEventListener("change", async (e) => {
    markReviewUnsaved(e.target);
    const actionType = e.target.closest('[data-action-form] [name="type"]');
    if (actionType) {
      const prompt = actionType.form.querySelector("[data-action-guidance]");
      prompt.textContent = actionType.value === "stop" ? "对照原定止损。这次调整由哪个价格或信号触发？如果是想多等一次反弹，重新核对调整后的预计亏损。" : "";
    }
    const statusSelect = e.target.closest("[data-status-for]");
    if (!statusSelect) return;
    const trade = state.trades.find((item) => item.id === statusSelect.dataset.statusFor);
    if (!trade) return;
    if (statusSelect.value === "open" && ["planned", "skipped"].includes(trade.status)) {
      statusSelect.value = trade.status;
      quickRecord.openPositionCheck(trade);
      return;
    }
    if (statusSelect.value === "skipped" && (trade.actions || []).some(a => ["entry", "add"].includes(a.type))) {
      alert("这笔已有进场流水，不能当作未持仓跳过。请使用已结束 / 已取消状态。"); render(); return;
    }
    const next = structuredClone(trade);
    next.status = statusSelect.value;
    statusSelect.value = trade.status;
    if (next.status === "cancelled" && !(await confirmSave(null, "确认将这笔交易标记为已取消？"))) return;
    next.psychology ||= {};
    next.psychology.opportunitySkipped = next.status === "skipped";
    if (next.status !== "closed") invalidateReview(next, "status");
    next.updatedAt = stamp();
    if (await saveQuickTrade(next, trade, {})) {
      notifyJournalSaved(next.asset + " · 状态已更新");
    }
  });
  document.addEventListener("submit", async (e) => {
    const form = e.target.closest("[data-position-record-edit], [data-process-review], [data-review-form], [data-event-edit], [data-action-form]");
    if (!form) return;
    e.preventDefault();
    if (!form.reportValidity() || form.dataset.saving) return;
    if (form.hasAttribute("data-position-record-edit")) {
      await editors.savePositionEdit(form);
      return;
    }
    const t = state.trades.find(trade => trade.id === (form.dataset.processReview || form.dataset.reviewForm ||
      form.dataset.actionForm || form.closest("[data-id]")?.dataset.id));
    if (!t) return;
    const fd = new FormData(form);
    const next = structuredClone(t);
    const delta = {};
    if (form.hasAttribute("data-review-form")) {
      const skip = t.status === "skipped" && !(t.actions || []).some(a => ["entry", "add"].includes(a.type));
      const netPnl = skip ? 0 : Number(fd.get("netPnl"));
      const discipline = String(fd.get("discipline"));
      if (String(fd.get("netPnl")).trim() === "" || !Number.isFinite(netPnl) || !Object.hasOwn(DISCIPLINES, discipline)) return;
      next.psychology = { ...t.psychology, result: {
        ...t.psychology?.result,
        ...decisionCards.comparisonData(fd, t),
        stale: false, netPnl, discipline,
        currency: String(fd.get("currency")).trim().toUpperCase(),
        context: String(fd.get("context")).trim(),
        deviation: String(fd.get("deviation")).trim(),
        biasTags: readBiasTags(fd.getAll("biasTags")),
        reviewedAt: stamp(),
      } };
      next.review = String(fd.get("review")).trim();
      next.status = skip ? "skipped" : "closed";
    }
    if (form.hasAttribute("data-event-edit") || form.hasAttribute("data-action-form")) {
      const editing = form.hasAttribute("data-event-edit");
      const action = editing ? next.actions.find(item => item.id === form.dataset.eventId) : { id: id() };
      const at = editing ? new Date(String(fd.get("at"))) : new Date();
      if (!action || !Number.isFinite(at.getTime())) return;
      if (editing) invalidateReview(next, action.type, action.pnl);
      const type = String(fd.get("type"));
      Object.assign(action, {
        at: at.toISOString(), type,
        note: String(fd.get("note")).trim(),
        size: String(fd.get("size") || "").trim(),
        price: String(fd.get("price") || "").trim(),
        pnl: type === "mark" ? null : editors.optionalNumber(fd.get("pnl")) ?? null,
        unrealizedPnl: editors.optionalNumber(fd.get("unrealizedPnl")) ?? null,
      });
      if (form.hasAttribute("data-pnl-mark")) {
        const review = t.psychology.processReview;
        if (type !== "mark" || action.unrealizedPnl == null || review?.archivedAt || review?.outcome === "noTrade" ||
            !["planned", "open"].includes(t.status)) return;
        next.status = "open";
      }
      if (!editing && ["entry", "add"].includes(type) && ["planned", "skipped"].includes(t.status)) {
        quickRecord.openPositionCheck(t, action);
        return;
      }
      invalidateReview(next, type, action.pnl);
      if (editing) delta.edited = action;
      else {
        next.actions.push(action);
        delta.added = action;
        if (type === "entry" || type === "add") { next.status = "open"; next.psychology.opportunitySkipped = false; }
        if (type === "exit" || type === "stopped") next.status = "closed";
        if (type === "cancel") next.status = "cancelled";
      }
    }
    form.dataset.saving = "true";
    try {
      if (fd.get("type") === "cancel" && !(await confirmSave(form, "确认取消这笔交易计划？"))) return;
      if (form.hasAttribute("data-process-review")) {
        await editors.saveDecisionReview({...Object.fromEntries(fd), biasTags: fd.getAll("biasTags")}, t);
      } else {
        next.updatedAt = stamp();
        if (await saveQuickTrade(next, t, delta)) {
          const label = form.hasAttribute("data-pnl-mark") ? "浮盈亏已保存"
            : form.hasAttribute("data-review-form") ? "复盘已保存" : "操作记录已保存";
          notifyJournalSaved(t.asset + " · " + label);
        }
      }
    } finally {
      delete form.dataset.saving;
    }
  });
}
