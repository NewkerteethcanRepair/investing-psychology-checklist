// Pure domain mappers & merge logic for OKX v5 Read-Only API sync.
// Zero DOM / Vue / Cloudflare runtime dependencies so Worker, Cron, Frontend, and unit tests share one source of truth.

import { executionId } from './orderExecutions.mjs';
import { classifyStopPnl, normalizeAssetKey } from './reconciliationReturns.mjs';
import { computeStopPnl } from './entrySizing.mjs';

const num = value => {
  if (value === null || value === undefined || value === '' || value === '--') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function maskApiKey(key) {
  const clean = String(key || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return `${clean.slice(0, 2)}****`;
  return `${clean.slice(0, 4)}****${clean.slice(-4)}`;
}

export function extractBaseSymbol(instId) {
  const clean = String(instId || '').trim().toUpperCase();
  if (!clean) return '';
  const parts = clean.split('-');
  return parts[0] || clean;
}

export function parseOkxTimestamp(ms) {
  const value = num(ms);
  if (value === null || value <= 0) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

export function mapOkxBalance(rows, fetchedAt = new Date().toISOString()) {
  const item = Array.isArray(rows) ? rows[0] : rows;
  if (!item || typeof item !== 'object') return null;
  const details = Array.isArray(item.details) ? item.details : [];
  const usdt = details.find(d => String(d?.ccy || '').toUpperCase() === 'USDT');
  return {
    totalEq: num(item.totalEq),
    isoEq: num(item.isoEq),
    adjEq: num(item.adjEq),
    usdtEq: num(usdt?.eq),
    availEq: num(usdt?.availEq ?? usdt?.availBal),
    upl: num(usdt?.upl),
    fetchedAt,
  };
}

function resolveLiveDirection(posSide, posSize) {
  const side = String(posSide || '').toLowerCase();
  if (side === 'long') return '做多';
  if (side === 'short') return '做空';
  if (posSize > 0) return '做多';
  if (posSize < 0) return '做空';
  return '';
}

export function mapOkxLivePosition(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const posSize = num(raw.pos);
  if (posSize === null || Math.abs(posSize) <= 1e-12) return null;
  const instId = String(raw.instId || '').trim();
  const direction = resolveLiveDirection(raw.posSide, posSize);
  if (!instId || !direction) return null;

  const imr = num(raw.imr);
  const isolatedMargin = num(raw.margin);
  const margin = imr !== null && imr > 0 ? imr : isolatedMargin;
  const avgPx = num(raw.avgPx);
  const markPx = num(raw.markPx ?? raw.last);
  const lever = num(raw.lever);
  const notionalUsd = num(raw.notionalUsd);
  const upl = num(raw.upl);
  const uplRatio = num(raw.uplRatio);
  const liqPx = num(raw.liqPx);
  const fee = num(raw.fee);
  const fundingFee = num(raw.fundingFee);
  const realizedPnl = num(raw.realizedPnl);

  let slTriggerPx = null;
  let tpTriggerPx = null;
  if (Array.isArray(raw.closeOrderAlgo)) {
    for (const algo of raw.closeOrderAlgo) {
      const sl = num(algo?.slTriggerPx);
      const tp = num(algo?.tpTriggerPx);
      if (slTriggerPx === null && sl !== null && sl > 0) slTriggerPx = sl;
      if (tpTriggerPx === null && tp !== null && tp > 0) tpTriggerPx = tp;
    }
  }

  return {
    posId: String(raw.posId || `${instId}:${raw.posSide || 'net'}:${raw.mgnMode || 'cross'}`),
    instId,
    symbol: extractBaseSymbol(instId),
    instType: String(raw.instType || 'SWAP').toUpperCase(),
    direction,
    posSide: String(raw.posSide || 'net').toLowerCase(),
    mgnMode: String(raw.mgnMode || 'cross').toLowerCase(),
    ccy: String(raw.ccy || 'USDT').toUpperCase(),
    pos: Math.abs(posSize),
    avgPx,
    markPx,
    lever,
    margin,
    notionalUsd,
    upl,
    uplRatio,
    liqPx: liqPx !== null && liqPx > 0 ? liqPx : null,
    slTriggerPx,
    tpTriggerPx,
    fee,
    fundingFee,
    realizedPnl,
    cTime: parseOkxTimestamp(raw.cTime),
    uTime: parseOkxTimestamp(raw.uTime),
  };
}

function algoDirection(algo) {
  const posSide = String(algo?.posSide || '').toLowerCase();
  if (posSide === 'long') return '做多';
  if (posSide === 'short') return '做空';
  const side = String(algo?.side || '').toLowerCase();
  // In net (one-way) mode, closing a long is a sell order, closing a short is a buy order.
  if (side === 'sell') return '做多';
  if (side === 'buy') return '做空';
  return '';
}

function addUniquePrice(list, value) {
  if (value === null || value <= 0) return;
  if (!list.some(v => Math.abs(v - value) <= 1e-10)) list.push(value);
}

export function attachAlgoOrdersToLivePositions(livePositions, algoOrders = [], pendingOrders = []) {
  const positions = Array.isArray(livePositions) ? livePositions : [];
  const algos = Array.isArray(algoOrders) ? algoOrders : [];
  const pendings = Array.isArray(pendingOrders) ? pendingOrders : [];
  if (!positions.length) return positions;

  // Prefer full-position TP/SL (closeFraction === '1' or empty sz), then newest first.
  const rankedAlgos = [...algos].sort((a, b) => {
    const aFull = String(a?.closeFraction || '') === '1' || !a?.sz ? 1 : 0;
    const bFull = String(b?.closeFraction || '') === '1' || !b?.sz ? 1 : 0;
    if (bFull !== aFull) return bFull - aFull;
    return Number(b?.cTime || 0) - Number(a?.cTime || 0);
  });

  return positions.map(pos => {
    const slPrices = [];
    const tpPrices = [];
    addUniquePrice(slPrices, pos.slTriggerPx ?? null);
    addUniquePrice(tpPrices, pos.tpTriggerPx ?? null);

    const posInst = String(pos.instId || '').trim().toUpperCase();
    for (const algo of rankedAlgos) {
      if (!algo || String(algo.instId || '').trim().toUpperCase() !== posInst) continue;
      if (algo.tdMode && pos.mgnMode && String(algo.tdMode).toLowerCase() !== pos.mgnMode) continue;
      const dir = algoDirection(algo);
      if (dir && dir !== pos.direction) continue;
      const algoSl = num(algo.slTriggerPx);
      const algoTp = num(algo.tpTriggerPx);
      addUniquePrice(slPrices, algoSl);
      addUniquePrice(tpPrices, algoTp);
    }

    // Also detect Maker limit reduce-only take-profit / stop orders placed directly on the book.
    for (const ord of pendings) {
      if (!ord || String(ord.instId || '').trim().toUpperCase() !== posInst) continue;
      if (ord.tdMode && pos.mgnMode && String(ord.tdMode).toLowerCase() !== pos.mgnMode) continue;
      const isReduceOnly = String(ord.reduceOnly || '').toLowerCase() === 'true';
      const dir = algoDirection(ord);
      if (!isReduceOnly && (!ord.posSide || String(ord.posSide).toLowerCase() === 'net')) continue;
      if (dir && dir !== pos.direction) continue;
      // Only closing side orders qualify as TP/SL.
      const side = String(ord.side || '').toLowerCase();
      const isClosingSide = (pos.direction === '做多' && side === 'sell') || (pos.direction === '做空' && side === 'buy');
      if (!isClosingSide) continue;
      const px = num(ord.px);
      if (px === null || px <= 0) continue;
      if (pos.avgPx && pos.avgPx > 0) {
        const isProfitSide = pos.direction === '做多' ? px > pos.avgPx : px < pos.avgPx;
        if (isProfitSide) addUniquePrice(tpPrices, px);
      } else {
        addUniquePrice(tpPrices, px);
      }
    }

    return {
      ...pos,
      slTriggerPx: slPrices[0] ?? null,
      tpTriggerPx: tpPrices[0] ?? null,
      slPrices,
      tpPrices,
    };
  });
}

export function findLivePositionForTrade(trade, livePositions) {
  if (!trade || !Array.isArray(livePositions) || !livePositions.length) return null;
  const assetKey = normalizeAssetKey(trade.asset || trade.symbol || '');
  if (!assetKey) return null;
  return livePositions.find(pos =>
    normalizeAssetKey(pos.instId || pos.symbol) === assetKey &&
    (!trade.direction || !pos.direction || trade.direction === pos.direction),
  ) || null;
}

export function sumOkxLiveUpl(livePositions) {
  if (!Array.isArray(livePositions) || !livePositions.length) return null;
  let total = 0;
  let hasAny = false;
  for (const pos of livePositions) {
    const upl = num(pos?.upl);
    if (upl !== null) {
      total += upl;
      hasAny = true;
    }
  }
  return hasAny ? Number(total.toFixed(2)) : null;
}

export function overlayOkxLiveOnHoldings(rows, livePositions) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length || !Array.isArray(livePositions) || !livePositions.length) return list;

  return list.map(row => {
    const live = findLivePositionForTrade(row, livePositions);
    if (!live) return row;

    const liveMargin = num(live.margin) ?? row.margin;
    const liveLeverage = num(live.lever) ?? row.leverage;
    const liveNotional = num(live.notionalUsd)
      ?? (liveMargin !== null && liveLeverage !== null ? liveMargin * liveLeverage : row.notional);
    const liveEntry = num(live.avgPx) ?? row.entryPrice;

    const next = {
      ...row,
      margin: liveMargin,
      leverage: liveLeverage,
      notional: liveNotional,
      entryPrice: liveEntry,
      okxLiveSynced: true,
      okxSl: live.slTriggerPx ?? null,
      okxTp: live.tpTriggerPx ?? null,
      okxSlPrices: Array.isArray(live.slPrices) ? live.slPrices : [],
      okxTpPrices: Array.isArray(live.tpPrices) ? live.tpPrices : [],
      okxUpl: live.upl ?? null,
    };

    next.takeProfit = live.tpTriggerPx !== null && live.tpTriggerPx !== undefined
      ? String(live.tpTriggerPx)
      : '';

    if (live.slTriggerPx !== null && live.slTriggerPx !== undefined && liveNotional && liveEntry) {
      const liveMark = num(live.markPx);
      const entryNotional = liveMark !== null && liveMark > 0
        ? liveNotional * (liveEntry / liveMark)
        : liveNotional;
      const slText = String(live.slTriggerPx);
      const stopPnl = computeStopPnl({
        direction: row.direction,
        notional: entryNotional,
        entryPrice: liveEntry,
        stop: slText,
      });
      if (stopPnl !== null) {
        const info = classifyStopPnl('', { fallbackStopPnl: stopPnl, hasStopLevel: true });
        next.stop = slText;
        next.stopPnl = info.stopPnl;
        next.risk = info.risk;
        next.lockedProfit = info.lockedProfit;
        next.stopStatus = info.status;
        next.autoComputed = true;
        next.estimated = true;
        next.warning = info.warning;
        next.slNeedsCheck = false;
      }
    } else {
      // Single source of truth: if OKX currently has no live SL order, clear stale manual SL.
      next.stop = '';
      next.stopPnl = null;
      next.risk = null;
      next.lockedProfit = 0;
      next.stopStatus = 'unknown';
      next.autoComputed = false;
      next.estimated = false;
      next.warning = '未填止损';
      next.slNeedsCheck = false;
    }

    return next;
  });
}

export function mapOkxLivePositions(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .map(mapOkxLivePosition)
    .filter(Boolean)
    .sort((a, b) => String(b.cTime || b.uTime).localeCompare(String(a.cTime || a.uTime)) || (b.notionalUsd || 0) - (a.notionalUsd || 0));
}

const POSITION_HISTORY_TYPES = {
  '1': { label: 'Close partially', closed: false },
  '2': { label: 'Close all', closed: true },
  '3': { label: 'Liquidation', closed: true },
  '4': { label: 'Partial liquidation', closed: false },
  '5': { label: 'ADL', closed: true },
  '6': { label: 'Partial ADL', closed: false },
};

export function mapOkxPositionHistoryToTrade(raw, scope = 'okx') {
  if (!raw || typeof raw !== 'object') return null;
  const asset = String(raw.instId || '').trim();
  const market = String(raw.instType || 'SWAP').toUpperCase();
  const mode = String(raw.mgnMode || 'cross').toLowerCase();
  const currency = String(raw.ccy || 'USDT').toUpperCase();
  const rawDir = String(raw.direction || '').toLowerCase();
  const direction = rawDir === 'long' ? '做多' : rawDir === 'short' ? '做空' : '';
  const openedAt = parseOkxTimestamp(raw.cTime);
  const updated = parseOkxTimestamp(raw.uTime) || openedAt;
  if (!asset || !direction || !openedAt) return null;

  const typeInfo = POSITION_HISTORY_TYPES[String(raw.type || '')] || {
    label: String(raw.type || 'Unknown'),
    closed: false,
  };

  const gross = num(raw.pnl);
  const fee = num(raw.fee);
  const funding = num(raw.fundingFee);
  const liquidation = num(raw.liqPenalty);
  const reported = num(raw.realizedPnl);
  const components = [gross, fee, funding, liquidation];
  if (market === 'FUTURES' && mode === 'cross') {
    const settled = num(raw.settledPnl);
    if (settled !== null) components.push(settled);
  }
  const net = reported ?? (['SWAP', 'FUTURES'].includes(market) && components.every(v => v !== null)
    ? components.reduce((sum, v) => sum + v, 0)
    : null);

  const posId = String(raw.posId || '').trim();
  const idSeed = posId
    ? ['okx-api-pos', scope, posId, openedAt]
    : ['okx-api-pos', scope, asset, market, rawDir, mode, currency, openedAt];

  const position = {
    openedAt,
    updated,
    market,
    type: typeInfo.label,
    mode,
    currency,
    gross,
    fee,
    funding,
    liquidation,
    net,
    closed: typeInfo.closed,
    source: 'okx-api',
    ...(posId ? { posId } : {}),
    ...(num(raw.openAvgPx) !== null ? { openAvgPx: num(raw.openAvgPx) } : {}),
    ...(num(raw.closeAvgPx) !== null ? { closeAvgPx: num(raw.closeAvgPx) } : {}),
    ...(num(raw.lever) !== null ? { lever: num(raw.lever) } : {}),
  };

  return {
    id: executionId(JSON.stringify(idSeed)),
    asset,
    direction,
    date: openedAt.slice(0, 10),
    createdAt: openedAt,
    updatedAt: updated,
    status: typeInfo.closed ? 'closed' : 'open',
    actions: [],
    maxRisk: null,
    review: '',
    psychology: {
      stage: 'after',
      recordType: 'execution',
      positionHistory: position,
      ...(typeInfo.closed && net !== null
        ? { result: { source: 'okx-position-api', netPnl: net, currency, discipline: 'unknown' } }
        : {}),
    },
  };
}

function samePhysicalPosition(existingTrade, incomingTrade) {
  const a = existingTrade?.psychology?.positionHistory;
  const b = incomingTrade?.psychology?.positionHistory;
  if (!a || !b) return false;
  if (a.posId && b.posId && a.posId === b.posId) {
    const tA = Date.parse(a.openedAt);
    const tB = Date.parse(b.openedAt);
    if (Number.isFinite(tA) && Number.isFinite(tB) && Math.abs(tA - tB) <= 5000) return true;
  }
  if (existingTrade.asset !== incomingTrade.asset || existingTrade.direction !== incomingTrade.direction) return false;
  if (String(a.market || '').toUpperCase() !== String(b.market || '').toUpperCase()) return false;
  if (String(a.mode || '').toLowerCase() !== String(b.mode || '').toLowerCase()) return false;
  if (String(a.currency || '').toUpperCase() !== String(b.currency || '').toUpperCase()) return false;
  const tA = Date.parse(a.openedAt);
  const tB = Date.parse(b.openedAt);
  return Number.isFinite(tA) && Number.isFinite(tB) && Math.abs(tA - tB) <= 5000;
}

function shouldReplacePosition(oldPos, nextPos) {
  if (!oldPos) return true;
  if (nextPos.closed && !oldPos.closed) return true;
  if (oldPos.closed && !nextPos.closed) return false;
  const oldUpdated = Date.parse(oldPos.updated || '');
  const nextUpdated = Date.parse(nextPos.updated || '');
  if (Number.isFinite(oldUpdated) && Number.isFinite(nextUpdated)) {
    if (nextUpdated > oldUpdated) return true;
    if (nextUpdated < oldUpdated) return false;
  } else if (String(nextPos.updated || '') > String(oldPos.updated || '')) {
    return true;
  }
  if (oldPos.net == null && nextPos.net != null) return true;
  return false;
}

// Merge OKX API positions into existing trades while preventing duplicates against
// previously imported OKX Position History CSV rows (preserving their existing IDs so
// any decision reconciliation `processReview.positionId` links remain intact).
export function mergeSyncedPositions(existingTrades, incomingTrades) {
  const existing = Array.isArray(existingTrades) ? existingTrades : [];
  const incoming = Array.isArray(incomingTrades) ? incomingTrades : [];
  const byId = new Map(existing.map(t => [t.id, t]));
  const changed = new Map();
  let added = 0;
  let updated = 0;

  for (const trade of incoming) {
    if (!trade?.id || !trade?.psychology?.positionHistory) continue;
    let prior = byId.get(trade.id);
    let targetId = trade.id;

    if (!prior) {
      for (const candidate of byId.values()) {
        if (samePhysicalPosition(candidate, trade)) {
          prior = candidate;
          targetId = candidate.id;
          break;
        }
      }
    }

    const nextPos = trade.psychology.positionHistory;
    if (!prior) {
      byId.set(targetId, trade);
      changed.set(targetId, trade);
      added++;
      continue;
    }

    const oldPos = prior.psychology?.positionHistory;
    if (!shouldReplacePosition(oldPos, nextPos)) continue;

    const mergedTrade = {
      ...prior,
      ...trade,
      id: targetId,
      review: prior.review || trade.review || '',
      psychology: {
        ...prior.psychology,
        ...trade.psychology,
        positionHistory: { ...oldPos, ...nextPos },
        ...(trade.psychology.result
          ? {
            result: {
              ...prior.psychology?.result,
              ...trade.psychology.result,
              discipline: prior.psychology?.result?.discipline || trade.psychology.result.discipline || 'unknown',
            },
          }
          : {}),
      },
    };
    byId.set(targetId, mergedTrade);
    changed.set(targetId, mergedTrade);
    updated++;
  }

  return {
    merged: [...byId.values()],
    changed: [...changed.values()],
    added,
    updated,
  };
}

export function computeOkxLeverageSummary(livePositions, accountEquity, maxLeverage = 3) {
  const list = Array.isArray(livePositions) ? livePositions : [];
  let totalNotional = 0;
  let totalMargin = 0;
  for (const pos of list) {
    if (!pos) continue;
    const margin = num(pos.margin);
    const lever = num(pos.lever);
    const notional = num(pos.notionalUsd);
    if (margin !== null && margin > 0) totalMargin += margin;
    if (notional !== null && notional > 0) {
      totalNotional += notional;
    } else if (margin !== null && margin > 0) {
      totalNotional += margin * (lever !== null && lever > 0 ? lever : 1);
    }
  }
  const equity = num(accountEquity?.totalEq) ?? num(accountEquity?.usdtEq);
  const ratio = equity !== null && equity > 0 ? totalNotional / equity : null;
  const limit = Number.isFinite(Number(maxLeverage)) && Number(maxLeverage) > 0 ? Number(maxLeverage) : 3;
  let level = 'safe';
  if (ratio !== null && ratio > limit) level = 'danger';
  else if (ratio !== null && ratio > limit * (2 / 3)) level = 'warn';
  return {
    totalNotional: Number(totalNotional.toFixed(2)),
    totalMargin: Number(totalMargin.toFixed(2)),
    equity: equity !== null && equity > 0 ? Number(equity.toFixed(2)) : null,
    ratio: ratio !== null ? Number(ratio.toFixed(2)) : null,
    limit,
    level,
    percent: ratio !== null ? Math.min(100, Math.round((ratio / limit) * 100)) : 0,
  };
}

export function matchLivePositionsToDecisions(livePositions, trades) {
  const openDecisions = (Array.isArray(trades) ? trades : []).filter(t => {
    const p = t?.psychology;
    if (!p || p.recordType === 'execution' || p.positionHistory || p.orderExecution) return false;
    const check = p.decisionCheck;
    if (!check || check.parentTradeId) return false;
    if (check.action && !['entry', 'reentry'].includes(check.action)) return false;
    if (['skipped', 'cancelled', 'closed'].includes(t.status)) return false;
    if (p.processReview?.archivedAt || p.processReview?.outcome === 'noTrade') return false;
    if (check.alreadyClosed || check.executionStatus === 'closed') return false;
    return true;
  });

  return (Array.isArray(livePositions) ? livePositions : []).map(pos => {
    const key = normalizeAssetKey(pos.instId || pos.symbol);
    const matches = openDecisions
      .filter(t => normalizeAssetKey(t.asset) === key && (!t.direction || t.direction === pos.direction))
      .sort((a, b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || '')));
    const matched = matches[0] || null;
    return {
      ...pos,
      matchedDecisionId: matched?.id || '',
      matchedDecisionAsset: matched?.asset || '',
      matchedDecisionDate: matched?.date || '',
    };
  });
}

export function friendlyOkxError(code, msg = '') {
  const c = String(code || '').trim();
  const map = {
    '50004': 'OKX 接口响应超时，请稍后重试。',
    '50011': 'OKX 请求频率受限，请稍后再试。',
    '50101': 'API Key 与当前交易环境（实盘/模拟盘）不匹配，请检查模拟盘开关。',
    '50102': '请求时间戳偏差过大，请稍后重试。',
    '50103': 'OKX 鉴权请求头缺失，请重新填写 API 信息。',
    '50104': 'OKX Passphrase 为空或格式无效。',
    '50105': 'OKX Passphrase 不正确，请核对创建 API 时设置的口令。',
    '50106': 'OKX 签名长度或格式错误。',
    '50110': '当前出口 IP 不在你的 OKX API 白名单中。Cloudflare Workers 无固定 IP，请使用“仅读取、不绑 IP”的只读 API Key。',
    '50111': 'OKX API Key 无效或已删除，请检查是否复制完整。',
    '50113': 'OKX Secret Key 不正确，签名验证失败。',
    '50119': '该 OKX API Key 不存在或未启用。',
    '50120': '该 OKX API Key 权限不足，请确认勾选了「读取（Read）」权限。',
  };
  if (map[c]) return `${map[c]}（OKX ${c}）`;
  const detail = String(msg || '').trim();
  return detail ? `OKX 接口返回错误（${c || 'unknown'}）：${detail}` : `OKX 接口请求失败（${c || 'unknown'}）。`;
}
