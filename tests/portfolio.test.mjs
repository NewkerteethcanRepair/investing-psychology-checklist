import assert from 'node:assert/strict';
import {holdingRows, previewAdd, summarizePortfolio} from '../src/composables/portfolio.mjs';
import {positionMatches, applyMatch} from '../src/composables/positionMatches.mjs';

const entry = (id,investment,leverage,riskAtStop) => ({
  id,asset:id,direction:'做多',status:'open',createdAt:'2026-11-20T00:00:00Z',
  psychology:{decisionCheck:{action:'entry',investment,leverage,plan:{stop:'58000',riskAtStop}}}
});
const btc = entry('BTC',400,5,'80 USDT');
const trades = [btc,entry('SNDK',300,3,45),entry('XAU',350,5,60)];
const rows = holdingRows([...trades,...['planned','closed','skipped','cancelled'].map(status => ({...btc,id:status,status})),
  {...btc,id:'import',psychology:{recordType:'execution'}},
  {...btc,id:'archive',psychology:{processReview:{archivedAt:'yesterday'}}},
  {...btc,id:'none',psychology:{processReview:{outcome:'noTrade'}}}]);
assert.equal(rows.length,3);
const account = {rows, equity:'3500',floating:'0',limit:'6',riskMode:'equity'};
const baseSummary = summarizePortfolio(account);
assert.equal(baseSummary.risk, 185);
assert.equal(baseSummary.margin, 1050);
assert.equal(baseSummary.notional, 4650);
assert.equal(baseSummary.remaining, 185);
assert.equal(baseSummary.inconsistent, false);
assert.equal(baseSummary.pct, 185 / 3500 * 100);
assert.equal(baseSummary.after, 3315);
assert.equal(baseSummary.exceeded, false);
assert.equal(summarizePortfolio({...account,floating:'-90'}).after,3405);
assert.equal(summarizePortfolio({...account,floating:'10'}).remaining,195);
assert.equal(summarizePortfolio({...account,floating:''}).assumedZeroFloating,true);
assert.equal(summarizePortfolio({...account,floating:'-200'}).after,null);
const add = {parent:'BTC',size:'200',before:2000,leverage:5,plan:btc.psychology.decisionCheck.plan,edits:{riskAtStop:'150'}};
const after = summarizePortfolio(account,add,previewAdd(add));
assert.equal(after.margin,1250);
assert.equal(after.notional,5650);
assert.equal(after.after,3245);
assert.equal(after.exceeded,true);
add.edits = {stop:'57000'};
const missingStopAfter = summarizePortfolio(account,add,previewAdd(add));
assert.equal(missingStopAfter.riskComplete, false);
assert.equal(missingStopAfter.unprotectedCount, 1);
assert.equal(holdingRows([{...btc,psychology:{}}])[0].warning,'未填止损');
const child = {id:'add',psychology:{decisionCheck:{action:'add',parentTradeId:'BTC',marginInput:true,actualSize:'25%',leverage:2}}};
assert.equal(holdingRows([btc,child])[0].margin,400);
child.psychology.decisionCheck.executedAt = btc.createdAt;
const resized = holdingRows([btc,child])[0];
assert.equal(resized.margin,650);
assert.equal(resized.notional,2500);
assert.equal(resized.risk,80);
assert.equal(resized.slNeedsCheck,true);
const review = {outcome:'executed',actualPnl:-22};
btc.psychology.processReview = review;
const position = (id,h,overrides={}) => ({id,asset:'BTC-USDT-SWAP',direction:'做多',psychology:{positionHistory:{
  closed:true,currency:'USDT',net:-22,openedAt:new Date(Date.parse(btc.createdAt)+h*3600000).toISOString(),...overrides}}});
const history = [position('far',5),position('near',-1),position('late',25),position('open',0,{closed:false}),
  position('unit',0,{currency:'BTC'}),position('missing',0,{net:null}),{...position('short',0),direction:'做空'},
  {...position('wrong',0),asset:'WBTC'},position('used',0),{id:'other',psychology:{processReview:{positionId:'used'}}}];
assert.deepEqual(positionMatches(btc,history).map(t=>t.id),['near','far']);
assert.ok(applyMatch(btc,history,review,'used'));
assert.ok(applyMatch(btc,history,{...review,actualPnl:0},'near'));
assert.equal(applyMatch(btc,history,review,'near'),'');
assert.equal(review.positionId,'near');
applyMatch(btc,history,review,undefined);
assert.equal(review.positionId,undefined);

const historical = {...btc,date:'2026-09-01',psychology:{...btc.psychology,stage:'after'}};
assert.deepEqual(positionMatches(historical,[...history,{...position('same',-1920),date:historical.date}]).map(t=>t.id),['same']);
const withFactorSnap = {
  ...btc,
  id: 'with-snap',
  psychology: {
    decisionCheck: {
      ...btc.psychology.decisionCheck,
      factorSnapshot: { symbol: 'BTC', assetClass: 'crypto', compositeScore: 80.2 },
    },
  },
};
assert.equal(holdingRows([withFactorSnap])[0].factorSnapshot.compositeScore, 80.2);

// Partial stop-loss (e.g. reduce 50% with locked loss -40 USDT) surfaces in holdingRows & summarizePortfolio,
// while SL is updated via exitAdjustments instead of positionExit.
const partialStop = {
  id: 'reduce-half',
  psychology: {
    decisionCheck: {
      action: 'reduce',
      parentTradeId: 'BTC',
      actualSize: '50%',
      realizedPnl: -40,
      executedAt: '2026-11-20T02:00:00Z',
    },
  },
};
const btcAdjusted = entry('BTC', 400, 5, '80 USDT');
btcAdjusted.psychology.exitAdjustments = {
  status: 'changed',
  updatedAt: '2026-11-20T02:05:00Z',
  items: [{ at: '2026-11-20T02:05:00Z', targets: ['stop'], reason: 'risk', changes: { stop: { from: '58000', to: '58000', amount: '40 USDT' } } }],
};
const reducedRows = holdingRows([btcAdjusted, partialStop]);
assert.equal(reducedRows[0].margin, 200);
assert.equal(reducedRows[0].notional, 1000);
assert.equal(reducedRows[0].risk, 40);
assert.equal(reducedRows[0].slNeedsCheck, false);
assert.equal(reducedRows[0].realizedPnl, -40);
assert.equal(reducedRows[0].realizedLoss, 40);
assert.equal(reducedRows[0].realizedProfit, 0);
const reducedSummary = summarizePortfolio({ rows: reducedRows, equity: '3500', floating: '0', limit: '6' });
assert.equal(reducedSummary.realizedPnl, -40);
assert.equal(reducedSummary.realizedLoss, 40);
assert.equal(reducedSummary.realizedProfit, 0);

// Reduce by USDT amount (margin) & subsequent add with custom beforeNotional preserves margin instead of wiping it to null.
const sol = entry('SOL', 300, 3, '');
const reduceByUsdt = {
  id: 'reduce-usdt',
  psychology: {
    decisionCheck: {
      action: 'reduce',
      parentTradeId: 'SOL',
      actualSize: '100 USDT',
      realizedPnl: -16.6,
      executedAt: '2026-11-20T01:00:00Z',
    },
  },
};
const afterReduceUsdt = holdingRows([sol, reduceByUsdt])[0];
assert.equal(afterReduceUsdt.margin, 200);
assert.equal(afterReduceUsdt.notional, 600);

const addWithBefore = {
  id: 'add-before',
  psychology: {
    decisionCheck: {
      action: 'add',
      parentTradeId: 'SOL',
      marginInput: true,
      actualSize: '200 USDT',
      leverage: 3,
      beforeNotional: 500,
      executedAt: '2026-11-20T02:00:00Z',
    },
  },
};
const afterAddBefore = holdingRows([sol, reduceByUsdt, addWithBefore])[0];
assert.equal(afterAddBefore.notional, 1100);
assert.ok(Math.abs(afterAddBefore.margin - (500 / 3 + 200)) < 1e-9);

// Reduce by notional USDT (> margin, < notional) scales both notional and margin proportionally.
const reduceByNotional = {
  id: 'reduce-notional',
  psychology: {
    decisionCheck: {
      action: 'reduce',
      parentTradeId: 'SOL',
      actualSize: '450 USDT',
      executedAt: '2026-11-20T01:00:00Z',
    },
  },
};
const afterReduceNotional = holdingRows([sol, reduceByNotional])[0];
assert.equal(afterReduceNotional.notional, 450);
assert.equal(afterReduceNotional.margin, 150);

// Add preview with manually adjusted `before` still estimates margin instead of clearing it.
const customBeforeAdd = { parent: 'BTC', size: '200', before: 1500, leverage: 5, plan: btc.psychology.decisionCheck.plan, edits: {} };
const customPreview = summarizePortfolio(account, customBeforeAdd, previewAdd(customBeforeAdd));
assert.equal(customPreview.margin, (1500 / 5 + 200) + 300 + 350);

// Full reduce to 0 (600 - 600 + 600 = 600) works for notional USDT, margin USDT, and 100%.
const sol200 = entry('SOL600', 200, 3, '');
for (const sizeText of ['600 USDT', '200 USDT', '100%']) {
  const fullReduce = {
    id: 'full-reduce',
    psychology: { decisionCheck: { action: 'reduce', parentTradeId: 'SOL600', actualSize: sizeText, executedAt: '2026-11-20T01:00:00Z' } },
  };
  const reAdd = {
    id: 're-add',
    psychology: { decisionCheck: { action: 'add', parentTradeId: 'SOL600', marginInput: true, actualSize: '200 USDT', leverage: 3, executedAt: '2026-11-20T02:00:00Z' } },
  };
  const res = holdingRows([sol200, fullReduce, reAdd])[0];
  assert.equal(res.notional, 600);
  assert.equal(res.margin, 200);
}
assert.equal(previewAdd({ size: '200 USDT', leverage: 3, before: '0', plan: {}, edits: {} }).total, 600);

// totalStopNetPnl includes both remaining SL net (-12 + 9 = -3) and locked partial reduction PnL (-16.6) => -19.6.
const netRows = holdingRows([
  entry('A', 200, 3, '12 USDT'),
  entry('B', 200, 3, '+9 USDT'),
  {
    id: 'a-reduce',
    psychology: {
      decisionCheck: {
        action: 'reduce',
        parentTradeId: 'A',
        actualSize: '25%',
        realizedPnl: -16.6,
        executedAt: '2026-11-20T01:00:00Z',
        positionExit: { riskAtStop: '12 USDT' },
      },
    },
  },
]);
const netSummary = summarizePortfolio({ rows: netRows, equity: '5000', floating: '0', limit: '5' });
assert.equal(netSummary.stopNetPnl, -3);
assert.ok(Math.abs(netSummary.totalStopNetPnl - (-19.6)) < 1e-9);

// Same-side crypto concentration alert (3 crypto longs => concentrated; adding matching shorts => hedged).
const threeCryptoLongs = [
  { id: 'c1', asset: 'BTC', direction: '做多', notional: 2000, margin: 1000, stopPnl: -60, risk: 60 },
  { id: 'c2', asset: 'ETH', direction: '做多', notional: 1500, margin: 750, stopPnl: -50, risk: 50 },
  { id: 'c3', asset: 'SOL', direction: '做多', notional: 1500, margin: 750, stopPnl: -50, risk: 50 },
];
const conc = summarizePortfolio({ rows: threeCryptoLongs, equity: '10000', floating: '0', limit: '5' });
assert.equal(conc.longCount, 3);
assert.equal(conc.shortCount, 0);
assert.equal(conc.netNotional, 5000);
assert.equal(conc.netExposurePct, 100);
assert.equal(conc.sameSideCryptoMax, 3);
assert.equal(conc.sameSideConcentrated, true);
assert.equal(conc.isHedged, false);

const hedgedRows = [
  ...threeCryptoLongs,
  { id: 'c4', asset: 'DOGE', direction: '做空', notional: 2000, margin: 1000, stopPnl: -60, risk: 60 },
  { id: 'c5', asset: 'ADA', direction: '做空', notional: 2000, margin: 1000, stopPnl: -60, risk: 60 },
];
const hedged = summarizePortfolio({ rows: hedgedRows, equity: '10000', floating: '0', limit: '5' });
assert.equal(hedged.longNotional, 5000);
assert.equal(hedged.shortNotional, 4000);
assert.equal(hedged.netNotional, 1000);
assert.ok(Math.abs(hedged.netExposurePct - (1000 / 9000) * 100) < 1e-9);
assert.equal(hedged.sameSideConcentrated, false);
assert.equal(hedged.isHedged, true);

// Trailing locked-profit stop adjustment ALWAYS wins over legacy add-position positionExit, even if add is newer.
const btcWithAddAndLock = {
  id: 'btc-lock',
  asset: 'BTC',
  direction: '做多',
  status: 'open',
  createdAt: '2026-12-23T00:00:00Z',
  psychology: {
    decisionCheck: { action: 'entry', investment: 300, leverage: 5, plan: {} },
    exitAdjustments: {
      status: 'changed',
      items: [{
        at: null,
        targets: ['stop'],
        reason: 'planned',
        changes: { stop: { from: '', to: '', amount: '+24' } },
      }],
    },
  },
};
const btcAddLaterLegacy = {
  id: 'btc-lock-add',
  psychology: {
    decisionCheck: {
      action: 'add',
      parentTradeId: 'btc-lock',
      marginInput: true,
      actualSize: '100',
      leverage: 5,
      executedAt: '2026-12-26T12:02:52Z',
      positionExit: { riskAtStop: '24' },
    },
  },
};
const lockedRow = holdingRows([btcWithAddAndLock, btcAddLaterLegacy])[0];
assert.equal(lockedRow.margin, 400);
assert.equal(lockedRow.notional, 2000);
assert.equal(lockedRow.stopStatus, 'locked');
assert.equal(lockedRow.stopPnl, 24);
assert.equal(lockedRow.lockedProfit, 24);
assert.equal(lockedRow.risk, 0);
assert.equal(lockedRow.warning, '');
assert.equal(lockedRow.slNeedsCheck, true);
