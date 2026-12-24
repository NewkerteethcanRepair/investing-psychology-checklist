// Deep in-process Decision Form module owning validation, symbol batch parsing,
// duplicate prefill, sizing auto-fill rules, and entry/position-change payload construction.
// Pure ESM with zero DOM or Vue dependencies — directly testable through its interface.

import { changesPosition, listParentTrades, positionRecordDetails } from './positionReviews.mjs';
import { actions, exitPlanFields, localMinute, planFields } from './decisionFields.mjs';
import { currentNotional, previewAdd } from './addPosition.mjs';
import { buildEntryDecision, normalizeAssetInput } from './entryDecision.mjs';
import { readMindset, mindsetSummary } from './mindset.mjs';
import { entryMoods } from './journalAnalysis.mjs';

function cloneValue(value) {
  if (typeof globalThis.structuredClone === 'function') return globalThis.structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

export function createEmptyFormValues(startingAction = 'entry') {
  return {
    action: Object.hasOwn(actions, startingAction) ? startingAction : 'entry',
    asset: '',
    timing: changesPosition(startingAction) ? 'after' : 'after',
    occurred: '',
    alreadyClosed: false,
    direction: '',
    investment: '',
    leverage: '',
    entryPrice: '',
    thought: '',
    judgment: '',
    plan: {
      invalidation: '',
      stop: '',
      riskAtStop: '',
      takeProfit: '',
      profitAtTake: '',
      trigger: '',
      condition: '',
      newEvidence: '',
      totalRisk: '',
    },
    parentTradeId: '',
    changeSize: '',
    realizedMode: 'loss',
    realizedPnl: '',
    positionReason: '',
    planOnly: false,
    positionExit: {
      stop: '',
      riskAtStop: '',
      takeProfit: '',
      profitAtTake: '',
    },
    mindset: readMindset(),
    entryMood: '',
  };
}

function localDayString(date) {
  return localMinute(date).slice(0, 10);
}

function localTimeString(date) {
  return localMinute(date).slice(11, 16);
}

function extractTimePart(occurred) {
  const match = String(occurred || '').match(/^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/);
  return match ? match[1] : '';
}

export function shiftOccurredDay(currentOccurred, daysAgo, now = new Date()) {
  if (daysAgo === null || daysAgo === undefined) return '';
  const target = new Date(now.getTime());
  target.setDate(target.getDate() - Number(daysAgo));
  const day = localDayString(target);
  const nowDay = localDayString(now);
  const nowTime = localTimeString(now);
  let time = extractTimePart(currentOccurred) || nowTime;
  if (day === nowDay && time > nowTime) time = nowTime;
  return `${day}T${time}`;
}

export function updateOccurredDate(currentOccurred, nextDate, now = new Date()) {
  const day = String(nextDate || '').trim();
  if (!day) return '';
  const nowDay = localDayString(now);
  const nowTime = localTimeString(now);
  let time = extractTimePart(currentOccurred) || nowTime;
  if (day === nowDay && time > nowTime) time = nowTime;
  return `${day}T${time}`;
}

export function updateOccurredTime(currentOccurred, nextTime, now = new Date()) {
  const time = String(nextTime || '').trim();
  const currentDay = String(currentOccurred || '').slice(0, 10);
  if (!time) {
    if (!currentDay) return '';
    return `${currentDay}T${localTimeString(now)}`;
  }
  const day = /^\d{4}-\d{2}-\d{2}$/.test(currentDay) ? currentDay : localDayString(now);
  return `${day}T${time}`;
}

export function detectOccurredPreset(occurred, now = new Date()) {
  const text = String(occurred || '').trim();
  if (!text) return 'now';
  const day = text.slice(0, 10);
  const yesterday = new Date(now.getTime());
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === localDayString(yesterday)) return 'yesterday';
  const twoDaysAgo = new Date(now.getTime());
  twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);
  if (day === localDayString(twoDaysAgo)) return 'twoDaysAgo';
  return '';
}

export function parseSymbolList(raw, batchEnabled = true) {
  const text = String(raw || '');
  if (!batchEnabled) {
    const one = normalizeAssetInput(text);
    return one ? [one] : [];
  }
  const names = text.split(/[，,、；;\s]+/).map(normalizeAssetInput).filter(Boolean);
  return [...new Map(names.map(name => [name.toUpperCase(), name])).values()];
}

export function findLatestEntryTrade(trades = []) {
  const list = (Array.isArray(trades) ? trades : []).filter(t => {
    const act = t.psychology?.decisionCheck?.action;
    return !t.psychology?.positionHistory && !t.psychology?.orderExecution && t.psychology?.recordType !== 'execution' &&
      ['entry', 'reentry'].includes(act);
  });
  if (!list.length) return null;
  return [...list].sort((a, b) =>
    (b.psychology?.recordedAt || b.createdAt || '').localeCompare(a.psychology?.recordedAt || a.createdAt || '') ||
    (b.date || '').localeCompare(a.date || '')
  )[0];
}

export function valuesFromTrade(trade, startingAction = 'entry', parentId = '', sourcePlan = null) {
  const check = trade?.psychology?.decisionCheck;
  const action = check?.action || startingAction || 'entry';
  const values = createEmptyFormValues(action);
  const editingPosition = changesPosition(check?.action) ? positionRecordDetails(trade) : null;

  values.asset = trade?.asset || '';
  values.direction = trade?.direction || '';
  values.leverage = check?.leverage ?? '';
  values.investment = check?.investment ?? '';
  values.entryPrice = check?.entryPrice ?? '';
  values.thought = check?.thought || '';
  values.judgment = check?.judgment || '';
  values.timing = trade && trade.psychology.stage !== 'after' ? 'before' : 'after';
  values.occurred = check?.executedAt ? localMinute(new Date(check.executedAt)) : '';
  values.alreadyClosed = trade?.status === 'closed';
  values.mindset = readMindset(check?.mindset);
  values.entryMood = Object.hasOwn(entryMoods, check?.entryMood) ? check.entryMood : '';

  if (check?.plan) {
    for (const key of Object.keys(values.plan)) {
      if (check.plan[key] != null) values.plan[key] = String(check.plan[key]);
    }
  }

  values.parentTradeId = check?.parentTradeId || parentId || '';
  values.changeSize = editingPosition?.size ?? sourcePlan?.changeSize ?? '';
  const rawRealized = check?.realizedPnl ?? sourcePlan?.realizedPnl;
  if (rawRealized != null && rawRealized !== '' && Number.isFinite(Number(rawRealized))) {
    const num = Number(rawRealized);
    values.realizedMode = num > 0 ? 'profit' : num === 0 ? 'breakeven' : 'loss';
    values.realizedPnl = num === 0 ? '0' : String(Math.abs(num));
  }
  values.positionReason = check?.thought ?? sourcePlan?.thought ?? '';
  values.planOnly = Boolean(editingPosition && editingPosition.state !== 'executed');
  const exitSource = (check || sourcePlan)?.positionExit || {};
  for (const key of Object.keys(exitPlanFields)) {
    values.positionExit[key] = exitSource[key] || '';
  }

  return { values, editingPosition };
}

export function duplicateValuesFromTrade(trade) {
  const check = trade?.psychology?.decisionCheck;
  if (!trade || !check || changesPosition(check.action)) return null;
  const nextAction = check.action === 'reentry' ? 'reentry' : 'entry';
  const values = createEmptyFormValues(nextAction);
  values.asset = normalizeAssetInput(trade.asset || '');
  values.timing = trade.psychology?.stage === 'before' ? 'before' : 'after';
  values.direction = trade.direction || '';
  values.investment = check.investment ?? '';
  values.leverage = check.leverage ?? '';
  values.entryPrice = '';
  values.occurred = '';
  values.alreadyClosed = false;
  values.thought = check.thought || '';
  values.judgment = check.judgment || '';
  values.plan.invalidation = check.plan?.invalidation || '';
  values.mindset = readMindset(check.mindset);
  values.entryMood = Object.hasOwn(entryMoods, check.entryMood) ? check.entryMood : '';
  return values;
}

export function hasDraftContent(values, queued = []) {
  if (queued.length) return true;
  if (values.entryMood || mindsetSummary(values.mindset).length) return true;
  if (values.alreadyClosed || values.asset || values.thought || values.judgment || values.direction ||
      values.leverage !== '' || values.investment !== '' || values.entryPrice !== '' ||
      values.changeSize || values.positionReason || values.occurred ||
      (values.realizedPnl !== '' && values.realizedPnl != null) || values.realizedMode === 'breakeven') {
    return true;
  }
  return Object.values(values.plan || {}).some(v => String(v || '').trim()) ||
    Object.values(values.positionExit || {}).some(v => String(v || '').trim());
}

export function parseRealizedPnl(raw, mode = '') {
  if (mode === 'breakeven') return { ok: true, value: 0 };
  if (raw === '' || raw == null) return { ok: true, value: undefined };
  const text = String(raw).normalize('NFKC').trim().replaceAll(',', '').replaceAll('−', '-');
  if (!text) return { ok: true, value: undefined };
  const cleaned = text.replace(/\s*(?:USD|USDT|美元|刀)$/i, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return { ok: false, error: '已锁定盈亏请填写有效数字（单位 USDT）。' };
  if (num === 0) return { ok: true, value: 0 };
  if (mode === 'loss') return { ok: true, value: -Math.abs(num) };
  if (mode === 'profit') return { ok: true, value: Math.abs(num) };
  return { ok: true, value: num };
}

function optionalPositive(raw) {
  if (raw === '' || raw == null) return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}

export function buildDecisionSubmission({
  values,
  addState = null,
  previous = null,
  trades = [],
  batchEnabled = false,
  queued = [],
  queueOnly = false,
  at = new Date().toISOString(),
  today = '',
  id = () => `d_${Date.now()}`,
  captureSnapshot = () => null,
} = {}) {
  const position = changesPosition(values.action);
  const after = !position && values.timing === 'after';
  const showTime = position ? !values.planOnly && !previous : after;
  const eventTime = new Date(showTime && values.occurred ? values.occurred : at);
  if (!Number.isFinite(eventTime.getTime()) || eventTime > new Date(at)) {
    return { ok: false, error: '发生时间不能晚于现在。', focus: 'occurred' };
  }
  const eventDate = localMinute(eventTime).slice(0, 10);

  if (position) {
    const parent = listParentTrades(trades, previous?.id || null).find(t => t.id === values.parentTradeId);
    if (!parent) return { ok: false, error: '请选择对应的原交易。', focus: 'parentTradeId' };
    const editingPos = previous ? positionRecordDetails(previous) : null;
    const size = String(values.changeSize || '').trim();
    const sizeRequired = !values.planOnly && (!editingPos || Boolean(editingPos.size));
    if (sizeRequired && !size) return { ok: false, error: '请填写实际数量或比例。', focus: 'changeSize' };

    const check = {
      ...previous?.psychology.decisionCheck,
      action: values.action,
      parentTradeId: parent.id,
      thought: String(values.positionReason || '').trim(),
    };

    if (check.action === 'add') {
      const lev = Number(addState?.leverage);
      if (!Number.isFinite(lev) || lev < 1) {
        return { ok: false, error: '请填写至少 1 倍的加仓杠杆。' };
      }
      const addition = previewAdd({ ...addState, size, planned: values.planOnly });
      check.leverage = lev;
      check.marginInput = true;
      const expectedBefore = currentNotional(parent, trades.filter(t => t.id !== previous?.id));
      const rawBefore = String(addState?.before ?? '').trim();
      const beforeNum = rawBefore === '' ? null : Number(rawBefore);
      if (beforeNum !== null && Number.isFinite(beforeNum) && beforeNum >= 0 && beforeNum !== expectedBefore) {
        check.beforeNotional = beforeNum;
      } else {
        delete check.beforeNotional;
      }
      check.positionExit = addition.patch;
      check.autoEstimates = addition.estimates;
    } else {
      const cleanExit = {};
      for (const key of Object.keys(exitPlanFields)) {
        const val = String(values.positionExit?.[key] || '').trim();
        if (val) cleanExit[key] = val;
      }
      check.positionExit = cleanExit;
      check.leverage = parent.psychology?.decisionCheck?.leverage;
      if (!values.planOnly) {
        const locked = parseRealizedPnl(values.realizedPnl, values.realizedMode);
        if (!locked.ok) return { ok: false, error: locked.error, focus: 'realizedPnl' };
        if (locked.value !== undefined) check.realizedPnl = locked.value;
        else delete check.realizedPnl;
      } else {
        delete check.realizedPnl;
      }
    }

    if (values.planOnly) {
      check.changeSize = size;
    } else {
      check.actualSize = size;
      if (!previous) check.executedAt = eventTime.toISOString();
    }

    const trade = {
      ...(previous || { id: id(), date: eventDate, status: 'planned', createdAt: at, actions: [], maxRisk: null }),
      asset: parent.asset,
      direction: parent.direction || '',
      updatedAt: at,
      psychology: {
        ...previous?.psychology,
        recordedAt: previous?.psychology?.recordedAt || at,
        decisionCheck: check,
      },
    };
    const label = values.planOnly ? '调整计划已保存' : previous ? '修改已保存' : check.action === 'add' ? '加仓已保存' : '减仓已保存';
    return { ok: true, kind: 'position', trade, label: `${parent.asset} · ${label}` };
  }

  if (!String(values.asset || '').trim()) {
    return { ok: false, error: '请填写「标的」。', focus: 'asset' };
  }
  if (previous?.psychology?.processReview?.archivedAt) {
    return { ok: false, error: '这条复盘已归档，可以从「决策对账」的更多操作更正。' };
  }

  const names = parseSymbolList(values.asset, batchEnabled);
  if (!names.length || names.some(name => name.length > 80)) {
    return { ok: false, error: '请检查标的，每个名称需为 1 至 80 个字符。', focus: 'asset' };
  }

  const isEntry = values.action === 'entry' || values.action === 'reentry';
  const selectedFields = Object.entries(planFields(values.action));
  const prevPlan = previous?.psychology?.decisionCheck?.plan || {};
  const plan = Object.fromEntries(selectedFields.map(([name]) => {
    const raw = values.plan?.[name];
    if (raw != null && String(raw).trim() !== '') return [name, String(raw).trim()];
    return [name, isEntry && !Object.hasOwn(values.plan || {}, name) && prevPlan[name] ? prevPlan[name] : ''];
  }));

  const confirmingPlan = values.timing === 'before' && (isEntry
    ? Boolean(String(values.judgment || '').trim() && plan.invalidation)
    : selectedFields.length > 0 && selectedFields.every(([name, [, , optional]]) => optional || Boolean(plan[name])));

  const symbol = names[0];
  const stopVal = parseFloat(plan.stop);
  const snapCtx = {
    direction: isEntry ? values.direction : '',
    leverage: isEntry ? optionalPositive(values.leverage) ?? null : null,
    entryPrice: isEntry ? optionalPositive(values.entryPrice) ?? null : null,
    stopPrice: Number.isFinite(stopVal) && stopVal > 0 ? stopVal : null,
    after,
    occurred: values.occurred,
    at,
  };

  const factorSnapshot = !previous || previous.asset !== symbol ? captureSnapshot(symbol, snapCtx) : null;
  const { trade, error } = buildEntryDecision(previous, {
    asset: symbol,
    action: values.action,
    direction: isEntry ? values.direction : '',
    thought: String(values.thought || '').trim(),
    judgment: String(values.judgment || '').trim(),
    entryMood: values.entryMood,
    mindset: values.mindset,
    investment: isEntry ? optionalPositive(values.investment) : undefined,
    leverage: isEntry ? optionalPositive(values.leverage) : undefined,
    entryPrice: isEntry ? optionalPositive(values.entryPrice) : undefined,
    after,
    closed: Boolean(values.alreadyClosed),
    at,
    date: after ? eventDate : (today || eventDate),
    occurred: values.occurred,
    executedAt: eventTime.toISOString(),
    confirmingPlan,
    plan,
    factorSnapshot,
  }, id);

  if (error) return { ok: false, error };

  if (batchEnabled && (queueOnly || queued.length > 0 || names.length > 1)) {
    const entries = names.map((name, index) => {
      const cloned = { ...cloneValue(trade), asset: name, id: index ? id() : trade.id };
      if (index > 0) {
        const snap = captureSnapshot(name, snapCtx);
        if (snap) cloned.psychology.decisionCheck.factorSnapshot = snap;
        else delete cloned.psychology.decisionCheck.factorSnapshot;
      }
      return cloned;
    });
    const batch = [...queued, ...entries];
    if (queueOnly) return { ok: true, kind: 'queue', batch };
    return {
      ok: true,
      kind: 'batch',
      batch,
      label: `已保存 ${batch.length} 笔 · ${batch.map(t => t.asset).join('、')}`,
    };
  }

  const savedLabel = confirmingPlan ? '计划已保存' : previous ? '修改已保存' : after ? '开仓记录已保存' : '自检已保存';
  return { ok: true, kind: 'single', trade, symbol, label: `${symbol} · ${savedLabel}` };
}
