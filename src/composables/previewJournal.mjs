import {localJournal} from './localJournal.mjs';

// Each preview lives in this tab's memory, including drafts. Reload to reset.
export function previewStorage() {
  return Object.create({
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = value; },
    removeItem(key) { delete this[key]; },
  });
}

export async function previewJournal(now = Date.now()) {
  const journal = localJournal(previewStorage());
  await journal.load();
  const iso = hours => new Date(now - hours * 3600000).toISOString();
  const entry = {
    id: 'example-open', asset: 'BTC-USDT', direction: '做多', status: 'open',
    date: iso(2).slice(0, 10), createdAt: iso(2), updatedAt: iso(1),
    actions: [{id: 'example-mark', type: 'mark', at: iso(1), unrealizedPnl: 12}],
    psychology: {
      stage: 'before', recordedAt: iso(2),
      decisionCheck: {
        action: 'entry', investment: 200, leverage: 5,
        thought: '示例持仓，可点击加仓测试杠杆和止盈止损。',
        plan: {stop: '58000', takeProfit: '64000', riskAtStop: '33.33 USDT', profitAtTake: '66.67 USDT'},
      },
    },
  };
  const trades = [34, -52, 11, 68, -28, 16, 32, -46, 18, 39, -12, 24].map((net, i) => {
    const hours = (12 - i) * 24;
    const openedAt = iso(hours + 3), updated = iso(hours);
    return {
      id: 'example-' + i, asset: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT'][i % 3],
      direction: i % 2 ? '做空' : '做多', status: 'closed', actions: [],
      createdAt: openedAt, updatedAt: updated, date: openedAt.slice(0, 10),
      psychology: {
        stage: 'after', recordType: 'execution',
        positionHistory: {openedAt, updated, currency: 'USDT', gross: net + 1, fee: -1, funding: 0, liquidation: 0, net, closed: true},
        result: {netPnl: net, currency: 'USDT', discipline: 'unknown'},
      },
    };
  });
  await journal.save({trades: [entry, ...trades]});
  return journal;
}
