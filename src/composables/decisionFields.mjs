import { positionChangeActions } from './positionReviews.mjs';
import { exitMethods, readSignedStopPnl } from './reconciliationReturns.mjs';

export const moods = {
  unsure: '拿不准', excited: '很兴奋，想马上开', fomo: '怕错过反弹',
  revenge: '止损后想赚回来', loss: '信号到了，但怕亏',
};

export function localMinute(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export const displayTime = value => new Date(value).toLocaleString('zh-CN', {hour12: false});
export const signals = { yes: '已触发', no: '还没触发', unsure: '说不清' };
export const risks = { yes: '算过，能接受', over: '超出预算', unsure: '还没算清' };
export const outcomes = { followed: '按计划执行', deviated: '执行有偏离', executed: '已执行 · 无计划可对照', noTrade: '没有执行' };
export const actions = { entry: '开仓', reentry: '重新开仓', ...positionChangeActions };
export const exitActions = { stop: '改止损', takeProfit: '改止盈' };
export const newBackfillActions = {entry: actions.entry, reentry: actions.reentry, ...exitActions, other: '其他'};
export const legacyExitActions = {stopExit: exitMethods.stopExit, profitExit: exitMethods.profitExit, exit: exitMethods.exit};
export const pnlDirections = { win: '盈利', loss: '亏损', flat: '基本持平' };
export const signedFormat = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 8, signDisplay: 'exceptZero'});
export const exitPlanFields = {
  stop: ['止损位 SL', '价格或百分比，如 58000 或 -5%', true],
  riskAtStop: ['SL 预计亏损', '自动计算或手填，如 20 USDT', true],
  takeProfit: ['止盈位 TP', '价格或百分比，如 64000 或 +15%', true],
  profitAtTake: ['TP 预计盈利', '自动计算或手填，如 60 USDT', true],
};
export const entryFields = {
  support1: ['支持理由一', '哪条预设信号已经出现？'],
  support2: ['支持理由二', '还有什么独立证据支持入场？'],
  against1: ['反对理由一', '最有分量的反向证据是什么？'],
  invalidation: ['反向证据 / 失效条件', '什么情况出现说明我看错了、必须认损？'],
  ...exitPlanFields,
};
export const adjustmentFields = {
  original: ['原计划是什么？', '写下原仓位、止损或止盈计划'],
  proposed: ['现在想改成什么？', '写下调整后的仓位、价格或条件'],
  evidence: ['什么新证据值得我改？', '还没有新证据时，可以直接写下来'],
  totalRisk: ['调整后，整笔仓位触发止损预计亏多少？', '例如 30 USDT'],
};

export function planFields(action) {
  if (action === 'entry' || action === 'reentry') return entryFields;
  if (action === 'stop') return adjustmentFields;
  if (action === 'takeProfit') {
    const {original, proposed, evidence} = adjustmentFields;
    return {original, proposed, evidence};
  }
  return {};
}

export function estimateFieldClass(name, value = '') {
  if (name === 'riskAtStop') {
    const signed = readSignedStopPnl(value);
    if (signed !== null && signed >= 0) return 'expected-pnl-field pnl-gain';
    return 'expected-pnl-field pnl-loss';
  }
  if (name === 'totalRisk') return 'expected-pnl-field pnl-loss';
  return name === 'profitAtTake' ? 'expected-pnl-field pnl-gain' : '';
}

export function planFieldMarkup(fields) {
  return Object.entries(fields).map(([name, [label, placeholder, optional]]) =>
    `<label class="field ${estimateFieldClass(name)}"><span>${label}${optional ? '（选填）' : ''}</span><input name="${name}" maxlength="300" placeholder="${placeholder}"></label>`).join('');
}

export function positionExitFields(values = {}, esc = String) {
  const fieldMeta = {
    stop: exitPlanFields.stop,
    riskAtStop: ['SL 预计盈亏（锁盈填 +，0 为保本）', '如 20（亏）或 +24（锁盈）、0（保本）'],
    takeProfit: exitPlanFields.takeProfit,
    profitAtTake: exitPlanFields.profitAtTake,
  };
  return `<p class="privacy">点位留空沿用上次值。仓位变化后请填写整仓金额，留空标为待重新计算。只记计划不会更新持仓。</p>
    <div class="holding-fields exit-plan-inputs">${Object.entries(fieldMeta).map(([key, [label, placeholder]]) =>
      `<label class="field ${estimateFieldClass(key, values[key])}"><span>${label}（选填）</span><input name="position_${key}" maxlength="300" placeholder="${placeholder}" value="${esc(values[key] ?? '')}"></label>`).join('')}</div>`;
}

export function readPositionExit(form) {
  return Object.fromEntries(Object.keys(exitPlanFields).map(key =>
    [key, form.elements['position_' + key].value.trim()]).filter(([, value]) => value));
}

export function exitSummary(values, esc) {
  return Object.entries(exitPlanFields).filter(([key]) => values?.[key])
    .map(([key, [label]]) => {
      let displayLabel = label;
      if (key === 'riskAtStop') {
        const signed = readSignedStopPnl(values[key]);
        if (signed !== null && signed > 0) displayLabel = 'SL 保底锁盈';
        else if (signed === 0) displayLabel = 'SL 已保本';
      }
      return displayLabel + ' ' + esc(values[key]);
    }).join(' · ');
}

export const usdtFormat = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 8});
export function investmentText({investment, leverage = 1}, count = 1) {
  if (!Number.isFinite(investment) || investment <= 0 || !Number.isFinite(leverage) || leverage < 1) return '';
  const notional = investment * leverage;
  if (!Number.isFinite(notional * count)) return '';
  const total = count > 1 ? ` · ${count} 笔合计投入 ${usdtFormat.format(investment * count)} USDT，名义仓位 ${usdtFormat.format(notional * count)} USDT` : '';
  return `${count > 1 ? '每笔' : ''}计划投入 ${usdtFormat.format(investment)} USDT · 名义仓位约 ${usdtFormat.format(notional)} USDT${total}`;
}
