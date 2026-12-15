export const dimensions = {
  motives: {title: '行动动机', choices: ['符合预设策略', '怕错过', '想抓住反转', '想回本', '扩大利润', '缓解持仓压力', '证明自己', '无聊想参与', '受他人影响', '临时起意', '没有明确原因']},
  emotions: {title: '当前情绪', choices: ['平静', '自信', '兴奋', '焦虑', '犹豫', '急迫', '期待', '满足', '恐惧', '懊悔', '不甘心', '沮丧', '愤怒', '麻木', '疲惫', '分心', '困惑']},
  intentions: {title: '交易意图', choices: ['趋势延续', '突破', '回踩确认', '超跌反弹', '抄底', '摸顶', '趋势反转', '区间震荡', '套利或对冲', '不确定']},
};
export const scores = {urge: '行动冲动', confidence: '判断信心', worry: '亏损担忧', fomo: '害怕错过'};

export function tags(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.filter(v => typeof v === 'string').map(v => v.trim()).filter(Boolean))];
}

export function readMindset(raw) {
  const result = {};
  for (const key of Object.keys(dimensions)) result[key] = tags(raw?.[key]);
  result.primary = result.motives.includes(raw?.primary) ? raw.primary : '';
  for (const key of Object.keys(scores)) {
    const n = raw?.[key];
    if (Number.isInteger(n) && n >= 0 && n <= 10) result[key] = n;
  }
  return result;
}

export function mindsetSummary(raw) {
  const m = readMindset(raw);
  const rows = [];
  for (const [key, {title}] of Object.entries(dimensions)) {
    const labels = m[key].map(v => key === 'motives' && v === m.primary ? v + '（主）' : v);
    if (labels.length) rows.push(title + ' · ' + labels.join('、'));
  }
  const ratings = Object.entries(scores).filter(([key]) => m[key] != null).map(([key, label]) => label + ' ' + m[key] + '/10');
  if (ratings.length) rows.push(ratings.join(' · '));
  return rows;
}

export function recentTags(trades) {
  const result = {motives: [], emotions: [], intentions: []};
  const recent = trades.filter(t => t.psychology?.decisionCheck?.mindset)
    .sort((a,b) => String(b.updatedAt || b.date).localeCompare(String(a.updatedAt || a.date)));
  for (const key of Object.keys(result)) {
    result[key] = tags(recent.flatMap(t => t.psychology.decisionCheck.mindset[key])).slice(0, 8);
  }
  return result;
}

// Each pair has an order independent of the order in which tags were selected.
export function mindsetPairs(m) {
  const tags = Object.entries(dimensions).flatMap(([key, {title}]) => m[key].slice().sort().map(v => title + '·' + v));
  return tags.flatMap((a, i) => tags.slice(i + 1).map(b => a + ' × ' + b));
}
