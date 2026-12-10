import assert from 'node:assert/strict';
import { canAttachPositionReview, changesPosition, groupPositionReviews, listParentTrades, positionRecordDetails } from '../src/composables/positionReviews.mjs';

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
