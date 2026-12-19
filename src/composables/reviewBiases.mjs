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

export const reviewBiasHints = {
  fomo: '看到行情急拉或别人赚钱，怕踏空而在没有信号时临时追单。',
  revenge: '刚止损或亏钱后不服气，急着马上再开一单或加倍仓位想“扳回来”。',
  lossAversion: '快打止损时心疼不愿认亏，手动撤止损、外移止损或硬扛。',
  anchoring: '死盯着开仓价、前高或“回到成本价再走”，而不是看当下行情结构。',
  confirmation: '只看支持自己方向的利好或指标，自动忽略明显的反向风险信号。',
  overconfidence: '连赚几笔后觉得自己看盘很准，开始放大仓位、加杠杆或跳过检查。',
  disposition: '赚一点就慌着平仓落袋，亏了反而死扛不走（拿不住盈利单、拿得住亏损单）。',
  herd: '看到群里、KOL 或市场情绪一边倒看多/看空，没自己依据就跟着下单。',
  recency: '因为最近几天连涨或连跌，就惯性觉得接下来一定还会继续这样走。',
  representativeness: '觉得这段 K 线长得像以前大涨/大跌的形态，直接套用旧经验而忽略当下差异。',
  availability: '被刚刷到的新闻、爆仓消息或某次深刻记忆左右判断，高估它再发生的概率。',
  probabilityWeighting: '高估极小概率的“奇迹反弹/暴富”，低估大概率的趋势延续风险。',
  mentalAccounting: '把刚赚的利润当“白来的钱”随便重仓博，或只盯单笔盈亏不看整体账户风险。',
  regret: '因为怕做错后悔或怕踏空后悔，拖延该执行的止损或减仓动作。',
  referencePoint: '盈亏心态随中途最高浮盈变化，把“曾赚过的回撤”当成亏损而乱操作。',
  riskPerception: '连续盈亏后对风险的感受变形，该保守时激进、该执行时不敢下手。',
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
  const labels = readBiasTags(values).map(key => `<span class="tag" title="${esc(reviewBiasHints[key] || '')}">${esc(reviewBiases[key])}</span>`);
  return labels.length ? `<div class="review-bias-tags">${labels.join('')}</div>` : '';
}

export function biasFieldsMarkup(values) {
  const chosen = readBiasTags(values);
  const extra = supplementalBiasKeys(chosen);
  const options = keys => keys.map(key => {
    const selected = chosen.includes(key);
    const hint = reviewBiasHints[key] || '';
    return `<button type="button" class="bias-option" data-bias-option aria-pressed="${selected}" title="${hint}">${reviewBiases[key]}</button><input type="hidden" name="biasTags" value="${key}" ${selected ? '' : 'disabled'}>`;
  }).join('');
  return `<details class="field full review-biases" open><summary>心理行为标签 <span class="review-bias-badge">建议勾选（可选）</span></summary>
    <small class="review-bias-hint">鼠标移到标签上可看大白话解释；按客观执行行为勾选，正常按计划交易可留空。</small>
    <div class="review-bias-options" role="group" aria-label="常用标签">${options(commonBiasKeys)}</div>
    <details class="review-bias-more"${extra.some(key => chosen.includes(key)) ? ' open' : ''}><summary>补充标签</summary>
      <div class="review-bias-options" role="group" aria-label="补充标签">${options(extra)}</div>
    </details></details>`;
}
