import assert from 'node:assert/strict';
import {buildEntryDecision, normalizeAssetInput} from '../src/composables/entryDecision.mjs';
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
assert.match(decisionFormMarkup(), /data-mindset/);
assert.match(decisionFormMarkup(), /data-factor-preview/);
assert.match(decisionFormMarkup(), /data-copy-latest/);
assert.equal(normalizeAssetInput('btc'), 'BTC');
assert.equal(normalizeAssetInput('eth-usdt-swap'), 'ETH-USDT-SWAP');
assert.equal(normalizeAssetInput('贵州茅台'), '贵州茅台');
assert.equal(buildEntryDecision(null, { ...input, asset: 'sol' }, () => 'lower').trade.asset, 'SOL');
const snap = { symbol: 'BTC', assetClass: 'crypto', compositeScore: 78.5, values: { brk: 0.03 } };
const withSnap = buildEntryDecision(null, { ...input, factorSnapshot: snap }, () => 'snapped').trade;
assert.deepEqual(withSnap.psychology.decisionCheck.factorSnapshot, snap);
assert.deepEqual(buildEntryDecision(withSnap, edit).trade.psychology.decisionCheck.factorSnapshot, snap);
assert.equal(buildEntryDecision(withSnap, { ...edit, asset: 'ETH' }).trade.psychology.decisionCheck.factorSnapshot, undefined);
const add = {psychology:{decisionCheck:{action:'add', parentTradeId:'first', executedAt: edit.at, positionExit:{stop:'91'}}}};
assert.match(expectedPnlMarkup(trade, String, [add]), /待重新计算/);
console.log('Entry plans, edits, backfill timestamps and risk display passed.');

import {mindsetSummary, readMindset, recentTags} from '../src/composables/mindset.mjs';
import {analyzeTrades, psychologySamples} from '../src/composables/journalAnalysis.mjs';
const mindset = {
  motives:['怕错过','想回本','怕错过'], primary:'想回本', emotions:['焦虑','兴奋'],
  intentions:['抄底',' 自定义 '], urge:9, confidence:2, worry:0, fomo:11,
};
const multi = buildEntryDecision(null,{...input, entryMood:'', mindset},()=> 'multi').trade;
const saved = multi.psychology.decisionCheck.mindset;
assert.deepEqual(saved.motives,['怕错过','想回本']);
assert.equal(saved.fomo,undefined);
assert.equal(saved.worry,0);
assert.ok(mindsetSummary(saved).join().includes('想回本（主）'));
assert.equal(readMindset({...saved, motives:[]}).primary,'');
assert.equal(buildEntryDecision(multi,{...edit, mindset:{} }).trade.psychology.decisionCheck.mindset,undefined);
assert.deepEqual(recentTags([multi]).intentions,['抄底','自定义']);
multi.psychology.processReview = {outcome:'deviated',archivedAt:edit.at,actualPnl:-30};
const second = structuredClone(multi);
second.id = 'second';
second.psychology.decisionCheck.mindset.emotions.reverse();
second.psychology.processReview.actualPnl = 10;
const data = psychologySamples([multi,second]);
const stats = dimension => analyzeTrades(data,{dimension});
assert.equal(stats('basis').groups[0].label,'想回本');
assert.equal(stats('basis').groups.length,1);
assert.equal(stats('motives').groups.length,2);
assert.equal(stats('emotion').groups.length,2);
assert.equal(stats('intentions').groups.length,2);
assert.equal(stats('pairs').groups.length,15);
assert.ok(stats('pairs').groups.every(g => g.count === 2 && g.meanR === -0.5));
assert.equal(stats('pairs').currencies.USD.net,-20);
assert.match(stats('urge-confidence').groups[0].label,/冲动高.*信心低/);
assert.match(stats('worry').groups[0].label,/低/);
assert.equal(stats('fomo').groups[0].label,'未评分');
console.log('Multi-tag analysis, custom labels, score bands, unique totals and R passed.');
