export const reviewBiases = {
  lossAversion: ['损失厌恶', '我想改止损时，最难接受的是这笔亏损真正落地吗？'],
  anchoring: ['锚定', '我坚持看的成本价、前高或整数位，还有当前的依据吗？'],
  herd: ['羊群效应', '如果没看到别人都在做同一个方向，我还会做同一个决定吗？'],
  confirmation: ['确认偏差', '我看到了什么反对证据？后来是怎么把它解释掉的？'],
  overconfidence: ['过度自信', '我是否高估了信号的可靠性，因而忽略仓位、频率或成本？'],
  representativeness: ['代表性启发', '我觉得这次像上次成功的例子。两次行情有哪些关键差异？'],
  availability: ['可得性启发', '有没有一个特别鲜明的案例，让我高估了它发生的频率？'],
  recency: ['近因偏差', '我是否把最近几次涨跌或盈亏当成了长期规律？'],
  disposition: ['处置效应', '我是否因为账面是盈利或亏损，而用不同标准决定去留？'],
  referencePoint: ['参照点变化', '我原先按什么判断？后来是否改成按回本线、浮盈或上一笔结果判断？'],
  probabilityWeighting: ['概率加权', '我是否为了小概率的快速反弹，低估了继续下跌的可能性？'],
  mentalAccounting: ['心理账户', '如果这笔钱来自别的账户或上一笔没有赚到，我还会承担同样的风险吗？'],
  regret: ['规避后悔', '我当时更怕错过机会、承认判断有误，还是确实看到了新的证据？'],
  fomo: ['错失恐惧', '如果价格没有刚刚启动，我还会认为必须现在行动吗？'],
  revenge: ['报复性交易', '如果上一笔盈亏为零，我还会以同样的理由和仓位重新入场吗？'],
  riskPerception: ['风险感知变化', '真实风险变了什么？我是否只是因为最近平稳或刚经历亏损而改变了感受？'],
};

export function readBiasTags(values) {
  return [...new Set(Array.isArray(values) ? values : [])].filter(key => Object.hasOwn(reviewBiases, key));
}

export function biasTagsMarkup(values, esc) {
  const labels = readBiasTags(values).map(key => `<span class="tag">${esc(reviewBiases[key][0])}</span>`);
  return labels.length ? `<div class="review-bias-tags">${labels.join('')}</div>` : '';
}

export function biasFieldsMarkup(values) {
  const chosen = readBiasTags(values);
  const options = Object.entries(reviewBiases).map(([key, [label, prompt]]) => {
    const selected = chosen.includes(key);
    return `<button type="button" class="bias-option" data-bias-option aria-pressed="${selected}">
      <span>${label}</span><span class="bias-option-prompt">${prompt}</span>
    </button><input type="hidden" name="biasTags" value="${key}" ${selected ? '' : 'disabled'}>`;
  }).join('');
  return `<details class="field full review-biases"${chosen.length ? ' open' : ''}><summary>心理标签（选填，可多选）</summary>
    <div class="review-bias-options" role="group" aria-label="心理标签">${options}</div></details>`;
}
