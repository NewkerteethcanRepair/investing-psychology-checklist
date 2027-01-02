// Deep domain module for Journal Session state, write serialization, and record commands.
// Pure ESM with zero DOM or Vue dependencies; persistence and local draft storage sit behind seams.

import { canAttachPositionReview, changesPosition, parentTradeId } from './positionReviews.mjs';
import { validateOrderHistory, orderHistoryFromTrades, mergePositionCsv } from './journalIngestion.mjs';
import { overlappingExecutions, reconcileExecutions, buildOrderExecutions } from './orderExecutions.mjs';
import { positionMatches, applyMatch, linkedPositionIds } from './positionMatches.mjs';
import { canRecordExit, tradeDirections, rememberInitialAmounts, readExpectedPnl } from './reconciliationReturns.mjs';
import { newBackfillActions, legacyExitActions, outcomes, exitPlanFields } from './decisionFields.mjs';
import { executionChoices } from './journalDrafts.mjs';
import { updateExitReview } from './exitReview.mjs';
import { readBiasTags } from './reviewBiases.mjs';
import { normalizeAssetInput } from './entryDecision.mjs';

function cloneValue(value) {
  if (typeof globalThis.structuredClone === 'function') return globalThis.structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

export function optionalNumber(value) {
  if (value == null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function defaultToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function createJournalSession({
  persistence = null,
  drafts = null,
  clock = () => new Date().toISOString(),
  today = defaultToday,
  createId = () => `t_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  onChange = () => {},
} = {}) {
  const state = {
    trades: [],
    orderHistory: null,
    storedOrders: false,
    repairNeeded: false,
    ruleTemplates: [],
    editingId: null,
    archivedEditingId: null,
    journalReady: false,
    writingJournal: false,
    journalUser: null,
    journal: persistence,
  };

  function setPersistence(adapter) {
    state.journal = adapter;
  }

  function ensureAccount(expectedUserId, message = '账户已切换，请重新操作。') {
    if (expectedUserId !== undefined && state.journalUser?.id !== expectedUserId) {
      return message;
    }
    return '';
  }

  async function runWrite(task, { expectedUserId } = {}) {
    if (!state.journalReady || !state.journalUser || !state.journal) {
      throw new Error('日志尚未就绪，请检查上方存储状态。');
    }
    if (state.writingJournal) {
      throw new Error('另一项保存操作正在进行，请稍后重试。');
    }
    const accountErr = ensureAccount(expectedUserId);
    if (accountErr) throw new Error(accountErr);
    state.writingJournal = true;
    try {
      return await task();
    } finally {
      state.writingJournal = false;
    }
  }

  async function load() {
    if (!state.journal) throw new Error('尚未配置日志存储适配器。');
    const data = await state.journal.load();
    const history = data.orders ? validateOrderHistory(data.orders) : orderHistoryFromTrades(data.trades);
    const firstReady = !state.journalReady;
    state.journalUser = data.user;
    state.trades = Array.isArray(data.trades) ? data.trades : [];
    state.orderHistory = history;
    state.storedOrders = Boolean(data.orders);
    state.repairNeeded = Boolean(history) && overlappingExecutions(state.trades);
    state.ruleTemplates = Array.isArray(data.templates) ? data.templates : [];
    state.journalReady = true;
    onChange('load', { firstReady });
    return { firstReady, user: state.journalUser, trades: state.trades };
  }

  async function saveTrade(trade, previous = null) {
    await runWrite(async () => {
      const index = previous ? state.trades.indexOf(previous) : 0;
      if (index < 0) throw new Error('记录已更新，请重新打开。');
      const parent = parentTradeId(trade);
      if (parent && (!previous || parentTradeId(previous) !== parent) &&
        !state.trades.some(t => t.id === parent && canAttachPositionReview(t, trade.id))) {
        throw new Error('这笔原交易已不可关联，请重新选择。');
      }
      if (parent && state.trades.some(t => parentTradeId(t) === trade.id)) {
        throw new Error('这笔交易已有加减仓记录，请从卡片内补录新的操作。');
      }
      await state.journal.save({ trades: [trade] });
      state.trades.splice(index, previous ? 1 : 0, trade);
    });
    onChange('saveTrade', { trade });
    return trade;
  }

  async function saveBatch(entries) {
    if (!Array.isArray(entries) || !entries.length) return [];
    await runWrite(async () => {
      await state.journal.save({ trades: entries });
      state.trades.unshift(...entries);
    });
    onChange('saveBatch', { entries });
    return entries;
  }

  async function saveTemplate(template) {
    await runWrite(async () => {
      const next = [...state.ruleTemplates, template];
      await state.journal.save({ templates: next });
      state.ruleTemplates = next;
    });
    onChange('saveTemplate', { template });
    return template;
  }

  async function deleteTrade(tradeId) {
    const target = state.trades.find(t => t.id === tradeId);
    if (!target) return { ok: false, error: '找不到该记录。' };
    if (target.psychology?.processReview?.archivedAt && target.id !== state.archivedEditingId) {
      return { ok: false, error: '已归档记录需要先进入更正状态才可删除。' };
    }
    await runWrite(async () => {
      await state.journal.save({ remove: [target.id] });
      drafts?.clear?.(target.id);
      state.trades = state.trades.filter(t => t.id !== target.id);
      if (state.archivedEditingId === target.id) state.archivedEditingId = null;
    });
    onChange('deleteTrade', { tradeId: target.id });
    return { ok: true, trade: target };
  }

  async function archiveDecision(tradeId, fields, { correctAmounts = false, expectedUserId } = {}) {
    const accountErr = ensureAccount(expectedUserId, '账户已切换，请重新打开这条决策。');
    if (accountErr) return { ok: false, error: accountErr };
    const trade = state.trades.find(t => t.id === tradeId);
    if (!trade) return { ok: false, error: '记录已更新，请重新打开。' };
    const review = trade.psychology?.processReview || {};
    if (correctAmounts) {
      if (!review.archivedAt || !canRecordExit(trade)) {
        return { ok: false, error: '该记录不支持更正盈亏。' };
      }
    } else if (review.archivedAt && trade.id !== state.archivedEditingId) {
      return { ok: false, error: '请重新进入更正。' };
    }

    const next = cloneValue(trade);
    const at = clock();

    if (fields.unified) {
      const keepLegacy = fields.execution === review.outcome && !Object.hasOwn(executionChoices, fields.execution);
      const outcome = keepLegacy ? fields.execution : executionChoices[fields.execution]?.[1];
      if (!Object.hasOwn(outcomes, outcome)) return { ok: false, error: '请选择实际执行情况。' };
      if (outcome === 'noTrade' && next.psychology.decisionCheck?.executedAt) {
        return { ok: false, error: '已实际开仓的记录不能标记为没有执行。' };
      }
      next.psychology.processReview = {
        ...review,
        execution: keepLegacy ? undefined : fields.execution,
        outcome,
        evidence: (fields.evidence || '').trim(),
        lesson: (fields.lesson || '').trim(),
        biasTags: readBiasTags(fields.biasTags),
        at,
      };
      const nextReview = next.psychology.processReview;
      if (outcome !== 'noTrade') {
        next.psychology.exitReview = updateExitReview(trade.psychology.exitReview, {
          method: fields.method || '',
          firstPercent: fields.firstPercent,
          motive: fields.motive || '',
          note: fields.note || '',
        });
        nextReview.actualPnl = optionalNumber(fields.actualPnl);
        const nextIds = Array.isArray(fields.positionIds)
          ? fields.positionIds
          : (fields.positionId ? [fields.positionId] : []);
        const prevIds = linkedPositionIds(review);
        if (JSON.stringify(nextIds) !== JSON.stringify(prevIds) || nextReview.actualPnl !== review.actualPnl) {
          const error = applyMatch(trade, state.trades, nextReview, nextIds);
          if (error) return { ok: false, error };
        }
      } else {
        delete nextReview.actualPnl;
        delete nextReview.positionId;
        delete nextReview.positionIds;
        next.status = 'skipped';
        next.psychology.opportunitySkipped = true;
      }
      if (fields.archive) {
        if (!review.archivedAt) nextReview.previousStatus = trade.status;
        if (outcome !== 'noTrade' && (next.status === 'open' || next.psychology.decisionCheck?.executedAt || canRecordExit(next))) {
          next.status = 'closed';
        }
        nextReview.archivedAt ||= at;
      }
      next.updatedAt = at;
      await saveTrade(next, trade);
      drafts?.write?.('review:' + next.id, null);
      onChange('archiveDecision', { trade: next, archived: Boolean(fields.archive), correctAmounts: false });
      return {
        ok: true,
        trade: next,
        label: next.asset + (fields.archive ? ' · 复盘已归档' : ' · 复盘已保存'),
      };
    }

    const archivedReview = next.psychology.processReview;
    if (canRecordExit(trade)) {
      if (correctAmounts) {
        if (Object.hasOwn(fields, 'correctedRiskAtStop')) {
          archivedReview.correctedRiskAtStop = fields.correctedRiskAtStop;
        }
      } else {
        next.psychology.exitReview = updateExitReview(trade.psychology.exitReview, {
          method: fields.method || '',
          firstPercent: fields.firstPercent,
          motive: fields.motive || '',
          note: fields.note || '',
        });
      }
      archivedReview.actualPnl = optionalNumber(fields.actualPnl);
      const nextIds = Array.isArray(fields.positionIds)
        ? fields.positionIds
        : (fields.positionId ? [fields.positionId] : []);
      const prevIds = linkedPositionIds(review);
      if (JSON.stringify(nextIds) !== JSON.stringify(prevIds) || archivedReview.actualPnl !== review.actualPnl) {
        const error = applyMatch(trade, state.trades, archivedReview, nextIds);
        if (error) return { ok: false, error };
      }
    }
    if (!review.archivedAt) archivedReview.previousStatus = trade.status;
    if (!correctAmounts && (next.status === 'open' || next.psychology.decisionCheck?.executedAt) && canRecordExit(trade)) {
      next.status = 'closed';
    }
    archivedReview.archivedAt ||= at;
    next.updatedAt = at;
    await saveTrade(next, trade);
    state.archivedEditingId = null;
    onChange('archiveDecision', { trade: next, archived: true, correctAmounts });
    return {
      ok: true,
      trade: next,
      label: next.asset + (review.archivedAt ? ' · 更正已保存' : ' · 复盘已归档'),
    };
  }

  async function unarchiveDecision(tradeId, { expectedUserId } = {}) {
    const accountErr = ensureAccount(expectedUserId, '账户已切换，请重新打开这条决策。');
    if (accountErr) return { ok: false, error: accountErr };
    const trade = state.trades.find(t => t.id === tradeId);
    if (!trade) return { ok: false, error: '记录已更新，请重新打开。' };
    const review = trade.psychology?.processReview;
    if (!review?.archivedAt) return { ok: false, error: '这条记录尚未归档。' };

    const next = cloneValue(trade);
    const nextReview = next.psychology.processReview;
    const prevStatus = nextReview.previousStatus;
    delete nextReview.archivedAt;
    delete nextReview.previousStatus;

    const validStatuses = ['planned', 'open', 'closed', 'skipped', 'cancelled'];
    if (validStatuses.includes(prevStatus)) {
      next.status = prevStatus;
    } else {
      const isBackfill = next.psychology.stage === 'after' && !next.psychology.decisionCheck?.executedAt;
      if (!isBackfill) {
        if (next.status === 'closed') {
          next.status = next.psychology.decisionCheck?.executedAt ? 'open' : 'planned';
        } else if (next.status === 'skipped' && nextReview.outcome === 'noTrade') {
          next.status = 'planned';
        }
      }
    }
    next.psychology.opportunitySkipped = next.status === 'skipped';
    next.updatedAt = clock();

    await saveTrade(next, trade);
    if (state.archivedEditingId === trade.id) state.archivedEditingId = null;
    onChange('unarchiveDecision', { trade: next });
    return {
      ok: true,
      trade: next,
      label: next.asset + ' · 已撤回归档，可重新复盘',
    };
  }

  async function saveDecisionReview(fields, previousId = null, { isBackfill = false, sourceId = null, expectedUserId } = {}) {
    const accountErr = ensureAccount(expectedUserId, '账户已切换，请重新打开补录。');
    if (accountErr) return { ok: false, error: accountErr };

    const previous = previousId ? state.trades.find(t => t.id === previousId) : null;
    if (previousId && !previous) return { ok: false, error: '找不到这条补录记录。' };

    const source = sourceId ? state.trades.find(t => t.id === sourceId) : null;
    if (isBackfill) {
      if (!fields.date || fields.date > today()) return { ok: false, error: '请选择今天或更早的日期。' };
      const existingAction = previous?.psychology.decisionCheck?.action;
      if (previous?.psychology.processReview?.positionId && (
        fields.outcome === 'noTrade' || fields.action !== existingAction ||
        normalizeAssetInput(fields.asset) !== normalizeAssetInput(previous.asset) ||
        fields.direction !== previous.direction || fields.date !== previous.date
      )) {
        return { ok: false, error: '这笔复盘已关联 OKX 仓位。请先在更正盈亏中清除关联并核对金额，再修改交易信息。' };
      }
      if (!Object.hasOwn(newBackfillActions, fields.action) &&
        !(fields.action === existingAction && Object.hasOwn(legacyExitActions, existingAction))) {
        return { ok: false, error: '请选择补录操作。' };
      }
      if (sourceId) {
        if (!source || state.trades.some(t => linkedPositionIds(t.psychology?.processReview).includes(source.id))) {
          return { ok: false, error: '仓位已更新或已关联，请返回重新检查。' };
        }
        if (!['entry', 'reentry'].includes(fields.action) || fields.outcome === 'noTrade') {
          return { ok: false, error: '请选择开仓或重新开仓，并填写实际执行情况。' };
        }
      }
    }

    const { lesson, date, asset, action, biasTags } = fields;
    const keepLegacy = !isBackfill && fields.execution === previous?.psychology.processReview?.outcome;
    const outcome = isBackfill ? fields.outcome : keepLegacy ? fields.execution : executionChoices[fields.execution]?.[1];
    if (!Object.hasOwn(outcomes, outcome) || changesPosition(previous?.psychology.decisionCheck?.action)) {
      return { ok: false, error: '请选择实际执行情况。' };
    }
    if (outcome === 'noTrade' && previous?.psychology.decisionCheck?.executedAt) {
      return { ok: false, error: '已实际开仓的记录不能标记为没有执行。' };
    }
    const review = previous?.psychology.processReview;
    if (review?.archivedAt && previous.id !== state.archivedEditingId) {
      return { ok: false, error: '记录已归档，请先进入更正模式。' };
    }

    const at = clock();
    const next = previous ? cloneValue(previous) : { id: createId(), createdAt: at, actions: [], maxRisk: null, psychology: {} };
    if (isBackfill) {
      next.date = date;
      next.asset = normalizeAssetInput(asset);
      next.status = outcome === 'noTrade' ? 'skipped' : previous?.status === 'open' ? 'open' : 'closed';
      next.psychology.stage = 'after';
      next.psychology.recordedAt ||= at;
      next.psychology.opportunitySkipped = outcome === 'noTrade';
      next.direction = Object.hasOwn(tradeDirections, fields.direction) ? fields.direction : '';
      const leverage = optionalNumber(fields.leverage);
      next.psychology.decisionCheck = { ...next.psychology.decisionCheck, action, leverage: leverage >= 1 ? leverage : undefined };
      const check = next.psychology.decisionCheck;
      const levels = Object.fromEntries(Object.keys(exitPlanFields).map(key => [key, String(fields[key] ?? '').trim()]));
      if (Object.keys(levels).some(key => levels[key] !== (check.plan?.[key] ?? ''))) {
        if (check.plan) check.originalPlan ||= check.plan;
        check.plan = { ...check.plan, ...levels, checkedAt: '' };
        if (!Object.values(check.plan).some(Boolean)) delete check.plan;
        rememberInitialAmounts(check, previous?.psychology.decisionCheck);
      }
    }
    next.psychology.processReview = {
      ...review,
      ...(!isBackfill && { execution: keepLegacy ? undefined : fields.execution, evidence: (fields.evidence || '').trim() }),
      outcome,
      lesson: (lesson || '').trim(),
      biasTags: readBiasTags(biasTags),
      at,
    };
    if (isBackfill) {
      const expectedPnl = optionalNumber(fields.expectedPnl);
      const nextReview = next.psychology.processReview;
      if (source) {
        next.psychology.decisionCheck.executedAt = source.psychology.positionHistory.openedAt;
        nextReview.actualPnl = source.psychology.positionHistory.net;
        const matchErr = applyMatch(next, state.trades, nextReview, source.id);
        if (matchErr) return { ok: false, error: matchErr };
      }
      if (expectedPnl !== undefined) {
        nextReview.expectedResult = expectedPnl > 0 ? 'win' : expectedPnl < 0 ? 'loss' : 'flat';
        nextReview.expectedAmount = Math.abs(expectedPnl);
      } else if (readExpectedPnl(review) !== null) {
        delete nextReview.expectedResult;
        delete nextReview.expectedAmount;
      }
    }
    next.updatedAt = at;
    await saveTrade(next, previous);
    drafts?.write?.('review:' + next.id, null);
    if (review?.archivedAt) state.archivedEditingId = null;
    onChange('saveDecisionReview', { trade: next, isBackfill });
    return {
      ok: true,
      trade: next,
      label: next.asset + (isBackfill ? ' · 补录已保存' : ' · 决策复盘已保存'),
    };
  }

  async function saveExitAdjustments(tradeId, adjustments, { expectedUserId } = {}) {
    const accountErr = ensureAccount(expectedUserId, '账户已切换，请重新打开这条决策。');
    if (accountErr) return { ok: false, error: accountErr };
    const current = state.trades.find(t => t.id === tradeId);
    if (!current) return { ok: false, error: '找不到这条决策。' };
    if (current.psychology?.processReview?.archivedAt && current.id !== state.archivedEditingId) {
      return { ok: false, error: '记录已归档，请先进入更正模式。' };
    }
    const next = cloneValue(current);
    next.psychology.exitAdjustments = adjustments;
    next.updatedAt = clock();
    await saveTrade(next, current);
    return { ok: true, trade: next, label: next.asset + ' · 调整记录已保存' };
  }

  async function importPositions(positions, { expectedUserId } = {}) {
    return runWrite(async () => {
      const previous = new Map(state.trades.map(t => [t.id, t]));
      const merged = mergePositionCsv(state.trades, positions);
      const changed = merged.filter(t => previous.get(t.id) !== t);
      if (changed.length) await state.journal.save({ trades: changed });
      const added = merged.length - state.trades.length;
      state.trades = merged;
      onChange('importPositions', { added, updated: changed.length - added });
      return { added, count: changed.length, updated: changed.length - added };
    }, { expectedUserId });
  }

  async function writeOrderHistory(data) {
    validateOrderHistory(data);
    const update = reconcileExecutions(state.trades, buildOrderExecutions(data));
    await state.journal.save({ orders: data, trades: update.trades, remove: update.remove });
    state.trades = update.records;
    state.repairNeeded = false;
    state.orderHistory = data;
    state.storedOrders = true;
    onChange('writeOrderHistory', { data });
    return update;
  }

  async function restoreSnapshot(change, { expectedUserId } = {}) {
    return runWrite(async () => {
      if (change && Object.keys(change).length > 0) {
        await state.journal.save(change);
      }
      await load();
      onChange('restoreSnapshot', { change });
      return { count: state.trades.length };
    }, { expectedUserId });
  }

  async function clearAll({ expectedUserId } = {}) {
    await runWrite(async () => {
      await state.journal.save({
        clear: true,
        ...(state.orderHistory && !state.storedOrders ? { orders: state.orderHistory } : {}),
      });
      state.editingId = null;
      state.archivedEditingId = null;
      drafts?.clear?.();
      await load();
    }, { expectedUserId });
    onChange('clearAll', {});
  }

  return {
    state,
    getVersion: () => state.journal?.currentVersion?.() || '',
    setPersistence,
    runWrite,
    load,
    saveTrade,
    saveBatch,
    saveTemplate,
    deleteTrade,
    archiveDecision,
    unarchiveDecision,
    saveDecisionReview,
    saveExitAdjustments,
    importPositions,
    writeOrderHistory,
    restoreSnapshot,
    clearAll,
    getPositionMatches: trade => positionMatches(trade, state.trades),
  };
}
