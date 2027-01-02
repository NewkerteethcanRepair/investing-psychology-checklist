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

  const embeddedAlgos = Array.isArray(raw.closeOrderAlgo)
    ? [...raw.closeOrderAlgo].sort((a, b) => {
      const aFull = String(a?.closeFraction || '') === '1' || !a?.sz ? 1 : 0;
      const bFull = String(b?.closeFraction || '') === '1' || !b?.sz ? 1 : 0;
      return bFull - aFull;
    })
    : [];
  const slOrders = [];
  let slTriggerPx = null;
  let tpTriggerPx = null;
  for (const algo of embeddedAlgos) {
    const sl = num(algo?.slTriggerPx);
    const tp = num(algo?.tpTriggerPx);
    if (sl !== null && sl > 0) {
      if (slTriggerPx === null) slTriggerPx = sl;
      slOrders.push({
        price: sl,
        sz: num(algo?.sz),
        closeFraction: String(algo?.closeFraction || ''),
      });
    }
    if (tpTriggerPx === null && tp !== null && tp > 0) tpTriggerPx = tp;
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
    slOrders,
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

function addUniqueSlOrder(list, entry) {
  if (!entry || entry.price === null || entry.price <= 0) return;
  if (list.some(item =>
    Math.abs(item.price - entry.price) <= 1e-10 &&
    item.sz === entry.sz &&
    item.closeFraction === entry.closeFraction
  )) return;
  list.push(entry);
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
    const slOrders = [];
    const posInst = String(pos.instId || '').trim().toUpperCase();
    for (const algo of rankedAlgos) {
      if (!algo || String(algo.instId || '').trim().toUpperCase() !== posInst) continue;
      if (algo.tdMode && pos.mgnMode && String(algo.tdMode).toLowerCase() !== pos.mgnMode) continue;
      const dir = algoDirection(algo);
      if (dir && dir !== pos.direction) continue;
      const algoSl = num(algo.slTriggerPx);
      const algoTp = num(algo.tpTriggerPx);
      if (algoSl !== null && algoSl > 0) {
        addUniquePrice(slPrices, algoSl);
        addUniqueSlOrder(slOrders, {
          price: algoSl,
          sz: num(algo.sz),
          closeFraction: String(algo.closeFraction || ''),
        });
      }
      addUniquePrice(tpPrices, algoTp);
    }
    // Include embedded closeOrderAlgo from /account/positions as fallback after full-ranked algo orders.
    for (const embedded of Array.isArray(pos.slOrders) ? pos.slOrders : []) {
      addUniquePrice(slPrices, embedded.price);
      addUniqueSlOrder(slOrders, embedded);
    }
    addUniquePrice(slPrices, pos.slTriggerPx ?? null);
    addUniquePrice(tpPrices, pos.tpTriggerPx ?? null);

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
      slOrders,
    };
  });
}

function candidateMeta(item) {
  const check = item?.psychology?.decisionCheck;
  return {
    id: item?.id || '',
    assetKey: normalizeAssetKey(item?.asset || item?.symbol || ''),
    direction: item?.direction || '',
    okxPosId: String(item?.okxPosId || check?.okxPosId || '').trim(),
    okxOpenedAt: String(item?.okxOpenedAt || check?.okxOpenedAt || '').trim(),
    openedMs: Date.parse(item?.okxOpenedAt || check?.okxOpenedAt || item?.executedAt || check?.executedAt || item?.createdAt || item?.date || ''),
  };
}

function wasClosedBeforeLive(meta, livePos, closedPositions) {
  if (!Array.isArray(closedPositions) || !closedPositions.length) return false;
  const liveOpenMs = Date.parse(livePos?.cTime || '');
  if (!Number.isFinite(liveOpenMs) || !Number.isFinite(meta.openedMs)) return false;
  // Only guard when the candidate decision predates the live position by more than 5 minutes.
  if (meta.openedMs >= liveOpenMs - 5 * 60 * 1000) return false;
  return closedPositions.some(rec => {
    const pos = rec?.psychology?.positionHistory;
    if (!pos?.closed) return false;
    if (normalizeAssetKey(rec.asset) !== meta.assetKey) return false;
    if (meta.direction && rec.direction && rec.direction !== meta.direction) return false;
    const closedOpenMs = Date.parse(pos.openedAt || '');
    const closedEndMs = Date.parse(pos.updated || pos.openedAt || '');
    if (!Number.isFinite(closedOpenMs) || !Number.isFinite(closedEndMs)) return false;
    return Math.abs(closedOpenMs - meta.openedMs) <= 86400000 && closedEndMs <= liveOpenMs + 60000;
  });
}

// Single canonical 1-to-1 pairing between live OKX positions and open decisions/holdings.
// Prevents double-counting when two unarchived decisions share the same symbol+direction,
// and prevents binding a brand-new OKX position to yesterday's unarchived closed trade.
export function pairLivePositionsWithDecisions(livePositions, candidates, closedPositions = []) {
  const liveList = Array.isArray(livePositions) ? livePositions : [];
  const candList = Array.isArray(candidates) ? candidates : [];
  const byPosId = new Map();
  const byCandidateId = new Map();
  const usedCandidates = new Set();
  const metas = candList.map(item => ({ item, meta: candidateMeta(item) }));

  // Pass 1: Exact okxPosId match.
  for (const pos of liveList) {
    if (!pos?.posId) continue;
    const liveOpenMs = Date.parse(pos.cTime || '');
    const hit = metas.find(({ meta }) => {
      if (!meta.id || usedCandidates.has(meta.id)) return false;
      if (meta.okxPosId !== pos.posId) return false;
      if (meta.okxOpenedAt && Number.isFinite(liveOpenMs)) {
        const candOpenMs = Date.parse(meta.okxOpenedAt);
        if (Number.isFinite(candOpenMs) && Math.abs(candOpenMs - liveOpenMs) > 10000) return false;
      }
      return true;
    });
    if (hit) {
      usedCandidates.add(hit.meta.id);
      byPosId.set(pos.posId, hit.item);
      byCandidateId.set(hit.meta.id, pos);
    }
  }

  // Pass 2: Closest-in-time symbol + direction match (excluding stale decisions already closed before live.cTime).
  for (const pos of liveList) {
    if (!pos?.posId || byPosId.has(pos.posId)) continue;
    const posKey = normalizeAssetKey(pos.instId || pos.symbol);
    if (!posKey) continue;
    const liveOpenMs = Date.parse(pos.cTime || '');
    const eligible = metas
      .filter(({ meta }) => {
        if (!meta.id || usedCandidates.has(meta.id)) return false;
        if (meta.okxPosId && meta.okxPosId !== pos.posId) return false;
        if (meta.assetKey !== posKey) return false;
        if (meta.direction && pos.direction && meta.direction !== pos.direction) return false;
        if (wasClosedBeforeLive(meta, pos, closedPositions)) return false;
        return true;
      })
      .sort((a, b) => {
        const gapA = Number.isFinite(liveOpenMs) && Number.isFinite(a.meta.openedMs)
          ? Math.abs(a.meta.openedMs - liveOpenMs) : Number.MAX_SAFE_INTEGER;
        const gapB = Number.isFinite(liveOpenMs) && Number.isFinite(b.meta.openedMs)
          ? Math.abs(b.meta.openedMs - liveOpenMs) : Number.MAX_SAFE_INTEGER;
        return gapA - gapB;
      });
    const best = eligible[0];
    if (best) {
      usedCandidates.add(best.meta.id);
      byPosId.set(pos.posId, best.item);
      byCandidateId.set(best.meta.id, pos);
    }
  }

  return { byPosId, byCandidateId };
}

export function findLivePositionForTrade(trade, livePositions, allDecisions = null, closedPositions = []) {
  if (!trade || !Array.isArray(livePositions) || !livePositions.length) return null;
  if (Array.isArray(allDecisions) && allDecisions.length) {
    const { byCandidateId } = pairLivePositionsWithDecisions(livePositions, allDecisions, closedPositions);
    return byCandidateId.get(trade.id) || null;
  }
  const { byCandidateId } = pairLivePositionsWithDecisions(livePositions, [trade], closedPositions);
  return byCandidateId.get(trade.id) || null;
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

function computeLiveStopPnl(live, direction, entryNotional, liveEntry) {
  if (!entryNotional || !liveEntry || live?.slTriggerPx == null) return null;
  const orders = Array.isArray(live.slOrders) && live.slOrders.length
    ? live.slOrders
    : [{ price: live.slTriggerPx, sz: null, closeFraction: '1' }];
  if (!orders.length) return null;

  const posSz = num(live.pos);
  const fullOrder = orders.find(o =>
    o.closeFraction === '1' ||
    o.sz === null ||
    o.sz <= 0 ||
    (posSz !== null && posSz > 0 && o.sz >= posSz * 0.99)
  );
  if (fullOrder) {
    const stopText = String(fullOrder.price);
    const stopPnl = computeStopPnl({ direction, notional: entryNotional, entryPrice: liveEntry, stop: stopText });
    return stopPnl !== null ? { stopPnl, coverage: 1, stopText } : null;
  }

  // Partial SL orders: weight each order by its fraction of total position size (capped at 100%).
  if (posSz === null || posSz <= 0) {
    const stopText = String(orders[0].price);
    const stopPnl = computeStopPnl({ direction, notional: entryNotional, entryPrice: liveEntry, stop: stopText });
    return stopPnl !== null ? { stopPnl, coverage: 1, stopText } : null;
  }
  let remaining = posSz;
  let weightedPnl = 0;
  let coveredSz = 0;
  const labels = [];
  for (const order of orders) {
    if (remaining <= 1e-12) break;
    const take = Math.min(remaining, order.sz);
    const frac = take / posSz;
    const legPnl = computeStopPnl({
      direction,
      notional: entryNotional * frac,
      entryPrice: liveEntry,
      stop: String(order.price),
    });
    if (legPnl !== null) {
      weightedPnl += legPnl;
      coveredSz += take;
      remaining -= take;
      labels.push(String(order.price));
    }
  }
  if (coveredSz <= 0) return null;
  return {
    stopPnl: weightedPnl,
    coverage: Math.min(1, coveredSz / posSz),
    stopText: labels.join(' / '),
  };
}

function extractOkxPartialRealizedPnl(live) {
  const raw = num(live?.realizedPnl);
  if (raw === null) return null;
  const fee = num(live?.fee) ?? 0;
  const funding = num(live?.fundingFee) ?? 0;
  // Isolate partial-close PnL from routine open fee and funding settlements.
  const partialClosePnl = raw - fee - funding;
  if (Math.abs(partialClosePnl) < 0.5) return null;
  return Number(partialClosePnl.toFixed(2));
}

function buildLiveHoldingRow(live, matchedRow = null) {
  const direction = matchedRow?.direction || live.direction || '';
  const liveMargin = num(live.margin) ?? matchedRow?.margin ?? null;
  const liveLeverage = num(live.lever) ?? matchedRow?.leverage ?? null;
  const liveNotional = num(live.notionalUsd)
    ?? (liveMargin !== null && liveLeverage !== null ? liveMargin * liveLeverage : (matchedRow?.notional ?? null));
  const liveEntry = num(live.avgPx) ?? matchedRow?.entryPrice ?? null;
  const liveMark = num(live.markPx);
  const entryNotional = liveNotional !== null && liveEntry !== null && liveMark !== null && liveMark > 0
    ? liveNotional * (liveEntry / liveMark)
    : liveNotional;

  const stopCalc = computeLiveStopPnl(live, direction, entryNotional, liveEntry);
  const stopInfo = stopCalc !== null
    ? classifyStopPnl('', { fallbackStopPnl: stopCalc.stopPnl, hasStopLevel: true })
    : classifyStopPnl('', { hasStopLevel: false });

  const partialRealized = extractOkxPartialRealizedPnl(live);
  const realizedPnl = partialRealized !== null ? partialRealized : (matchedRow?.realizedPnl ?? null);
  const realizedLoss = partialRealized !== null
    ? (partialRealized < 0 ? Math.abs(partialRealized) : 0)
    : (matchedRow?.realizedLoss ?? 0);
  const realizedProfit = partialRealized !== null
    ? (partialRealized > 0 ? partialRealized : 0)
    : (matchedRow?.realizedProfit ?? 0);
  const realizedCount = partialRealized !== null ? 1 : (matchedRow?.realizedCount ?? 0);

  const partialCoveragePct = stopCalc && stopCalc.coverage < 0.99
    ? Math.round(stopCalc.coverage * 100)
    : null;

  const base = matchedRow || {
    id: `okx-live:${live.posId}`,
    asset: live.symbol,
    direction,
    date: live.cTime ? live.cTime.slice(0, 10) : '',
    factorSnapshot: null,
    name: [live.symbol, direction].filter(Boolean).join(' '),
    unlogged: true,
  };

  return {
    ...base,
    unlogged: !matchedRow,
    okxPosId: live.posId,
    okxLivePosition: live,
    margin: liveMargin,
    leverage: liveLeverage,
    notional: liveNotional,
    entryPrice: liveEntry,
    stop: stopCalc ? stopCalc.stopText : '',
    takeProfit: live.tpTriggerPx !== null && live.tpTriggerPx !== undefined ? String(live.tpTriggerPx) : '',
    stopPnl: stopInfo.stopPnl,
    risk: stopInfo.risk,
    lockedProfit: stopInfo.lockedProfit,
    stopStatus: stopInfo.status,
    autoComputed: stopInfo.autoComputed,
    estimated: stopInfo.autoComputed,
    warning: partialCoveragePct !== null ? `SL 仅覆盖 ${partialCoveragePct}% 仓位` : stopInfo.warning,
    slPartialCoverage: partialCoveragePct,
    slNeedsCheck: false,
    realizedPnl,
    realizedLoss,
    realizedProfit,
    realizedCount,
    okxLiveSynced: true,
    okxAlgoDegraded: Boolean(live.algoDegraded),
    okxSl: live.slTriggerPx ?? null,
    okxTp: live.tpTriggerPx ?? null,
    okxSlPrices: Array.isArray(live.slPrices) ? live.slPrices : [],
    okxTpPrices: Array.isArray(live.tpPrices) ? live.tpPrices : [],
    okxUpl: live.upl ?? null,
  };
}

export function overlayOkxLiveOnHoldings(rows, livePositions, { okxConnected = false, closedPositions = [] } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const liveList = Array.isArray(livePositions) ? livePositions : [];
  if (!okxConnected && !liveList.length) return list;

  const { byPosId, byCandidateId } = pairLivePositionsWithDecisions(liveList, list, closedPositions);

  if (okxConnected) {
    // When OKX live sync is active and healthy, livePositions is the single source of truth:
    // every live position appears exactly once (logged or unlogged) so rows and floating PnL always align.
    return liveList.map(live => buildLiveHoldingRow(live, byPosId.get(live.posId) || null));
  }

  return list.map(row => {
    const live = byCandidateId.get(row.id);
    return live ? buildLiveHoldingRow(live, row) : row;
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

export function matchLivePositionsToDecisions(livePositions, trades, closedPositions = []) {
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

  const closedList = closedPositions.length
    ? closedPositions
    : (Array.isArray(trades) ? trades.filter(t => t?.psychology?.positionHistory?.closed) : []);
  const { byPosId } = pairLivePositionsWithDecisions(livePositions, openDecisions, closedList);

  return (Array.isArray(livePositions) ? livePositions : []).map(pos => {
    const matched = byPosId.get(pos.posId) || null;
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
