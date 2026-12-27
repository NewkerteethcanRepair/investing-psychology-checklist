import assert from 'node:assert/strict';
import { currentExitPlan, canAttachPositionReview, changesPosition, groupPositionReviews, listParentTrades, positionRecordDetails, hasUnreviewedPositionChange } from '../src/composables/positionReviews.mjs';

const trade = (id, action = 'entry', parentTradeId = undefined, status = 'open') => ({
  id, status, asset: 'BTC',
  psychology: { decisionCheck: { action, parentTradeId } },
});
const first = trade('first');
const second = trade('second');
const add = trade('add', 'add', first.id);
const half = trade('half', 'reduce', first.id);
const otherReduction = trade('other', 'reduce', second.id);
const orphan = trade('orphan', 'reduce', 'removed');
const records = [first, second, add, half, otherReduction, orphan];
const { parents, reviewsByParent } = groupPositionReviews(records);
assert.deepEqual(reviewsByParent.get(first.id), [add, half]);
assert.deepEqual(reviewsByParent.get(second.id), [otherReduction]);
assert.equal(parents.has('removed'), false);
assert.equal(reviewsByParent.has('removed'), false);
assert.deepEqual(listParentTrades(records, first.id), [second]);
assert.equal(canAttachPositionReview(trade('skipped', 'entry', undefined, 'skipped')), false);
assert.equal(canAttachPositionReview(trade('unlinked', 'reduce')), false);
assert.equal(canAttachPositionReview({ id: 'okx', psychology: { positionHistory: {} } }), true);
assert.equal(changesPosition('reduce'), true);
assert.equal(changesPosition('takeProfit'), false);
assert.deepEqual(positionRecordDetails({
  psychology: {decisionCheck: {action: 'add', executedAt: '2026-12-10T01:00:00Z', actualSize: '25%'}},
}), {state: 'executed', size: '25%'});
assert.deepEqual(positionRecordDetails({
  psychology: {decisionCheck: {action: 'reduce'}, processReview: {outcome: 'executed', actualChangeSize: '10%'}},
}), {state: 'executed', size: '10%'});
console.log('Position reviews: same-symbol parent selection, partial reductions and missing parents passed.');

const initial = {stop: '90', riskAtStop: '10', takeProfit: '120', profitAtTake: '20'};
first.psychology.decisionCheck.plan = {...initial};
Object.assign(add.psychology.decisionCheck, {
  executedAt: '2026-12-10T01:00:00Z', positionExit: {riskAtStop: '15', profitAtTake: '30'},
});
half.psychology.decisionCheck.positionExit = {stop: '95', riskAtStop: '5'};
// Add/reduce records no longer overwrite or clear SL/TP; initial plan stays intact until exitAdjustments updates it.
assert.deepEqual(currentExitPlan(first, records), initial);
assert.equal(hasUnreviewedPositionChange(first, [add]), true);
half.psychology.decisionCheck.executedAt = '2026-12-10T03:00:00Z';
first.psychology.exitAdjustments = {
  status: 'changed',
  updatedAt: '2026-12-10T02:00:00Z',
  items: [
    {at: '2026-12-10T02:00:00Z', targets: ['stop', 'takeProfit'], changes: {
      stop: {to: '91', amount: '12'}, takeProfit: {to: '125', amount: '35'},
    }},
  ],
};
// Even with a newer executed reduce/add record, exitAdjustments remains the single source of truth.
assert.deepEqual(currentExitPlan(first, [half, add]), {stop: '91', riskAtStop: '12', takeProfit: '125', profitAtTake: '35'});
assert.equal(hasUnreviewedPositionChange(first, [half, add]), true);
first.psychology.exitAdjustments.updatedAt = '2026-12-10T04:00:00Z';
assert.equal(hasUnreviewedPositionChange(first, [half, add]), false);
assert.equal(currentExitPlan(first, [add]).riskAtStop, '12');
assert.deepEqual(first.psychology.decisionCheck.plan, initial);
assert.deepEqual(currentExitPlan(second, records), {});

import { currentExposure, previewAdd } from '../src/composables/portfolio.mjs';
const opening = trade('opening');
Object.assign(opening.psychology.decisionCheck, {investment:200, leverage:5});
const base = {size:'100 USDT', leverage:3, before:currentExposure(opening, []).notional, plan:initial, edits:{}};
const projected = previewAdd(base);
assert.equal(projected.total, 1300);
assert.deepEqual(projected.patch, {riskAtStop:'13 USD', profitAtTake:'26 USD'});
assert.equal(previewAdd({...base, size:'25%'}).added, 250);
assert.equal(previewAdd({...base, size:'0.1 BTC'}).ratio, null);
assert.equal(previewAdd({...base, before:''}).total, null);
assert.deepEqual(previewAdd({...base, leverage:5, edits:{stop:'95', riskAtStop:'7', takeProfit:'133'}}).patch,
  {stop:'95',riskAtStop:'7',takeProfit:'133'});
const extra = trade('extra', 'add', opening.id);
Object.assign(extra.psychology.decisionCheck, {marginInput:true, leverage:3, actualSize:'100'});
assert.equal(currentExposure(opening, [extra]).notional, 1000);
extra.psychology.decisionCheck.executedAt = '2026-12-11T17:15:00Z';
assert.equal(currentExposure(opening, [extra]).notional, 1300);
assert.equal(opening.psychology.decisionCheck.leverage, 5);

const resized = trade('resize','add',first.id);
Object.assign(resized.psychology.decisionCheck, {executedAt:'2026-12-10T04:00:00Z'});
assert.deepEqual(currentExitPlan(first,[resized],[]), initial);
assert.equal(currentExitPlan(first,[],[{target:'stop', changes:{stop:{to:'70'}}}]).riskAtStop,null);
assert.equal(currentExitPlan(first,[],[{target:'stop', changes:{stop:{to:'70'}}}]).profitAtTake,'20');
assert.deepEqual(first.psychology.decisionCheck.plan,initial);
