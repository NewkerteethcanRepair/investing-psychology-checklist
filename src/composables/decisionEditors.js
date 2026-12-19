import {positionMatches, applyMatch} from './positionMatches.mjs';
import { currentExposure } from './addPosition.mjs';
import { changesPosition, positionRecordDetails, currentExitPlan } from './positionReviews.mjs';
import { readPositionExit, newBackfillActions, legacyExitActions, outcomes, exitPlanFields } from './decisionFields.mjs';
import { stamp, today, $, id } from './journalFormat';
import { canRecordExit, tradeDirections, rememberInitialAmounts, readExpectedPnl } from './reconciliationReturns.mjs';
import { updateExitReview } from './exitReview.mjs';
import { executionChoices } from './journalDrafts.mjs';
import { readBiasTags } from './reviewBiases';

export function mountDecisionEditors({
  state, saveQuickTrade, backfillEditor, archiveEditor,
  render, quickRecord, adjustmentEditor, drafts,
}) {
  async function savePositionEdit(form) {
    const trade = state.trades.find(t => t.id === form.dataset.positionRecordEdit);
    if (!trade || !changesPosition(trade.psychology?.decisionCheck?.action) || form.dataset.saving) return;
    const size = form.elements.size.value.trim();
    if (form.elements.size.required && !size) {
      form.elements.size.focus();
      return;
    }
    const parentId = form.elements.parentTradeId?.value;
    const parent = parentId && state.trades.find(t => t.id === parentId);
    if (parentId && !parent) return;
    const next = structuredClone(trade);
    const check = next.psychology.decisionCheck;
    const exit = readPositionExit(form);
    const leverage = check.action === "add" ? form.elements.addLeverage.valueAsNumber : check.leverage;
    const resized = size !== positionRecordDetails(trade).size || leverage !== check.leverage || Boolean(parent);
    for (const [level, amount] of [["stop", "riskAtStop"], ["takeProfit", "profitAtTake"]]) {
      if ((resized || exit[level] !== check.positionExit?.[level]) && exit[amount] === check.positionExit?.[amount]) delete exit[amount];
    }
    check.autoEstimates = (check.autoEstimates || []).filter(key => exit[key] && exit[key] === check.positionExit?.[key]);
    check.leverage = leverage;
    check.positionExit = exit;
    check.thought = form.elements.reason.value.trim();
    check[positionRecordDetails(trade).state === "executed" ? "actualSize" : "changeSize"] = size;
    if (parent) {
      check.parentTradeId = parent.id;
      next.asset = parent.asset;
    }
    next.updatedAt = stamp();
    form.dataset.saving = "true";
    try {
      if (await saveQuickTrade(next, trade, {})) {
        quickRecord.notifySaved(next.asset + " · 修改已保存");
      }
    } finally {
      delete form.dataset.saving;
    }
  }
  function openBackfill(trade, source = null) {
    if (changesPosition(trade?.psychology.decisionCheck?.action)) return;
    if (trade?.psychology.processReview?.archivedAt && trade.id !== state.archivedEditingId) return;
    const account = state.journalUser?.id;
    backfillEditor.value.open(trade, async fields => {
      if (state.journalUser?.id !== account) return "账户已切换，请重新打开补录。";
      const current = trade ? state.trades.find(t => t.id === trade.id) : null;
      if (trade && !current) return "找不到这条补录记录。";
      if (!fields.date || fields.date > today()) return "请选择今天或更早的日期。";
      const existingAction = current?.psychology.decisionCheck?.action;
      if (current?.psychology.processReview?.positionId && (fields.outcome === "noTrade" || fields.action !== existingAction ||
          fields.asset.trim() !== current.asset || fields.direction !== current.direction || fields.date !== current.date)) {
        return "这笔复盘已关联 OKX 仓位。请先在更正盈亏中清除关联并核对金额，再修改交易信息。";
      }
      if (!Object.hasOwn(newBackfillActions, fields.action) &&
        !(fields.action === existingAction && Object.hasOwn(legacyExitActions, existingAction))) {
        return "请选择补录操作。";
      }
      if (source) {
        if (!state.trades.includes(source) || state.trades.some(t => t.psychology?.processReview?.positionId === source.id)) return "仓位已更新或已关联，请返回重新检查。";
        if (!['entry','reentry'].includes(fields.action) || fields.outcome === 'noTrade') return "请选择开仓或重新开仓，并填写实际执行情况。";
      }
      return await saveDecisionReview(fields, current, true, source) ? "" : "保存失败，请重试。";
    }, source);
  }
  function openArchive(trade, { correctAmounts = false } = {}) {
    const review = trade.psychology.processReview || {};
    if (correctAmounts) {
      if (!review.archivedAt || !canRecordExit(trade)) return;
    } else if (review.archivedAt && trade.id !== state.archivedEditingId) return;
    const account = state.journalUser?.id;
    archiveEditor.value.open(trade, async fields => {
      if (state.journalUser?.id !== account) return "账户已切换，请重新打开这条决策。";
      if (!state.trades.includes(trade)) return "记录已更新，请重新打开。";
      if (!correctAmounts && review.archivedAt && trade.id !== state.archivedEditingId) return "请重新进入更正。";
      const next = structuredClone(trade);
      const at = stamp();
      if (fields.unified) {
        const keepLegacy = fields.execution === review.outcome && !Object.hasOwn(executionChoices, fields.execution);
        const outcome = keepLegacy ? fields.execution : executionChoices[fields.execution]?.[1];
        if (!Object.hasOwn(outcomes, outcome)) return "请选择实际执行情况。";
        if (outcome === "noTrade" && next.psychology.decisionCheck?.executedAt) return "已实际开仓的记录不能标记为没有执行。";
        next.psychology.processReview = {
          ...review,
          execution: keepLegacy ? undefined : fields.execution,
          outcome,
          evidence: (fields.evidence || "").trim(),
          lesson: (fields.lesson || "").trim(),
          biasTags: readBiasTags(fields.biasTags),
          at,
        };
        const nextReview = next.psychology.processReview;
        if (outcome !== "noTrade") {
          next.psychology.exitReview = updateExitReview(trade.psychology.exitReview, fields);
          nextReview.actualPnl = optionalNumber(fields.actualPnl);
          if (fields.positionId !== review.positionId || nextReview.actualPnl !== review.actualPnl) {
            const error = applyMatch(trade, state.trades, nextReview, fields.positionId);
            if (error) return error;
          }
        } else {
          delete nextReview.actualPnl;
          delete nextReview.positionId;
          next.status = "skipped";
          next.psychology.opportunitySkipped = true;
        }
        if (fields.archive) {
          if (outcome !== "noTrade" && (next.status === "open" || next.psychology.decisionCheck?.executedAt || canRecordExit(next))) {
            next.status = "closed";
          }
          nextReview.archivedAt ||= at;
        }
        next.updatedAt = at;
        if (!(await saveQuickTrade(next, trade, {}, () => {
          drafts.write("review:" + next.id, null);
          render();
        }))) return "保存失败，请重试。";
        quickRecord.notifySaved(next.asset + (fields.archive ? " · 平仓复盘已归档" : " · 复盘已保存"));
        return "";
      }
      const archivedReview = next.psychology.processReview;
      if (canRecordExit(trade)) {
        if (correctAmounts) {
          if (Object.hasOwn(fields, "correctedRiskAtStop")) archivedReview.correctedRiskAtStop = fields.correctedRiskAtStop;
        } else {
          next.psychology.exitReview = updateExitReview(trade.psychology.exitReview, fields);
        }
        archivedReview.actualPnl = optionalNumber(fields.actualPnl);
        if (fields.positionId !== review.positionId || archivedReview.actualPnl !== review.actualPnl) {
          const error = applyMatch(trade, state.trades, archivedReview, fields.positionId);
          if (error) return error;
        }
      }
      if (!correctAmounts && (next.status === "open" || next.psychology.decisionCheck?.executedAt) && canRecordExit(trade)) next.status = "closed";
      archivedReview.archivedAt ||= at;
      next.updatedAt = at;
      if (!(await saveQuickTrade(next, trade, {}, () => {
        state.archivedEditingId = null;
        render();
        if (correctAmounts) {
          const entry = $(`#review-reconciliation [data-id="${CSS.escape(next.id)}"] .archive-entry`);
          if (entry) entry.open = true;
        }
      }))) return "保存失败，请重试。";
      quickRecord.notifySaved(next.asset + (review.archivedAt ? " · 更正已保存" : " · 复盘已归档"));
      return "";
    }, { correctAmounts, matches: positionMatches(trade, state.trades), draft: drafts.read("review:" + trade.id) });
  }
  function openAdjustments(trade) {
    if (trade.psychology.processReview?.archivedAt && trade.id !== state.archivedEditingId) return;
    const account = state.journalUser?.id;
    const key = "adjustment:" + trade.id;
    const exposure = currentExposure(trade, state.trades);
    const rawEntry = Number(trade.psychology?.decisionCheck?.entryPrice);
    const entryPrice = Number.isFinite(rawEntry) && rawEntry > 0 ? rawEntry : null;
    adjustmentEditor.value.open(trade.psychology.exitAdjustments, async adjustments => {
      if (state.journalUser?.id !== account) return "账户已切换，请重新打开这条决策。";
      const current = state.trades.find(t => t.id === trade.id);
      if (!current) return "找不到这条决策。";
      const next = structuredClone(current);
      next.psychology.exitAdjustments = adjustments;
      next.updatedAt = stamp();
      const saved = await saveQuickTrade(next, current, {});
      if (!saved) return "保存失败，请重试。";
      quickRecord.notifySaved(next.asset + " · 调整记录已保存");
      return "";
    }, {
      draft: drafts.read(key),
      position: { direction: trade.direction || "", entryPrice, notional: exposure.notional },
      getPlan: items => currentExitPlan(trade, state.trades, items),
      write: value => account === state.journalUser?.id && drafts.write(key, value),
    });
  }
  function optionalNumber(value) {
    if (value == null || value === "") return undefined;
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
  }
  async function saveDecisionReview(fields, previous, isBackfill = false, source = null) {
    const {lesson, date, asset, action, biasTags} = fields;
    const keepLegacy = !isBackfill && fields.execution === previous?.psychology.processReview?.outcome;
    const outcome = isBackfill ? fields.outcome : keepLegacy ? fields.execution : executionChoices[fields.execution]?.[1];
    if (!Object.hasOwn(outcomes, outcome) || changesPosition(previous?.psychology.decisionCheck?.action)) return false;
    if (outcome === "noTrade" && previous?.psychology.decisionCheck?.executedAt) return false;
    const review = previous?.psychology.processReview;
    if (review?.archivedAt && previous.id !== state.archivedEditingId) return false;
    const at = stamp();
    const next = previous ? structuredClone(previous) : {id: id(), createdAt: at, actions: [], maxRisk: null, psychology: {}};
    if (isBackfill) {
      next.date = date;
      next.asset = asset.trim();
      next.status = outcome === "noTrade" ? "skipped" : previous?.status === "open" ? "open" : "closed";
      next.psychology.stage = "after";
      next.psychology.recordedAt ||= at;
      next.psychology.opportunitySkipped = outcome === "noTrade";
      next.direction = Object.hasOwn(tradeDirections, fields.direction) ? fields.direction : "";
      const leverage = optionalNumber(fields.leverage);
      next.psychology.decisionCheck = {...next.psychology.decisionCheck, action, leverage: leverage >= 1 ? leverage : undefined};
      const check = next.psychology.decisionCheck;
      const levels = Object.fromEntries(Object.keys(exitPlanFields).map(key => [key, String(fields[key] ?? "").trim()]));
      if (Object.keys(levels).some(key => levels[key] !== (check.plan?.[key] ?? ""))) {
        if (check.plan) check.originalPlan ||= check.plan;
        check.plan = {...check.plan, ...levels, checkedAt: ""};
        if (!Object.values(check.plan).some(Boolean)) delete check.plan;
        rememberInitialAmounts(check, previous?.psychology.decisionCheck);
      }
    }
    next.psychology.processReview = {
      ...review,
      ...(!isBackfill && {execution: keepLegacy ? undefined : fields.execution, evidence: fields.evidence.trim()}),
      outcome,
      lesson: (lesson || "").trim(),
      biasTags: readBiasTags(biasTags),
      at,
    };
    if (isBackfill) {
      const expectedPnl = optionalNumber(fields.expectedPnl);
      const nextReview = next.psychology.processReview;
      if (source) {
        next.psychology.decisionCheck.executedAt = source.psychology.positionHistory.openedAt;
        nextReview.actualPnl = source.psychology.positionHistory.net;
        if (applyMatch(next, state.trades, nextReview, source.id)) return false;
      }
      if (expectedPnl !== undefined) {
        nextReview.expectedResult = expectedPnl > 0 ? "win" : expectedPnl < 0 ? "loss" : "flat";
        nextReview.expectedAmount = Math.abs(expectedPnl);
      } else if (readExpectedPnl(review) !== null) {
        delete nextReview.expectedResult;
        delete nextReview.expectedAmount;
      }
    }
    next.updatedAt = at;
    const refresh = review?.archivedAt ? () => {
      state.archivedEditingId = null;
      render();
    } : render;
    if (!(await saveQuickTrade(next, previous, {}, () => {
      drafts.write("review:" + next.id, null);
      refresh();
    }))) return false;
    quickRecord.notifySaved(next.asset + (isBackfill ? " · 补录已保存" : " · 决策复盘已保存"));
    return true;
  }
  return { savePositionEdit, openBackfill, openArchive, openAdjustments, optionalNumber, saveDecisionReview };
}
