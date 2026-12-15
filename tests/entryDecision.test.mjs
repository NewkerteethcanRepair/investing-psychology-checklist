import assert from 'node:assert/strict';
import {buildEntryDecision} from '../src/composables/entryDecision.mjs';
import {localMinute} from '../src/composables/decisionFields.mjs';
import {decisionFormMarkup} from '../src/composables/decisionFormMarkup.mjs';
import {expectedPnlMarkup} from '../src/composables/decisionPnl.mjs';

const input = {
  asset: 'BTC', direction: '做多', action: 'entry', thought: '等待', judgment: '突破',
  entryMood: 'bottom', date: '2026-12-15', at: '2026-12-15T01:01:47.567Z',
  plan: {stop: '95', riskAtStop: '20 USDT'}, confirmingPlan: true,
};
const {trade} = buildEntryDecision(null, input, () => 'first');
assert.equal(trade.status, 'planned');
assert.equal(trade.psychology.decisionCheck.entryMood, 'bottom');
const edit = {...input, at: '2026-12-16T01:00:00Z', date: '2026-12-16', confirmingPlan: false};
const unchanged = buildEntryDecision(trade, edit).trade;
assert.equal(unchanged.psychology.decisionCheck.plan.checkedAt, input.at);
assert.equal(unchanged.date, input.date);
const changed = buildEntryDecision(trade, {...edit, plan: {stop: '90', riskAtStop: '40 USDT'}}).trade;
const check = changed.psychology.decisionCheck;
assert.equal(check.plan.checkedAt, '');
assert.equal(check.originalPlan.stop, '95');
assert.equal(check.initialRiskAtStop, 20);
assert.equal(trade.psychology.decisionCheck.plan.stop, '95');
const reviewed = {...trade, psychology: {...trade.psychology, processReview: {outcome:'followed'}}};
assert.match(buildEntryDecision(reviewed, {...edit, asset:'ETH'}).error, /已有复盘/);

const late = {...input, after: true, executedAt: input.at};
const opened = buildEntryDecision(null, late, () => 'late').trade;
assert.equal(opened.status, 'open');
const closed = buildEntryDecision(opened, {...late, closed: true, occurred: localMinute(new Date(input.at)),
  executedAt: '2026-12-15T01:01:00.000Z'}).trade;
assert.equal(closed.status, 'closed');
assert.equal(closed.psychology.decisionCheck.executedAt, input.at);
assert.match(decisionFormMarkup(), /name="entryMood" value="bottom"/);
const add = {psychology:{decisionCheck:{action:'add', parentTradeId:'first', executedAt: edit.at, positionExit:{stop:'91'}}}};
assert.match(expectedPnlMarkup(trade, String, [add]), /待重新计算/);
console.log('Entry plans, edits, backfill timestamps and risk display passed.');
