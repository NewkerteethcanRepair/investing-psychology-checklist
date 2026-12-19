import assert from 'node:assert/strict';
import { buildEntryWarnings } from '../src/composables/entryWarnings.mjs';

const makeTrade = (id, asset, pnl, archivedAt, mindset = {}, riskAtStop = '50 USDT') => ({
  id,
  asset,
  direction: '做多',
  status: 'closed',
  date: archivedAt.slice(0, 10),
  createdAt: archivedAt,
  updatedAt: archivedAt,
  actions: [],
  psychology: {
    stage: 'after',
    decisionCheck: {
      action: 'entry',
      executedAt: archivedAt,
      mindset,
      plan: { stop: '50000', riskAtStop },
    },
    processReview: {
      outcome: 'deviated',
      actualPnl: pnl,
      archivedAt,
    },
  },
});

const history = [
  makeTrade('t1', 'BTC', 80, '2026-12-10T10:00:00Z', { motives: ['符合预设策略'], emotions: ['平静'], urge: 3, confidence: 8 }),
  makeTrade('t2', 'ETH', -60, '2026-12-11T10:00:00Z', { motives: ['想回本'], emotions: ['不甘心'], urge: 8, confidence: 3 }),
  makeTrade('t3', 'SOL', -90, '2026-12-12T10:00:00Z', { motives: ['想回本', '怕错过'], emotions: ['焦虑'], urge: 9, confidence: 2 }),
  makeTrade('t4', 'BTC', -40, '2026-12-13T10:00:00Z', { motives: ['怕错过'], emotions: ['不甘心'], urge: 7, confidence: 4 }),
];

// 1. Consecutive losing streak (3 losses -> error).
const streakOnly = buildEntryWarnings(history, { mindset: {}, action: 'entry' });
assert.equal(streakOnly.length, 1);
assert.equal(streakOnly[0].id, 'streak');
assert.equal(streakOnly[0].type, 'error');
assert.match(streakOnly[0].title, /连续亏损 3 笔/);
assert.match(streakOnly[0].items[0], /-190 USD/);

// 2. Streak applies to add, not reduce.
assert.equal(buildEntryWarnings(history, { action: 'add' }).some(w => w.id === 'streak'), true);
assert.equal(buildEntryWarnings(history, { action: 'reduce' }).length, 0);

// 3. Selecting losing tags + high urge/low confidence triggers tag & score warnings with stats.
const combined = buildEntryWarnings(history, {
  mindset: { motives: ['想回本', '符合预设策略'], emotions: ['不甘心'], urge: 8, confidence: 3 },
  action: 'entry',
});
assert.deepEqual(combined.map(w => w.id), ['streak', 'tags', 'urge-confidence']);
assert.match(combined[1].items[0], /「想回本」/);
assert.match(combined[1].items[0], /0 胜 2 负/);
assert.match(combined[1].items[0], /-150 USD/);
assert.match(combined[1].items[0], /-1\.5R/);
assert.ok(!combined[1].items.some(line => line.includes('符合预设策略')));
assert.equal(combined[2].type, 'error');
assert.match(combined[2].items[0], /历史 3 笔中 0 胜 3 负/);

// 4. Editing one of the losing trades excludes itself so a single remaining loss does not false-alarm.
const excludingOne = buildEntryWarnings(history, {
  mindset: { motives: ['想回本'] },
  action: 'entry',
  excludeId: 't2',
});
assert.equal(excludingOne.some(w => w.id === 'tags'), false);
assert.equal(excludingOne.find(w => w.id === 'streak').type, 'warning');
assert.match(excludingOne.find(w => w.id === 'streak').title, /连续亏损 2 笔/);

// 5. Latest winning trade breaks losing streak; high urge + low confidence with no history still shows gentle warning.
const afterWin = [
  ...history,
  makeTrade('t5', 'BTC', 120, '2026-12-14T10:00:00Z', { motives: ['符合预设策略'], emotions: ['平静'], urge: 2, confidence: 8 }),
];
assert.equal(buildEntryWarnings(afterWin, { mindset: { motives: ['符合预设策略'] }, action: 'entry' }).length, 0);
const gentle = buildEntryWarnings([], { mindset: { urge: 8, confidence: 2 }, action: 'entry' });
assert.equal(gentle.length, 1);
assert.equal(gentle[0].id, 'urge-confidence');
assert.equal(gentle[0].type, 'warning');

console.log('Entry historical loss warnings passed.');
