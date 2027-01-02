import { readMindset, mindsetSummary } from './mindset.mjs';
import { localMinute } from './decisionFields.mjs';
import { rememberInitialAmounts } from './reconciliationReturns.mjs';

// Keep form elements and persistence out of the plan history rules.
export function normalizeAssetInput(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (/^[A-Za-z0-9._:/$-]+$/.test(trimmed) && /[a-z]/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return trimmed;
}

export function buildEntryDecision(previous, input, createId) {
  const {
    action, direction, thought, judgment, entryMood, investment, leverage, entryPrice,
    okxPosId, okxOpenedAt, plan, after, at,
  } = input;
  const asset = normalizeAssetInput(input.asset);
  const old = previous?.psychology.decisionCheck;
  const subjectChanged = previous && (previous.asset !== asset || old.action !== action);
  if (subjectChanged && previous.psychology.processReview?.outcome) {
    return {error: '这条自检已有复盘。要记录其他标的或动作，请点「新记一条」。'};
  }
  const check = {...old, action, thought, judgment};
  for (const [key, value] of Object.entries({investment, leverage, entryPrice, entryMood})) {
    if (value === undefined || value === '') delete check[key];
    else check[key] = value;
  }
  if (okxPosId) check.okxPosId = String(okxPosId).trim();
  else if (subjectChanged) delete check.okxPosId;
  if (okxOpenedAt) check.okxOpenedAt = String(okxOpenedAt).trim();
  else if (subjectChanged) delete check.okxOpenedAt;
  if (Object.hasOwn(input, 'mindset')) {
    if (mindsetSummary(input.mindset).length) check.mindset = readMindset(input.mindset);
    else delete check.mindset;
  }
  if (input.factorSnapshot) {
    check.factorSnapshot = input.factorSnapshot;
  } else if (subjectChanged) {
    delete check.factorSnapshot;
  }
  if (after) {
    // A minute-precision input should not truncate the original execution timestamp.
    check.executedAt = old?.executedAt && input.occurred === localMinute(new Date(old.executedAt))
      ? old.executedAt : input.executedAt;
  }
  const planChanged = old?.plan && Object.keys(plan).some(key => old.plan[key] !== plan[key]);
  if (planChanged && !old.originalPlan) check.originalPlan = old.plan;
  delete check.plan;
  if (Object.values(plan).some(Boolean)) {
    const unchanged = old?.plan && !planChanged && !subjectChanged &&
      old.thought === thought && old.judgment === judgment && (previous.direction || '') === direction &&
      old.leverage === leverage && old.investment === investment && old.entryPrice === entryPrice;
    const checkedAt = input.confirmingPlan && !after ? at : (unchanged && old.plan.checkedAt) || '';
    check.plan = {...plan, checkedAt};
  }
  rememberInitialAmounts(check, old);
  return {trade: {
    ...(previous || {id: createId(), createdAt: at, actions: [], maxRisk: null}),
    date: after ? input.date : previous?.date || input.date,
    status: after ? (input.closed ? 'closed' : 'open') : previous?.status || 'planned',
    asset, direction, updatedAt: at,
    psychology: {...previous?.psychology, stage: after ? 'after' : 'before',
      recordedAt: previous?.psychology.recordedAt || at, ...(previous && {supplementedAt: at}),
      decisionBasis: 'unknown', decisionCheck: check},
  }};
}
