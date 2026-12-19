import assert from 'node:assert/strict';
import { buildReviewReport } from '../src/composables/reviewReport.mjs';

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

console.log('Plain-language review report passed.');
