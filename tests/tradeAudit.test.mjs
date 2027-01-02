import assert from 'node:assert/strict';
import {auditPositions,applyMatch,positionMatches,sumPositionNets} from '../src/composables/positionMatches.mjs';
import {planDeviation} from '../src/composables/reconciliationReturns.mjs';

const at = '2026-12-01T10:00:00Z';
const record = (id,overrides={}) => ({
  id,asset:'BTC-USDT-SWAP',date:'2026-12-01',direction:'做多',
  psychology:{positionHistory:{closed:true,openedAt:at,currency:'USDT',net:-68.52,...overrides}},
});
function decision(id,review={},check={}) {
  return {id,asset:'BTC',date:'2026-12-01',direction:'做多',status:'closed',
    psychology:{decisionCheck:{action:'entry',executedAt:at,plan:{riskAtStop:'50',profitAtTake:'100'},...check},
      processReview:{archivedAt:at,outcome:'deviated',execution:'emotion',actualPnl:-68.52,...review}}};
}
const first=record('first');
const trades=[first,record('second',{openedAt:'2026-12-01T12:00:00Z'}),
  record('later',{openedAt:'2026-12-05T10:00:00Z'}),record('no-net',{net:null}),record('open',{closed:false}),
  record('other',{currency:'BTC'}),{id:'orders',psychology:{orderExecution:{}}}];
const a=decision('a');
const b=decision('b',{}, {executedAt:'2026-12-01T12:10:00Z'});
const pending=auditPositions(trades,[a,b]);
assert.deepEqual(pending.counts,{missing:1,pending:2,conflict:0,linked:0,unsupported:2});
assert.equal(pending.rows[1].candidates[0].id,'b');
const unconfirmed=decision('plan');
delete unconfirmed.psychology.processReview;
unconfirmed.status='planned';
unconfirmed.direction='';
assert.equal(auditPositions([first],[unconfirmed]).counts.pending,1);
const unreviewedOpen = decision('unreviewed-open', {});
delete unreviewedOpen.psychology.processReview;
unreviewedOpen.status = 'open';
assert.equal(positionMatches(unreviewedOpen, [first, unreviewedOpen]).length, 1);
assert.equal(positionMatches(unreviewedOpen, [first, unreviewedOpen])[0].id, first.id);
assert.equal(positionMatches(decision('skip-match', { outcome: 'noTrade' }), [first]).length, 0);
assert.equal(auditPositions([first],[decision('skip',{outcome:'noTrade'}),decision('child',{}, {parentTradeId:'p',action:'add'}),{...b,direction:'做空'}]).counts.missing,1);
assert.equal(applyMatch(a,trades,a.psychology.processReview,first.id),'');
assert.equal(auditPositions(trades,[a]).counts.linked,1);
assert.equal(auditPositions(trades,[a]).counts.missing,2);
assert.equal(auditPositions(trades,[a,decision('duplicate',{positionId:'first'})]).counts.conflict,1);
assert.equal(auditPositions([record('first',{net:0})],[a]).counts.conflict,1);
assert.ok(applyMatch(b,[a,...trades],b.psychology.processReview,first.id));
const leg1 = record('leg1', { openedAt: '2026-12-23T14:56:26Z', net: -11.88104008 });
const leg2 = record('leg2', { openedAt: '2026-12-23T15:24:01Z', net: 61.72383747603946 });
const mergedDecision = decision('merged', { actualPnl: sumPositionNets([leg1.psychology.positionHistory, leg2.psychology.positionHistory]) }, { executedAt: '2026-12-23T14:56:26Z' });
assert.equal(applyMatch(mergedDecision, [leg1, leg2, mergedDecision], mergedDecision.psychology.processReview, ['leg1', 'leg2']), '');
assert.deepEqual(mergedDecision.psychology.processReview.positionIds, ['leg1', 'leg2']);
const mergedAudit = auditPositions([leg1, leg2], [mergedDecision]);
assert.equal(mergedAudit.counts.linked, 2);
assert.equal(mergedAudit.counts.pending, 0);
const another = decision('another', {}, { executedAt: '2026-12-23T15:00:00Z' });
delete another.psychology.processReview;
assert.equal(positionMatches(another, [leg1, leg2, mergedDecision, another]).length, 0);
function adjust(t,from,to) {
  t.psychology.exitAdjustments={items:[{changes:{stop:{from,to}}}]};
  return t;
}
adjust(a,'58000','57500');
const short=adjust({...decision('short',{actualPnl:-60,correctedRiskAtStop:40}),direction:'做空'},'58000','59000');
const winner=adjust(decision('win',{actualPnl:78,outcome:'followed',execution:'rule'}),'58000','59000');
const result=planDeviation([a,short,winner,decision('flat',{actualPnl:0}),decision('extra',{actualPnl:200}),
  decision('missing',{actualPnl:undefined}),decision('noTarget',{}, {plan:{}}),
  decision('pending',{archivedAt:undefined}),decision('child',{}, {action:'reduce',parentTradeId:'a'}),
  decision('cancelled',{outcome:'noTrade'})]);
assert.equal(result.rows.length,6);
assert.equal(result.over,2);
assert.equal(result.losses,2);
assert.equal(result.wins,2);
assert.equal(result.widerExcess.toFixed(2),'38.52');
assert.equal(result.widened,2);
assert.equal(result.excess.toFixed(2),'38.52');
assert.equal(result.shortfall,22);
assert.equal(result.missing,2);
assert.equal(result.groups.find(g=>g.key==='emotion').over,2);
assert.equal(result.rows.find(r=>r.trade.id==='noTarget').gap,null);
assert.equal(result.rows.find(r=>r.trade.id==='extra').gap,-100);
assert.equal(result.rows.find(r=>r.trade.id==='a').gap.toFixed(2),'18.52');
console.log('Position coverage, ambiguous links, corrections, stop direction and deviation totals passed.');
