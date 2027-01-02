import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.mjs';
import { credentials } from '../src/composables/account.mjs';
import { parseJournal } from '../src/composables/cloudJournal.mjs';
import { parsePositionCsv } from '../src/composables/journalIngestion.mjs';
import { summarizePortfolio } from '../src/composables/portfolio.mjs';
import { classifyAsset } from '../src/modules/alpha-factors/marketExchange.mjs';
import {
  attachAlgoOrdersToLivePositions,
  computeOkxLeverageSummary,
  extractBaseSymbol,
  friendlyOkxError,
  mapOkxBalance,
  mapOkxLivePositions,
  mapOkxPositionHistoryToTrade,
  maskApiKey,
  matchLivePositionsToDecisions,
  mergeSyncedPositions,
  overlayOkxLiveOnHoldings,
  sumOkxLiveUpl,
} from '../src/composables/okxSync.mjs';
import {
  decryptCredentials,
  encryptCredentials,
  runScheduledOkxSync,
  signOkxRequest,
} from '../worker/okxSync.mjs';

// 1. Pure domain mappers
assert.equal(maskApiKey('12345678-abcd-efgh'), '1234****efgh');
assert.equal(maskApiKey('short'), 'sh****');
assert.equal(extractBaseSymbol('ETH-USDT-SWAP'), 'ETH');
assert.equal(extractBaseSymbol('BTC-USD-250328'), 'BTC');

const balance = mapOkxBalance([
  {
    totalEq: '12450.75',
    isoEq: '500',
    adjEq: '12000',
    details: [
      { ccy: 'BTC', eq: '0.01' },
      { ccy: 'USDT', eq: '11500.5', availEq: '8200.25', upl: '320.4' },
    ],
  },
], '2026-12-01T00:00:00.000Z');
assert.equal(balance.totalEq, 12450.75);
assert.equal(balance.usdtEq, 11500.5);
assert.equal(balance.availEq, 8200.25);
assert.equal(balance.upl, 320.4);

const live = mapOkxLivePositions([
  {
    posId: 'p-zero',
    instId: 'SOL-USDT-SWAP',
    instType: 'SWAP',
    posSide: 'long',
    pos: '0',
  },
  {
    posId: 'p-eth',
    instId: 'ETH-USDT-SWAP',
    instType: 'SWAP',
    posSide: 'long',
    mgnMode: 'cross',
    ccy: 'USDT',
    pos: '10',
    avgPx: '3200.5',
    markPx: '3280.0',
    lever: '3',
    imr: '1066.83',
    notionalUsd: '3280',
    upl: '79.5',
    uplRatio: '0.0745',
    liqPx: '2150',
    cTime: '1764547200000',
    uTime: '1764550800000',
  },
  {
    posId: 'p-btc-net',
    instId: 'BTC-USDT-SWAP',
    instType: 'SWAP',
    posSide: 'net',
    mgnMode: 'isolated',
    ccy: 'USDT',
    pos: '-2',
    avgPx: '95000',
    markPx: '94000',
    lever: '5',
    margin: '380',
    notionalUsd: '1880',
    upl: '20',
    uplRatio: '0.0526',
    cTime: '1764554400000',
    uTime: '1764554400000',
  },
]);
assert.equal(live.length, 2);
assert.equal(live[0].symbol, 'BTC');
assert.equal(live[0].direction, '做空');
assert.equal(live[0].margin, 380);
assert.equal(live[1].symbol, 'ETH');
assert.equal(live[1].direction, '做多');
assert.equal(live[1].margin, 1066.83);

// 1b. Attach pending OKX TP/SL algo orders + Maker limit reduce-only TP orders
const liveWithAlgo = attachAlgoOrdersToLivePositions(live, [
  {
    instId: 'ETH-USDT-SWAP',
    tdMode: 'cross',
    posSide: 'long',
    ordType: 'oco',
    closeFraction: '1',
    slTriggerPx: '3050',
    tpTriggerPx: '3600',
    cTime: '1764551000000',
  },
  {
    instId: 'BTC-USDT-SWAP',
    tdMode: 'isolated',
    posSide: 'net',
    side: 'buy',
    ordType: 'conditional',
    slTriggerPx: '98000',
    tpTriggerPx: '',
    cTime: '1764555000000',
  },
], [
  {
    instId: 'ETH-USDT-SWAP',
    tdMode: 'cross',
    posSide: 'long',
    side: 'sell',
    reduceOnly: 'true',
    px: '3850',
  },
]);
assert.equal(liveWithAlgo.find(p => p.symbol === 'ETH').slTriggerPx, 3050);
assert.deepEqual(liveWithAlgo.find(p => p.symbol === 'ETH').tpPrices, [3600, 3850]);
assert.equal(liveWithAlgo.find(p => p.symbol === 'BTC').slTriggerPx, 98000);
assert.equal(liveWithAlgo.find(p => p.symbol === 'BTC').tpTriggerPx, null);

// 1d. Live overlay updates unstopped holdings & computes live UPL sum
const overlaid = overlayOkxLiveOnHoldings([
  {
    id: 'h-eth',
    asset: 'ETH',
    direction: '做多',
    margin: 500,
    notional: 1500,
    leverage: 3,
    entryPrice: 3200,
    stop: '',
    risk: null,
    stopStatus: 'unknown',
    warning: '未填止损',
  },
], liveWithAlgo);
assert.equal(overlaid[0].okxLiveSynced, true);
assert.equal(overlaid[0].stop, '3050');
assert.equal(overlaid[0].warning, '');
assert.ok(overlaid[0].risk > 0);
assert.equal(sumOkxLiveUpl(liveWithAlgo), 99.5);

// Single source of truth: if OKX has no live SL, stale manual SL is cleared using canonical classifyStopPnl shape
const clearedSl = overlayOkxLiveOnHoldings([
  {
    id: 'h-eth-stale',
    asset: 'ETH',
    direction: '做多',
    margin: 500,
    notional: 1500,
    leverage: 3,
    entryPrice: 3200,
    stop: '3100',
    risk: 45,
    stopStatus: 'loss',
    warning: '',
  },
], [{ ...liveWithAlgo.find(p => p.symbol === 'ETH'), slTriggerPx: null, slPrices: [], slOrders: [] }]);
assert.equal(clearedSl[0].stop, '');
assert.equal(clearedSl[0].risk, null);
assert.equal(clearedSl[0].lockedProfit, null);
assert.equal(clearedSl[0].stopStatus, 'unprotected');
assert.equal(clearedSl[0].warning, '未填止损');

// P0 #2: Unlogged OKX live positions are included in active risk rows so floating & rows stay consistent
const loggedAndUnlogged = overlayOkxLiveOnHoldings([
  { id: 'h-eth', asset: 'ETH', direction: '做多', margin: 500, notional: 1500 },
], liveWithAlgo, { okxConnected: true });
assert.equal(loggedAndUnlogged.length, 2);
assert.equal(loggedAndUnlogged.find(r => r.asset === 'ETH').unlogged, false);
assert.equal(loggedAndUnlogged.find(r => r.asset === 'BTC').unlogged, true);
const portfolioCheck = summarizePortfolio({
  rows: loggedAndUnlogged,
  equity: '5000',
  floating: String(sumOkxLiveUpl(liveWithAlgo)),
  limit: '10',
});
assert.equal(portfolioCheck.inconsistent, false);
assert.ok(portfolioCheck.after !== null);

// P0 #3: Duplicate unarchived decisions never double-count 1 live OKX position, and stale closed trade does not match new live trade
const noDoubleCount = overlayOkxLiveOnHoldings([
  { id: 'h-eth-old', asset: 'ETH', direction: '做多', executedAt: '2025-11-30T00:00:00.000Z' },
  { id: 'h-eth-new', asset: 'ETH', direction: '做多', okxPosId: 'p-eth', executedAt: '2025-12-01T00:00:00.000Z' },
], [liveWithAlgo.find(p => p.symbol === 'ETH')], { okxConnected: true });
assert.equal(noDoubleCount.length, 1);
assert.equal(noDoubleCount[0].id, 'h-eth-new');

const staleClosedMatch = matchLivePositionsToDecisions(
  [{ posId: 'p-eth-fresh', instId: 'ETH-USDT-SWAP', symbol: 'ETH', direction: '做多', cTime: '2025-12-05T10:00:00.000Z' }],
  [{
    id: 'dec-eth-yesterday',
    asset: 'ETH',
    direction: '做多',
    status: 'open',
    createdAt: '2025-12-04T01:00:00.000Z',
    psychology: { decisionCheck: { action: 'entry', executedAt: '2025-12-04T01:00:00.000Z' } },
  }],
  [{
    id: 'pos-hist-yesterday',
    asset: 'ETH-USDT-SWAP',
    direction: '做多',
    psychology: { positionHistory: { closed: true, openedAt: '2025-12-04T01:00:00.000Z', updated: '2025-12-04T12:00:00.000Z' } },
  }],
);
assert.equal(staleClosedMatch[0].matchedDecisionId, '');

// P1 #6: Partial SL weighting (50% coverage) + isolating partial close realizedPnl from routine fees
const partialSlLive = attachAlgoOrdersToLivePositions(
  mapOkxLivePositions([{
    posId: 'p-partial',
    instId: 'ETH-USDT-SWAP',
    instType: 'SWAP',
    posSide: 'long',
    mgnMode: 'isolated',
    ccy: 'USDT',
    pos: '10',
    avgPx: '3000',
    markPx: '3000',
    lever: '3',
    margin: '1000',
    notionalUsd: '3000',
    upl: '0',
    realizedPnl: '38',
    fee: '-2',
    fundingFee: '0',
    cTime: '1764547200000',
    uTime: '1764547200000',
  }]),
  [{
    instId: 'ETH-USDT-SWAP',
    tdMode: 'isolated',
    posSide: 'long',
    ordType: 'conditional',
    sz: '5',
    slTriggerPx: '2700',
    cTime: '1764547300000',
  }],
);
const partialRows = overlayOkxLiveOnHoldings([], partialSlLive, { okxConnected: true });
assert.equal(partialRows[0].slPartialCoverage, 50);
assert.equal(Math.round(partialRows[0].risk), 150); // 50% of 3000 notional * 10% drop = 150 (not 300)
assert.equal(partialRows[0].realizedPnl, 40); // 38 - (-2) = 40 partial close profit

// P1 #7: SOXL is classified as stock, not crypto, so BTC + SOL + SOXL is only 2 crypto longs
assert.equal(classifyAsset('SOXL'), 'stock');
assert.equal(classifyAsset('SOXL-USDT-SWAP'), 'stock');
const mixedCryptoSummary = summarizePortfolio({
  rows: [
    { asset: 'BTC', direction: '做多', notional: 3000, margin: 600, stopPnl: 63, risk: 0, lockedProfit: 63 },
    { asset: 'SOL', direction: '做多', notional: 600, margin: 200, stopPnl: -28, risk: 28, lockedProfit: 0 },
    { asset: 'SOXL', direction: '做多', notional: 100, margin: 100, stopPnl: -5, risk: 5, lockedProfit: 0 },
  ],
  equity: '2400',
  floating: '100',
});
assert.equal(mixedCryptoSummary.longCryptoCount, 2);
assert.equal(mixedCryptoSummary.sameSideConcentrated, false);

// When OKX live sync is connected & healthy, positions already closed on OKX drop from active risk
const afterClose = overlayOkxLiveOnHoldings([
  { id: 'h-eth', asset: 'ETH', direction: '做多', margin: 500, notional: 1500 },
  { id: 'h-sol-closed', asset: 'SOL', direction: '做多', margin: 300, notional: 900 },
], [liveWithAlgo.find(p => p.symbol === 'ETH')], { okxConnected: true });
assert.equal(afterClose.length, 1);
assert.equal(afterClose[0].asset, 'ETH');

const allClosed = overlayOkxLiveOnHoldings([
  { id: 'h-sol-closed', asset: 'SOL', direction: '做多', margin: 300, notional: 900 },
], [], { okxConnected: true });
assert.equal(allClosed.length, 0);

// 1c. Effective leverage summary (total notional / account equity vs 3x limit)
const levSafe = computeOkxLeverageSummary(
  [{ notionalUsd: 100 }, { notionalUsd: 900 }, { notionalUsd: 3000 }],
  { totalEq: 2416.19 },
  3,
);
assert.equal(levSafe.totalNotional, 4000);
assert.equal(levSafe.ratio, 1.66);
assert.equal(levSafe.level, 'safe');

const levWarn = computeOkxLeverageSummary(
  [{ margin: 1000, lever: 6 }],
  { totalEq: 2400 },
  3,
);
assert.equal(levWarn.totalNotional, 6000);
assert.equal(levWarn.ratio, 2.5);
assert.equal(levWarn.level, 'warn');

const levDanger = computeOkxLeverageSummary(
  [{ notionalUsd: 8000 }],
  { totalEq: 2400 },
  3,
);
assert.equal(levDanger.ratio, 3.33);
assert.equal(levDanger.level, 'danger');
assert.equal(levDanger.percent, 100);

// 2. Live position matching against open manual decisions
const matchedLive = matchLivePositionsToDecisions(live, [
  {
    id: 'dec-eth-open',
    asset: 'ETH',
    direction: '做多',
    date: '2025-12-01',
    createdAt: '2025-12-01T00:05:00.000Z',
    status: 'open',
    psychology: { decisionCheck: { action: 'entry' } },
  },
  {
    id: 'dec-btc-archived',
    asset: 'BTC-USDT-SWAP',
    direction: '做空',
    date: '2025-12-01',
    status: 'closed',
    psychology: { decisionCheck: { action: 'entry' }, processReview: { archivedAt: '2025-12-01T02:00:00Z' } },
  },
]);
assert.equal(matchedLive.find(p => p.symbol === 'ETH').matchedDecisionId, 'dec-eth-open');
assert.equal(matchedLive.find(p => p.symbol === 'BTC').matchedDecisionId, '');

// 3. Position history mapping & CSV cross-deduplication
const csvText = [
  'UID: 998877,{"userDownloadTimeZone":"+8"}',
  'Position Create Time,Position Update Time,Business Line,Instrument Name,Margin Mode,Direction,Margin Currency,Type,Pnl,Fee,Funding Fee,Liquidation Clearance Fee,Realized Pnl',
  '2025-12-01 08:00:00,2025-12-01 10:00:00,SWAP,ETH-USDT-SWAP,cross,long,USDT,Close all,120,-3.5,-1.5,0,115',
].join('\n');
const [csvTrade] = parsePositionCsv(csvText);
csvTrade.review = '已有人工复盘备注';
csvTrade.psychology.result.discipline = 'followed';

const apiSamePosition = mapOkxPositionHistoryToTrade({
  posId: 'pos-eth-1',
  instId: 'ETH-USDT-SWAP',
  instType: 'SWAP',
  direction: 'long',
  mgnMode: 'cross',
  ccy: 'USDT',
  type: '2',
  pnl: '120',
  fee: '-3.5',
  fundingFee: '-1.5',
  liqPenalty: '0',
  realizedPnl: '115',
  openAvgPx: '3200',
  closeAvgPx: '3320',
  lever: '3',
  cTime: String(Date.parse('2025-12-01T00:00:00.250Z')),
  uTime: String(Date.parse('2025-12-01T02:00:00.000Z')),
}, 'owner-1');
assert.equal(apiSamePosition.status, 'closed');
assert.equal(apiSamePosition.psychology.positionHistory.net, 115);
assert.equal(apiSamePosition.psychology.positionHistory.closed, true);

// Identical update time -> skipped without duplicating the CSV record
const noDup = mergeSyncedPositions([csvTrade], [apiSamePosition]);
assert.equal(noDup.merged.length, 1);
assert.equal(noDup.added, 0);
assert.equal(noDup.updated, 0);
assert.equal(noDup.merged[0].id, csvTrade.id);

// Newer update time -> updates in place, preserves original CSV ID, review, and discipline
const apiUpdated = mapOkxPositionHistoryToTrade({
  posId: 'pos-eth-1',
  instId: 'ETH-USDT-SWAP',
  instType: 'SWAP',
  direction: 'long',
  mgnMode: 'cross',
  ccy: 'USDT',
  type: '2',
  pnl: '130',
  fee: '-3.5',
  fundingFee: '-1.5',
  liqPenalty: '0',
  realizedPnl: '125',
  cTime: String(Date.parse('2025-12-01T00:00:00.250Z')),
  uTime: String(Date.parse('2025-12-01T02:05:00.000Z')),
}, 'owner-1');
const updatedMerge = mergeSyncedPositions([csvTrade], [apiUpdated]);
assert.equal(updatedMerge.merged.length, 1);
assert.equal(updatedMerge.added, 0);
assert.equal(updatedMerge.updated, 1);
assert.equal(updatedMerge.merged[0].id, csvTrade.id);
assert.equal(updatedMerge.merged[0].review, '已有人工复盘备注');
assert.equal(updatedMerge.merged[0].psychology.result.discipline, 'followed');
assert.equal(updatedMerge.merged[0].psychology.positionHistory.net, 125);

assert.match(friendlyOkxError('50110'), /白名单/);
assert.match(friendlyOkxError('50105'), /Passphrase/);

// 4. AES-GCM encryption & HMAC-SHA256 signing
const cipher = await encryptCredentials('master-secret-key-2027', {
  apiKey: 'ak_test_123456',
  secretKey: 'sk_test_secret',
  passphrase: 'pp_test_pass',
});
assert.ok(cipher.startsWith('v1:'));
assert.ok(!cipher.includes('ak_test_123456'));
assert.ok(!cipher.includes('sk_test_secret'));
assert.ok(!cipher.includes('pp_test_pass'));
const decrypted = await decryptCredentials('master-secret-key-2027', cipher);
assert.deepEqual(decrypted, {
  apiKey: 'ak_test_123456',
  secretKey: 'sk_test_secret',
  passphrase: 'pp_test_pass',
});
await assert.rejects(decryptCredentials('wrong-master-secret', cipher));

const sig = await signOkxRequest('my-secret', '2026-01-01T00:00:00.000Z', 'GET', '/api/v5/account/balance');
assert.ok(typeof sig === 'string' && sig.length > 20);

// 5. Full Worker + D1 + Cron integration test
const sql = new DatabaseSync(':memory:');
const DB = {
  prepare(query) {
    return {
      query,
      args: [],
      bind(...args) { return { ...this, args }; },
    };
  },
  async batch(statements) {
    sql.exec('BEGIN');
    try {
      const result = statements.map(({ query, args }) => ({
        results: sql.prepare(query).all(...args),
      }));
      sql.exec('COMMIT');
      return result;
    } catch (e) {
      sql.exec('ROLLBACK');
      throw e;
    }
  },
};

const origin = 'https://journal.example.org';
const env = { DB, OKX_CRED_SECRET: 'test-encryption-secret-for-worker' };

async function registerUser(email, password) {
  const payload = await credentials(email, password);
  const res = await worker.fetch(new Request(`${origin}/api/auth/register`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }), env);
  assert.equal(res.status, 200);
  return res.headers.get('Set-Cookie').split(';')[0];
}

const cookieA = await registerUser('trader@example.org', 'password123');

// Mock OKX private API responses
let okxHistoryMock = [
  {
    posId: 'pos-sol-1',
    instId: 'SOL-USDT-SWAP',
    instType: 'SWAP',
    direction: 'long',
    mgnMode: 'cross',
    ccy: 'USDT',
    type: '2',
    pnl: '88.5',
    fee: '-2.5',
    fundingFee: '-1.0',
    liqPenalty: '0',
    realizedPnl: '85.0',
    openAvgPx: '180',
    closeAvgPx: '195',
    lever: '3',
    cTime: String(Date.parse('2026-12-20T01:00:00.000Z')),
    uTime: String(Date.parse('2026-12-20T08:00:00.000Z')),
  },
];
let okxLiveMock = [
  {
    posId: 'pos-eth-live',
    instId: 'ETH-USDT-SWAP',
    instType: 'SWAP',
    posSide: 'long',
    mgnMode: 'cross',
    ccy: 'USDT',
    pos: '5',
    avgPx: '3300',
    markPx: '3350',
    lever: '3',
    imr: '550',
    notionalUsd: '1675',
    upl: '25',
    uplRatio: '0.045',
    cTime: String(Date.parse('2026-12-21T02:00:00.000Z')),
    uTime: String(Date.parse('2026-12-21T03:00:00.000Z')),
  },
];
let okxRequests = [];
let failOcoQuery = false;

globalThis.fetch = async (url, options = {}) => {
  const u = new URL(url);
  assert.equal(u.origin, 'https://www.okx.com');
  assert.ok(options.headers['OK-ACCESS-KEY']);
  assert.ok(options.headers['OK-ACCESS-SIGN']);
  assert.ok(options.headers['OK-ACCESS-TIMESTAMP']);
  assert.ok(options.headers['OK-ACCESS-PASSPHRASE']);
  okxRequests.push({ path: u.pathname + u.search, simulated: options.headers['x-simulated-trading'] || '' });
  if (options.headers['OK-ACCESS-PASSPHRASE'] === 'bad-pass') {
    return Response.json({ code: '50105', msg: 'Passphrase incorrect', data: [] });
  }
  if (u.pathname === '/api/v5/account/balance') {
    return Response.json({
      code: '0',
      msg: '',
      data: [{ totalEq: '9800.5', details: [{ ccy: 'USDT', eq: '9800.5', availEq: '7200' }] }],
    });
  }
  if (u.pathname === '/api/v5/account/positions') {
    return Response.json({ code: '0', msg: '', data: okxLiveMock });
  }
  if (u.pathname === '/api/v5/trade/orders-algo-pending') {
    const ordType = u.searchParams.get('ordType');
    assert.ok(['oco', 'conditional', 'move_order_stop'].includes(ordType), `Unexpected ordType: ${ordType}`);
    if (ordType === 'oco' && failOcoQuery) {
      return Response.json({ code: '50011', msg: 'Too Many Requests', data: [] });
    }
    if (ordType === 'oco') {
      return Response.json({
        code: '0',
        msg: '',
        data: [
          {
            instId: 'ETH-USDT-SWAP',
            tdMode: 'cross',
            posSide: 'long',
            ordType: 'oco',
            closeFraction: '1',
            slTriggerPx: '3120',
            tpTriggerPx: '3650',
            cTime: '1766286000000',
          },
        ],
      });
    }
    return Response.json({ code: '0', msg: '', data: [] });
  }
  if (u.pathname === '/api/v5/trade/orders-pending') {
    return Response.json({ code: '0', msg: '', data: [] });
  }
  if (u.pathname === '/api/v5/account/positions-history') {
    return Response.json({ code: '0', msg: '', data: okxHistoryMock });
  }
  return Response.json({ code: '404', msg: 'not found', data: [] }, { status: 404 });
};

async function okxApi(path, { method = 'GET', cookie = cookieA, body, sourceOrigin = origin, bindings = env } = {}) {
  const res = await worker.fetch(new Request(`${origin}/api/okx${path}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(method !== 'GET' ? { Origin: sourceOrigin } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }), bindings);
  return { status: res.status, data: await res.json() };
}

// Unauthenticated -> 401
assert.equal((await okxApi('/status', { cookie: '' })).status, 401);

// Initial status: unconfigured
const st0 = await okxApi('/status');
assert.equal(st0.status, 200);
assert.equal(st0.data.configured, false);
assert.equal(st0.data.canStoreInDb, true);

// Cross-origin POST -> 403
assert.equal(
  (await okxApi('/credentials', { method: 'POST', sourceOrigin: 'https://evil.example', body: {} })).status,
  403,
);

// Missing encryption secret -> 503
assert.equal(
  (await okxApi('/credentials', { method: 'POST', body: { apiKey: 'k', secretKey: 's', passphrase: 'p' }, bindings: { DB } })).status,
  503,
);

// Invalid passphrase rejected before saving
const badSave = await okxApi('/credentials', {
  method: 'POST',
  body: { apiKey: 'okx-key-12345678', secretKey: 'okx-secret-xyz', passphrase: 'bad-pass' },
});
assert.equal(badSave.status, 400);
assert.match(badSave.data.error, /Passphrase/);

// Valid credentials -> verifies, encrypts, performs initial sync into journal_parts
okxRequests = [];
const saved = await okxApi('/credentials', {
  method: 'POST',
  body: { apiKey: 'okx-key-12345678', secretKey: 'okx-secret-xyz', passphrase: 'good-pass', simulated: true, autoSync: true },
});
assert.equal(saved.status, 200);
assert.equal(saved.data.configured, true);
assert.equal(saved.data.apiKeyMask, 'okx-****5678');
assert.equal(saved.data.sync.added, 1);
assert.equal(saved.data.sync.livePositions.length, 1);
assert.equal(saved.data.sync.livePositions[0].slTriggerPx, 3120);
assert.equal(saved.data.sync.livePositions[0].tpTriggerPx, 3650);
assert.equal(saved.data.sync.accountEquity.totalEq, 9800.5);
assert.ok(okxRequests.every(r => r.simulated === '1'));

// Check D1 ciphertext does not expose secrets
const storedRow = sql.prepare('SELECT cipher, api_key_mask FROM okx_credentials').get();
assert.ok(!storedRow.cipher.includes('okx-secret-xyz'));
assert.ok(!storedRow.cipher.includes('good-pass'));

// Verify synced closed position is immediately readable by standard /api/journal client
const journalRes = await worker.fetch(new Request(`${origin}/api/journal`, {
  method: 'GET',
  headers: { Cookie: cookieA },
}), env);
const journal = parseJournal(await journalRes.json());
assert.equal(journal.trades.length, 1);
assert.equal(journal.trades[0].asset, 'SOL-USDT-SWAP');
assert.equal(journal.trades[0].psychology.positionHistory.net, 85);

// P0 #4: When OKX algo query fails transiently, live sync degrades gracefully and preserves previous SL/TP
failOcoQuery = true;
const degradedLive = await okxApi('/live');
assert.equal(degradedLive.status, 200);
assert.equal(degradedLive.data.algoDegraded, true);
assert.equal(degradedLive.data.livePositions[0].slTriggerPx, 3120);
assert.equal(degradedLive.data.livePositions[0].tpTriggerPx, 3650);
failOcoQuery = false;

// GET /api/okx/live updates live positions & aligns lastSyncAt without calling positions-history
okxRequests = [];
okxLiveMock = [];
const liveRes = await okxApi('/live');
assert.equal(liveRes.status, 200);
assert.equal(liveRes.data.livePositions.length, 0);
assert.ok(!okxRequests.some(r => r.path.includes('positions-history')));
const statusAfterLive = await okxApi('/status');
assert.equal(statusAfterLive.data.syncState.lastSyncAt, liveRes.data.syncedAt);

// Cron scheduled sync picks up a newly closed position automatically and exposes updated journalVersion
okxHistoryMock = [
  ...okxHistoryMock,
  {
    posId: 'pos-eth-closed-2',
    instId: 'ETH-USDT-SWAP',
    instType: 'SWAP',
    direction: 'long',
    mgnMode: 'cross',
    ccy: 'USDT',
    type: '2',
    pnl: '50',
    fee: '-1',
    fundingFee: '0',
    liqPenalty: '0',
    realizedPnl: '49',
    cTime: String(Date.parse('2026-12-21T02:00:00.000Z')),
    uTime: String(Date.parse('2026-12-21T06:00:00.000Z')),
  },
];
const cronRes = await runScheduledOkxSync(env);
assert.equal(cronRes.synced, 1);
assert.equal(cronRes.errors.length, 0);

const journalAfterCronPayload = await (await worker.fetch(new Request(`${origin}/api/journal`, {
  method: 'GET',
  headers: { Cookie: cookieA },
}), env)).json();
const journalAfterCron = parseJournal(journalAfterCronPayload);
assert.equal(journalAfterCron.trades.length, 2);
// P0 #1: /api/okx/status and /api/okx/live report the exact post-Cron journalVersion so open tabs can reload cleanly
const statusAfterCron = await okxApi('/status');
assert.equal(statusAfterCron.data.journalVersion, journalAfterCronPayload.version);
const liveAfterCron = await okxApi('/live');
assert.equal(liveAfterCron.data.journalVersion, journalAfterCronPayload.version);

// Disable autoSync -> cron skips user
const toggleRes = await okxApi('/settings', { method: 'POST', body: { autoSync: false } });
assert.equal(toggleRes.status, 200);
assert.equal(toggleRes.data.autoSync, false);
const cronSkipped = await runScheduledOkxSync(env);
assert.equal(cronSkipped.synced, 0);

// Disconnect removes credentials but preserves journal trades
const delRes = await okxApi('/credentials', { method: 'DELETE' });
assert.equal(delRes.status, 200);
assert.equal((await okxApi('/status')).data.configured, false);
const journalAfterDisconnect = parseJournal(await (await worker.fetch(new Request(`${origin}/api/journal`, {
  method: 'GET',
  headers: { Cookie: cookieA },
}), env)).json());
assert.equal(journalAfterDisconnect.trades.length, 2);

// Env-secret fallback mode works for sole user, and respects OKX_OWNER_EMAIL when multiple users exist
const envOnly = {
  DB,
  OKX_API_KEY: 'env-key-99990000',
  OKX_API_SECRET: 'env-secret',
  OKX_API_PASSPHRASE: 'env-pass',
  OKX_OWNER_EMAIL: 'trader@example.org',
};
const envStatusA = await okxApi('/status', { bindings: envOnly });
assert.equal(envStatusA.data.configured, true);
assert.equal(envStatusA.data.source, 'env');

const cookieB = await registerUser('other@example.org', 'password123');
const envStatusB = await okxApi('/status', { cookie: cookieB, bindings: envOnly });
assert.equal(envStatusB.data.configured, false);
assert.equal(envStatusB.data.source, 'none');

console.log('okxSync tests passed.');
