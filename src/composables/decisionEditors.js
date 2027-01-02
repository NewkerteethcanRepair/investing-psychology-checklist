import { currentExposure } from './portfolio.mjs';
import { changesPosition, positionRecordDetails, currentExitPlan, realizedPositionPnl } from './positionReviews.mjs';
import { stamp, $ } from './journalFormat';
import { canRecordExit } from './reconciliationReturns.mjs';
import { optionalNumber } from './journalSession.mjs';

export function mountDecisionEditors({
  session, state, saveQuickTrade, backfillEditor, archiveEditor,
  render, notifySaved, adjustmentEditor, drafts,
}) {
  async function savePositionEdit(form) {
    const trade = state.trades.find(t => t.id === form.dataset.positionRecordEdit);
    if (!trade || !changesPosition(trade.psychology?.decisionCheck?.action) || form.dataset.saving) return;
    const reasonOnly = form.dataset.reasonOnly === 'true' || !form.elements.size;
    const size = reasonOnly ? '' : form.elements.size.value.trim();
    if (!reasonOnly && form.elements.size.required && !size) {
      form.elements.size.focus();
      return;
    }
    const parentId = form.elements.parentTradeId?.value;
    const parent = parentId && state.trades.find(t => t.id === parentId);
    if (parentId && !parent) return;
    const next = structuredClone(trade);
    const check = next.psychology.decisionCheck;
    check.thought = form.elements.reason.value.trim();
    if (!reasonOnly) {
      const leverage = check.action === 'add' ? form.elements.addLeverage.valueAsNumber : check.leverage;
      check.leverage = leverage;
      delete check.positionExit;
      delete check.autoEstimates;
      if (check.action === 'reduce' && form.elements.realizedPnl) {
        const lockedPnl = optionalNumber(form.elements.realizedPnl.value.trim());
        if (lockedPnl !== undefined) check.realizedPnl = lockedPnl;
        else delete check.realizedPnl;
      }
      check[positionRecordDetails(trade).state === 'executed' ? 'actualSize' : 'changeSize'] = size;
    }
    if (parent) {
      check.parentTradeId = parent.id;
      next.asset = parent.asset;
    }
    next.updatedAt = stamp();
    form.dataset.saving = 'true';
    try {
      if (await saveQuickTrade(next, trade, {})) {
        notifySaved(next.asset + (reasonOnly ? ' · 原因/备注已保存' : ' · 修改已保存'));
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
      try {
        const res = await session.saveDecisionReview(fields, trade?.id || null, {
          isBackfill: true,
          sourceId: source?.id || null,
          expectedUserId: account,
        });
        if (!res.ok) return res.error || '保存失败，请重试。';
        render();
        notifySaved(res.label);
        return '';
      } catch (error) {
        return error?.message || '保存失败，请重试。';
      }
    }, source);
  }

  function openArchive(trade, { correctAmounts = false, suggestedPositionId = '' } = {}) {
    const review = trade.psychology.processReview || {};
    if (correctAmounts) {
      if (!review.archivedAt || !canRecordExit(trade)) return;
    } else if (review.archivedAt && trade.id !== state.archivedEditingId) return;
    const account = state.journalUser?.id;
    archiveEditor.value.open(trade, async fields => {
      try {
        const res = await session.archiveDecision(trade.id, fields, {
          correctAmounts,
          expectedUserId: account,
        });
        if (!res.ok) return res.error || '保存失败，请重试。';
        render();
        if (correctAmounts) {
          const entry = $(`#review-reconciliation [data-id="${CSS.escape(res.trade.id)}"] .archive-entry`);
          if (entry) entry.open = true;
        }
        notifySaved(res.label);
        return '';
      } catch (error) {
        return error?.message || '保存失败，请重试。';
      }
    }, {
      correctAmounts,
      suggestedPositionId,
      matches: session.getPositionMatches(trade),
      getMatches: () => session.getPositionMatches(state.trades.find(t => t.id === trade.id) || trade),
      draft: drafts.read('review:' + trade.id),
      realizedPnl: realizedPositionPnl(trade, state.trades).total,
    });
  }

  function openAdjustments(trade) {
    if (trade.psychology.processReview?.archivedAt && trade.id !== state.archivedEditingId) return;
    const account = state.journalUser?.id;
    const key = 'adjustment:' + trade.id;
    const exposure = currentExposure(trade, state.trades);
    const rawEntry = Number(trade.psychology?.decisionCheck?.entryPrice);
    const entryPrice = Number.isFinite(rawEntry) && rawEntry > 0 ? rawEntry : null;
    adjustmentEditor.value.open(trade.psychology.exitAdjustments, async adjustments => {
      try {
        const res = await session.saveExitAdjustments(trade.id, adjustments, { expectedUserId: account });
        if (!res.ok) return res.error || '保存失败，请重试。';
        render();
        notifySaved(res.label);
        return '';
      } catch (error) {
        return error?.message || '保存失败，请重试。';
      }
    }, {
      draft: drafts.read(key),
      position: { direction: trade.direction || '', entryPrice, notional: exposure.notional },
      getPlan: items => currentExitPlan(trade, state.trades, items),
      write: value => account === state.journalUser?.id && drafts.write(key, value),
    });
  }

  async function saveDecisionReview(fields, previous, isBackfill = false, source = null) {
    try {
      const res = await session.saveDecisionReview(fields, previous?.id || null, {
        isBackfill,
        sourceId: source?.id || null,
      });
      if (!res.ok) return false;
      render();
      notifySaved(res.label);
      return true;
    } catch {
      return false;
    }
  }

  return { savePositionEdit, openBackfill, openArchive, openAdjustments, optionalNumber, saveDecisionReview };
}
