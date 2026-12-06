const conditions = {
  intact: '原计划仍成立',
  triggered: '已经触发止损或退出条件',
  unclear: '证据有冲突，还需核对',
  missing: '当时没定，或现在记不清',
};

const impulses = {
  hold: '按原计划处理',
  widen: '想放宽止损，等反弹或回本',
  add: '想摊低成本，或补回错过的仓位',
  cut: '浮亏让我想提前离场',
  take: '怕利润回吐，想提前止盈',
};

const guidance = {
  widen: '遮住成本价，再读一次原定的失效条件。如果改变止损的理由只有“想等回本”，保留原止损。',
  add: '假设你现在空仓，眼前有什么独立的新信号？核对加仓条件和加仓后的总风险。没有新触发时，保持原仓位也是完整决定。',
  cut: '先看原定失效条件和风险预算。若两者仍满足，可以等原定检查点；若风险已经越界，按风险计划处理。',
  take: '假设上一笔盈亏是零，你还会在这里止盈吗？把当前证据与原定止盈条件放在一起核对。',
  hold: '记下下一次需要行动的价格、信号或检查时间，再把注意力移开。',
};

export function positionGuidance(condition, impulse) {
  if (condition === 'triggered') return '先按原先约定的退出条件处理。持仓检查可以稍后再记，等回本或补仓都不会消除已经发生的触发。';
  const parts = [];
  if (condition === 'missing') parts.push('可以如实记下缺少计划。先核对当前敞口和可承担的损失，再决定下一步。');
  if (condition === 'unclear') parts.push('写下一条可能推翻当前判断的事实，以及下一次核对它的时点。');
  if (impulse && guidance[impulse]) parts.push(guidance[impulse]);
  if (condition === 'intact' && !impulse) parts.push('如果遮住成本价和浮动盈亏，你还会做同样的决定吗？');
  return parts.join(' ');
}

const options = choices => Object.entries(choices).map(([key, label]) => `<option value="${key}">${label}</option>`).join('');

export const positionFields = `<fieldset class="holding-check" data-position-check>
  <legend>开仓后核对</legend>
  <div class="holding-fields">
    <label class="field"><span>原计划现在还成立吗？</span><select name="condition"><option value="">选择当前情况</option>${options(conditions)}</select></label>
    <label class="field"><span>此刻最想做什么？（选填）</span><select name="holdingImpulse"><option value="">选择最贴近的想法</option>${options(impulses)}</select></label>
  </div>
  <p class="holding-guidance" data-guidance role="status"></p>
  <label class="field"><span>遮住成本价和盈亏，什么事实会让你行动？（选填）</span><input name="observation" maxlength="240" placeholder="例如，等这根 1h K 线收盘，再核对原定退出条件"></label>
</fieldset>`;

export function updatePositionFields(root) {
  root.querySelector('[data-guidance]').textContent = positionGuidance(root.querySelector('[name=condition]').value, root.querySelector('[name=holdingImpulse]').value);
}

export function fillPositionCheck(root, check) {
  root.querySelector('[name=condition]').value = check?.condition || '';
  root.querySelector('[name=holdingImpulse]').value = check?.impulse || '';
  root.querySelector('[name=observation]').value = check?.observation || '';
  updatePositionFields(root);
}

export function readPositionCheck(root) {
  const condition = root.querySelector('[name=condition]').value;
  const impulse = root.querySelector('[name=holdingImpulse]').value;
  const observation = root.querySelector('[name=observation]').value.trim();
  return condition || impulse || observation ? {condition, impulse, observation} : null;
}

export function positionCheckText(check) {
  if (!check) return '';
  return [conditions[check.condition], impulses[check.impulse], check.observation].filter(Boolean).join(' · ');
}
