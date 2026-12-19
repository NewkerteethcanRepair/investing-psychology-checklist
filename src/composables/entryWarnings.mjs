import { BASES, basisOf, entryMoods, psychologySamples, tradeResult } from './journalAnalysis.mjs';
import { readMindset } from './mindset.mjs';
import { initialRiskAmount } from './reconciliationReturns.mjs';
import { signedFormat } from './decisionFields.mjs';

function tradeTimestamp(trade) {
  const p = trade.psychology || {};
  const candidates = [p.processReview?.archivedAt, p.decisionCheck?.executedAt, trade.updatedAt, trade.date, trade.createdAt];
  for (const value of candidates) {
    if (!value) continue;
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function summarizeGroup(trades) {
  let wins = 0, losses = 0, flats = 0, totalNet = 0, rSum = 0, rCount = 0;
  const currencies = {};
  for (const trade of trades) {
    const { pnl, currency } = tradeResult(trade);
    totalNet += pnl;
    currencies[currency] = (currencies[currency] || 0) + pnl;
    if (pnl > 0) wins++;
    else if (pnl < 0) losses++;
    else flats++;
    const risk = trade.psychology?.decisionCheck && initialRiskAmount(trade.psychology.decisionCheck);
    if (risk > 0 && Number.isFinite(pnl / risk)) {
      rSum += pnl / risk;
      rCount++;
    }
  }
  return {
    count: trades.length,
    wins,
    losses,
    flats,
    totalNet,
    winRate: trades.length ? wins / trades.length : 0,
    meanR: rCount ? rSum / rCount : null,
    rCount,
    currencies,
  };
}

function formatCurrencies(currencies) {
  return Object.entries(currencies)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => `${signedFormat.format(Number(amount.toFixed(2)))} ${currency}`)
    .join(' · ');
}

function formatStatsLine(prefix, stats) {
  const rate = Math.round(stats.winRate * 100);
  const record = `${stats.wins} 胜 ${stats.losses} 负${stats.flats ? ` ${stats.flats} 平` : ''}`;
  const rText = stats.rCount ? `，平均 ${signedFormat.format(Number(stats.meanR.toFixed(2)))}R` : '';
  return `${prefix}：历史 ${stats.count} 笔中 ${record}（胜率 ${rate}%），累计 ${formatCurrencies(stats.currencies)}${rText}`;
}

function hasTag(trade, dimension, tag) {
  const m = trade.psychology?.mindset;
  if (dimension === 'motives') {
    if (m?.motives.length) return m.motives.includes(tag);
    const basis = basisOf(trade);
    return basis !== 'unknown' && BASES[basis] === tag;
  }
  if (dimension === 'emotions') {
    if (m?.emotions.length) return m.emotions.includes(tag);
    const legacyEmotion = trade.psychology?.emotion || entryMoods[trade.psychology?.decisionCheck?.entryMood];
    return legacyEmotion === tag;
  }
  if (dimension === 'intentions') {
    return Boolean(m?.intentions.includes(tag));
  }
  return false;
}

function urgeOf(trade) {
  const value = trade.psychology?.mindset?.urge ?? trade.psychology?.urgeScore;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function confidenceOf(trade) {
  const value = trade.psychology?.mindset?.confidence;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function isLossPattern(stats) {
  return stats.count >= 2 && stats.totalNet < 0 && (stats.losses > stats.wins || stats.count >= 3);
}

export function buildEntryWarnings(trades, { mindset = null, action = 'entry', excludeId = null } = {}) {
  const samples = psychologySamples(Array.isArray(trades) ? trades : [])
    .filter(t => t.id !== excludeId && t.status === 'closed' && tradeResult(t).known)
    .sort((a, b) => tradeTimestamp(b) - tradeTimestamp(a));

  const warnings = [];

  // 1. Recent losing streak (applies to entry, reentry, and add).
  if (action !== 'reduce' && samples.length >= 2) {
    const streak = [];
    for (const trade of samples) {
      if (tradeResult(trade).pnl < 0) streak.push(trade);
      else break;
    }
    if (streak.length >= 2) {
      const stats = summarizeGroup(streak);
      const latest = streak[0];
      const latestResult = tradeResult(latest);
      const latestLabel = [latest.asset, latest.direction].filter(Boolean).join(' ');
      warnings.push({
        id: 'streak',
        type: streak.length >= 3 ? 'error' : 'warning',
        title: `近期已连续亏损 ${streak.length} 笔`,
        items: [
          `最近 ${streak.length} 笔合计 ${formatCurrencies(stats.currencies)}（最近一笔：${latestLabel} ${signedFormat.format(Number(latestResult.pnl.toFixed(2)))} ${latestResult.currency}）。`,
          '连亏后容易出现报复性开仓或放大仓位，先确认这笔不是为了“扳回一城”。',
        ],
      });
    }
  }

  if (!mindset || !['entry', 'reentry'].includes(action)) return warnings;
  const current = readMindset(mindset);

  // 2. Selected high-loss mindset tags.
  const matchedTags = [];
  for (const dimension of ['motives', 'emotions', 'intentions']) {
    for (const tag of current[dimension]) {
      const group = samples.filter(t => hasTag(t, dimension, tag));
      const stats = summarizeGroup(group);
      if (isLossPattern(stats)) {
        matchedTags.push({ dimension, tag, stats });
      }
    }
  }
  matchedTags.sort((a, b) => a.stats.totalNet - b.stats.totalNet || b.stats.count - a.stats.count);
  if (matchedTags.length) {
    warnings.push({
      id: 'tags',
      type: 'error',
      title: '历史高亏损状态提醒',
      items: matchedTags.slice(0, 3).map(({ tag, stats }) => formatStatsLine(`「${tag}」`, stats)),
    });
  }

  // 3. High urge / low confidence warning.
  const urge = current.urge;
  const confidence = current.confidence;
  if (urge != null && urge >= 7 && confidence != null && confidence <= 4) {
    const group = samples.filter(t => {
      const u = urgeOf(t);
      const c = confidenceOf(t);
      return u != null && u >= 7 && c != null && c <= 4;
    });
    const stats = summarizeGroup(group);
    warnings.push({
      id: 'urge-confidence',
      type: isLossPattern(stats) ? 'error' : 'warning',
      title: `高冲动 · 低信心（冲动 ${urge}/10，信心 ${confidence}/10）`,
      items: [
        isLossPattern(stats)
          ? formatStatsLine('「冲动 ≥ 7 且信心 ≤ 4」', stats)
          : '冲动偏高但判断信心偏低，容易在没有明确依据时临时下单，建议放慢确认或减半仓位。',
      ],
    });
  } else if (urge != null && urge >= 7) {
    const group = samples.filter(t => {
      const u = urgeOf(t);
      return u != null && u >= 7;
    });
    const stats = summarizeGroup(group);
    if (isLossPattern(stats)) {
      warnings.push({
        id: 'urge',
        type: 'warning',
        title: `高行动冲动提醒（当前 ${urge}/10）`,
        items: [formatStatsLine('「行动冲动 ≥ 7」', stats)],
      });
    }
  }

  return warnings;
}
