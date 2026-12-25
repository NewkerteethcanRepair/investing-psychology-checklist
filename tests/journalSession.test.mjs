import assert from 'node:assert/strict';
import { createJournalSession } from '../src/composables/journalSession.mjs';

function makeMemoryPersistence(initial = {}) {
  const store = {
    user: initial.user || { id: 'u1', email: 'trader@example.com' },
    trades: [...(initial.trades || [])],
    templates: [...(initial.templates || [])],
    orders: initial.orders || null,
  };
  const saves = [];
  return {
    store,
    saves,
    async load() {
      return {
        user: store.user,
        trades: JSON.parse(JSON.stringify(store.trades)),
        templates: JSON.parse(JSON.stringify(store.templates)),
        orders: store.orders ? JSON.parse(JSON.stringify(store.orders)) : null,
      };
    },
    async save(patch) {
      saves.push(patch);
      if (patch.clear) {
        store.trades = [];
        store.templates = [];
        store.orders = patch.orders || null;
        return;
      }
      if (patch.templates) store.templates = JSON.parse(JSON.stringify(patch.templates));
      if (patch.orders) store.orders = JSON.parse(JSON.stringify(patch.orders));
      if (Array.isArray(patch.remove)) {
        const drop = new Set(patch.remove);
        store.trades = store.trades.filter(t => !drop.has(t.id));
      }
      if (Array.isArray(patch.trades)) {
        for (const t of patch.trades) {
          const idx = store.trades.findIndex(x => x.id === t.id);
          if (idx >= 0) store.trades[idx] = JSON.parse(JSON.stringify(t));
          else store.trades.unshift(JSON.parse(JSON.stringify(t)));
        }
      }
    },
  };
}

function makeMemoryDrafts() {
  const map = new Map();
  return {
    map,
    read: k => map.get(k) || null,
    write: (k, v) => { if (v == null) map.delete(k); else map.set(k, v); return true; },
    clear: id => {
      if (!id) { map.clear(); return; }
      for (const k of [...map.keys()]) {
        if (k.endsWith(':' + id)) map.delete(k);
      }
    },
  };
}

const persistence = makeMemoryPersistence();
const drafts = makeMemoryDrafts();
let tick = 0;
const session = createJournalSession({
  persistence,
  drafts,
  clock: () => `2026-12-22T10:00:0${++tick}.000Z`,
  today: () => '2026-12-22',
  createId: () => `id_${tick + 1}`,
});

// 1. Write before load must reject cleanly
await assert.rejects(() => session.saveTrade({ id: 'x', asset: 'BTC' }), /尚未就绪/);

// 2. Load hydrates session
const loaded = await session.load();
assert.equal(loaded.firstReady, true);
assert.equal(session.state.journalReady, true);

// 3. Save entry decision + batch + template
const entry = {
  id: 'trade-1',
  date: '2026-12-22',
  asset: 'BTC',
  direction: '做多',
  status: 'open',
  actions: [],
  psychology: {
    stage: 'after',
    recordedAt: '2026-12-22T09:00:00.000Z',
    decisionCheck: {
      action: 'entry',
      executedAt: '2026-12-22T09:00:00.000Z',
      investment: 500,
      leverage: 2,
      plan: { stop: '90000', riskAtStop: '50 USDT' },
    },
  },
};
await session.saveTrade(entry);
assert.equal(session.state.trades.length, 1);

// 4. Child position adjustment referential integrity
await assert.rejects(() => session.saveTrade({
  id: 'add-orphan',
  asset: 'BTC',
  psychology: { decisionCheck: { action: 'add', parentTradeId: 'missing-id' } },
}), /不可关联/);

await session.saveTrade({
  id: 'add-1',
  date: '2026-12-22',
  asset: 'BTC',
  direction: '做多',
  status: 'planned',
  actions: [],
  psychology: { decisionCheck: { action: 'add', parentTradeId: 'trade-1', actualSize: '100 USDT' } },
});
assert.equal(session.state.trades.length, 2);

// 5. Unified close + review + archive clears draft, locks record, prevents direct delete
drafts.write('review:trade-1', { execution: 'unchanged' });
const wrongAccount = await session.archiveDecision('trade-1', { unified: true, archive: true, execution: 'unchanged' }, { expectedUserId: 'other-user' });
assert.equal(wrongAccount.ok, false);
assert.match(wrongAccount.error, /账户已切换/);

const badNoTrade = await session.archiveDecision('trade-1', { unified: true, archive: true, execution: 'skipped' });
assert.equal(badNoTrade.ok, false);
assert.match(badNoTrade.error, /不能标记为没有执行/);

const archived = await session.archiveDecision('trade-1', {
  unified: true,
  archive: true,
  execution: 'unchanged',
  actualPnl: 120,
  biasTags: ['fomo'],
  method: 'takeProfit',
  motive: 'planned',
});
assert.equal(archived.ok, true);
assert.equal(archived.trade.status, 'closed');
assert.ok(archived.trade.psychology.processReview.archivedAt);
assert.equal(archived.trade.psychology.processReview.actualPnl, 120);
assert.equal(drafts.read('review:trade-1'), null);

// Locked archived trade rejects delete unless in archivedEditingId mode
const blockedDelete = await session.deleteTrade('trade-1');
assert.equal(blockedDelete.ok, false);

// 5b. Unarchive restores status, removes archivedAt, preserves review fields, and unlocks record
const wrongUnarchive = await session.unarchiveDecision('trade-1', { expectedUserId: 'other-user' });
assert.equal(wrongUnarchive.ok, false);
assert.match(wrongUnarchive.error, /账户已切换/);

const unarchived = await session.unarchiveDecision('trade-1');
assert.equal(unarchived.ok, true);
assert.equal(unarchived.trade.status, 'open');
assert.equal(unarchived.trade.psychology.processReview.archivedAt, undefined);
assert.equal(unarchived.trade.psychology.processReview.previousStatus, undefined);
assert.equal(unarchived.trade.psychology.processReview.actualPnl, 120);
assert.deepEqual(unarchived.trade.psychology.processReview.biasTags, ['fomo']);
assert.equal(unarchived.trade.psychology.exitReview.method, 'takeProfit');

const repeatUnarchive = await session.unarchiveDecision('trade-1');
assert.equal(repeatUnarchive.ok, false);
assert.match(repeatUnarchive.error, /尚未归档/);

// Legacy archived record without previousStatus restores open (executed) or planned (unexecuted)
await session.saveTrade({
  id: 'legacy-archived',
  date: '2026-12-20',
  asset: 'SOL',
  direction: '做多',
  status: 'closed',
  actions: [],
  psychology: {
    stage: 'after',
    recordedAt: '2026-12-20T09:00:00.000Z',
    decisionCheck: { action: 'entry', executedAt: '2026-12-20T09:00:00.000Z' },
    processReview: { outcome: 'followed', archivedAt: '2026-12-20T12:00:00.000Z', actualPnl: 45 },
  },
});
const legacyUnarchived = await session.unarchiveDecision('legacy-archived');
assert.equal(legacyUnarchived.ok, true);
assert.equal(legacyUnarchived.trade.status, 'open');
assert.equal(legacyUnarchived.trade.psychology.processReview.archivedAt, undefined);

// Legacy archived backfill (stage=after without executedAt) keeps status=closed
await session.saveTrade({
  id: 'legacy-backfill',
  date: '2026-12-19',
  asset: 'ETH',
  direction: '做空',
  status: 'closed',
  actions: [],
  psychology: {
    stage: 'after',
    recordedAt: '2026-12-19T09:00:00.000Z',
    decisionCheck: { action: 'entry' },
    processReview: { outcome: 'deviated', archivedAt: '2026-12-19T12:00:00.000Z', actualPnl: -30 },
  },
});
const backfillUnarchived = await session.unarchiveDecision('legacy-backfill');
assert.equal(backfillUnarchived.ok, true);
assert.equal(backfillUnarchived.trade.status, 'closed');
assert.equal(backfillUnarchived.trade.psychology.processReview.archivedAt, undefined);

// 6. Backfill review normalizes lowercase asset & validates future dates
const futureBackfill = await session.saveDecisionReview({
  date: '2026-12-30', asset: 'eth', action: 'entry', outcome: 'followed', direction: '做多',
}, null, { isBackfill: true });
assert.equal(futureBackfill.ok, false);
assert.match(futureBackfill.error, /今天或更早/);

const okBackfill = await session.saveDecisionReview({
  date: '2026-12-21', asset: 'eth', action: 'entry', outcome: 'followed', direction: '做多', leverage: 2, lesson: '按计划执行',
}, null, { isBackfill: true });
assert.equal(okBackfill.ok, true);
assert.equal(okBackfill.trade.asset, 'ETH');

// 7. Exit adjustments & delete unlocked record
const adj = await session.saveExitAdjustments(okBackfill.trade.id, [{ at: '2026-12-21T12:00:00Z', stop: '3200' }]);
assert.equal(adj.ok, true);
const deleted = await session.deleteTrade(okBackfill.trade.id);
assert.equal(deleted.ok, true);

// 8. Clear resets persistence and state
await session.clearAll();
assert.equal(session.state.trades.length, 0);

console.log('Journal session (deep command core, write serialization, archive locks & backfill) tests passed.');
