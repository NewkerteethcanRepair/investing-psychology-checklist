import assert from 'node:assert/strict';
import { buildReviewReport } from '../src/composables/reviewReport.mjs';
import { buildFactorAttribution } from '../src/composables/factorAttribution.mjs';
import { analyzeTrades, psychologySamples } from '../src/composables/journalAnalysis.mjs';
import { buildEntryWarnings } from '../src/composables/entryWarnings.mjs';
import { tradeRiskBudget } from '../src/composables/reconciliationReturns.mjs';

const makeArchived = (id, date, outcome, actualPnl, { biasTags = [], motives = [], emotions = [], riskAtStop = '50 USDT' } = {}) => ({
  id,
  asset: 'BTC',
  direction: '做多',
  date,
  status: 'closed',
  psychology: {
    stage: 'after',
    decisionCheck: {
      action: 'entry',
      executedAt: date + 'T10:00:00Z',
      mindset: { motives, emotions },
      plan: { stop: '58000', riskAtStop },
    },
    processReview: {
      outcome,
      actualPnl,
      biasTags,
      archivedAt: date + 'T14:00:00Z',
    },
  },
});

const decisions = [
  makeArchived('a', '2026-12-01', 'followed', 180, { motives: ['符合预设策略'], emotions: ['平静'] }),
  makeArchived('b', '2026-12-02', 'followed', 130, { motives: ['符合预设策略'] }),
  makeArchived('c', '2026-12-03', 'deviated', -160, { biasTags: ['lossAversion'], motives: ['想回本'] }),
  makeArchived('d', '2026-12-04', 'deviated', -100, { biasTags: ['lossAversion', 'revenge'], emotions: ['不甘心'] }),
  makeArchived('e', '2026-12-05', 'deviated', -75, { biasTags: ['fomo'], motives: ['怕错过'] }),
  makeArchived('old', '2026-10-01', 'deviated', -500, { biasTags: ['overconfidence'] }),
];

const report = buildReviewReport(decisions, { from: '2026-12-01', to: '2026-12-31' });
assert.equal(report.settledCount, 5);
assert.equal(report.planned.count, 2);
assert.equal(report.planned.net, 310);
assert.equal(report.deviated.count, 3);
assert.equal(report.deviated.net, -335);
assert.match(report.headline, /\+310 USD/);
assert.match(report.headline, /-335 USD/);
assert.equal(report.topHabits.length, 3);
assert.equal(report.topHabits[0].label, '损失厌恶');
assert.equal(report.topHabits[0].net, -260);
assert.equal(report.topHabits[0].barPct, 100);
assert.ok(report.topHabits[0].hint.includes('止损'));
assert.equal(report.topHabits[1].label, '想回本');
assert.equal(report.topHabits[1].net, -160);
assert.ok(!report.topHabits.some(item => item.label === '符合预设策略'));

// Cross-report canonical 1R consistency: correctedRiskAtStop (changed or explicitly cleared)
// and skipped status must produce identical R multiples across all 4 analytics reports.
const correctedSet = [
  {
    id: 'r1',
    asset: 'BTC',
    direction: '做多',
    date: '2026-12-10',
    status: 'closed',
    psychology: {
      stage: 'before',
      decisionCheck: {
        action: 'entry',
        executedAt: '2026-12-10T10:00:00Z',
        mindset: { motives: ['怕错过'], emotions: [] },
        plan: { riskAtStop: '50 USD' },
        factorSnapshot: { compositeScore: 20, weatherState: 'defensive', timing: { verdict: 'avoid' } },
      },
      processReview: {
        outcome: 'deviated',
        actualPnl: -200,
        correctedRiskAtStop: 100, // corrected 1R = 100 => -2R (not -4R from initial 50)
        biasTags: ['fomo'],
        archivedAt: '2026-12-10T14:00:00Z',
      },
    },
  },
  {
    id: 'r2',
    asset: 'ETH',
    direction: '做多',
    date: '2026-12-11',
    status: 'closed',
    psychology: {
      stage: 'before',
      decisionCheck: {
        action: 'entry',
        executedAt: '2026-12-11T10:00:00Z',
        mindset: { motives: ['怕错过'], emotions: [] },
        plan: { riskAtStop: '50 USD' },
        factorSnapshot: { compositeScore: 25, weatherState: 'defensive', timing: { verdict: 'avoid' } },
      },
      processReview: {
        outcome: 'deviated',
        actualPnl: -100,
        correctedRiskAtStop: null, // explicitly cleared => excluded from R average
        biasTags: ['fomo'],
        archivedAt: '2026-12-11T14:00:00Z',
      },
    },
  },
  {
    id: 'r-skipped',
    asset: 'SOL',
    direction: '做多',
    date: '2026-12-12',
    status: 'skipped',
    psychology: {
      stage: 'before',
      decisionCheck: { action: 'entry', plan: { riskAtStop: '50 USD' } },
      processReview: { outcome: 'deviated', actualPnl: -999, archivedAt: '2026-12-12T14:00:00Z' },
    },
  },
];

assert.equal(tradeRiskBudget(correctedSet[0]), 100);
assert.equal(tradeRiskBudget(correctedSet[1]), null);

const rev = buildReviewReport(correctedSet);
const attr = buildFactorAttribution(correctedSet);
const psy = analyzeTrades(psychologySamples(correctedSet));
const warn = buildEntryWarnings(correctedSet, { mindset: { motives: ['怕错过'] }, action: 'entry' });

assert.equal(rev.settledCount, 2);
assert.equal(attr.settledCount, 2);
assert.equal(psy.settled, 2);
assert.equal(rev.topHabits.find(h => h.label === '错失恐惧').meanR, -2);
assert.equal(attr.byTiming.find(t => t.key === 'avoid').meanR, -2);
assert.equal(psy.meanR, -2);
assert.match(warn.find(w => w.id === 'tags').items[0], /平均 -2R/);

console.log('Plain-language review report & cross-report 1R consistency passed.');
