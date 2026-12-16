const commonBiases = {
  fomo: '错失恐惧',
  revenge: '报复性交易',
  lossAversion: '损失厌恶',
  anchoring: '锚定效应',
  confirmation: '确认偏误',
  overconfidence: '过度自信',
};

const supplementalBiases = {
  disposition: '处置效应',
  herd: '羊群效应',
  recency: '近因偏差',
  representativeness: '代表性启发式',
  availability: '可得性启发式',
  probabilityWeighting: '概率加权',
  mentalAccounting: '心理账户',
};

const legacyBiases = {
  regret: '后悔规避',
  referencePoint: '参照点变化',
  riskPerception: '风险感知变化',
};

export const reviewBiases = {...commonBiases, ...supplementalBiases, ...legacyBiases};
export const commonBiasKeys = Object.keys(commonBiases);

export function supplementalBiasKeys(chosen) {
  return [...Object.keys(supplementalBiases), ...chosen.filter(key => Object.hasOwn(legacyBiases, key))];
}

export function readBiasTags(values) {
  return [...new Set(Array.isArray(values) ? values : [])].filter(key => Object.hasOwn(reviewBiases, key));
}

export function biasTagsMarkup(values, esc) {
  const labels = readBiasTags(values).map(key => `<span class="tag">${esc(reviewBiases[key])}</span>`);
  return labels.length ? `<div class="review-bias-tags">${labels.join('')}</div>` : '';
}

export function biasFieldsMarkup(values) {
  const chosen = readBiasTags(values);
  const extra = supplementalBiasKeys(chosen);
  const options = keys => keys.map(key => {
    const selected = chosen.includes(key);
    return `<button type="button" class="bias-option" data-bias-option aria-pressed="${selected}">${reviewBiases[key]}</button><input type="hidden" name="biasTags" value="${key}" ${selected ? '' : 'disabled'}>`;
  }).join('');
  return `<details class="field full review-biases" open><summary>心理行为标签 <span class="review-bias-badge">建议勾选（可选）</span></summary>
    <small class="review-bias-hint">按客观执行行为勾选，用于「心理分析」统计；正常按计划交易可留空。</small>
    <div class="review-bias-options" role="group" aria-label="常用标签">${options(commonBiasKeys)}</div>
    <details class="review-bias-more"${extra.some(key => chosen.includes(key)) ? ' open' : ''}><summary>补充标签</summary>
      <div class="review-bias-options" role="group" aria-label="补充标签">${options(extra)}</div>
    </details></details>`;
}
