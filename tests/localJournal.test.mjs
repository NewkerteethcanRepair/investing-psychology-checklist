import assert from 'node:assert/strict';
import {localJournal} from '../src/composables/localJournal.mjs';

const saved = new Map();
const storage = {
  getItem: k => saved.get(k) ?? null,
  setItem: (k, v) => saved.set(k, v)
};
globalThis.fetch = () => assert.fail('guest must not use network');
const one = localJournal(storage), two = localJournal(storage);
assert.deepEqual((await one.load()).trades, []);
await two.load();
const trade = {id: 'a', date: '2026-12-13', asset: 'BTC', actions: []};
await one.save({trades: [trade], templates: ['test'], orders: {orders: []}});
await assert.rejects(two.save({clear: true}), /刷新/);
assert.deepEqual((await two.load()).trades, [trade]);
await two.save({trades: [{...trade, asset: 'ETH'}, {...trade, id: 'b'}]});
await two.save({remove: ['b']});
assert.deepEqual((await one.load()).trades, [{...trade, asset: 'ETH'}]);
await one.save({clear: true});
const result = await localJournal(storage).load();
assert.deepEqual(result.trades, []);
assert.deepEqual(result.templates, ['test']);
assert.deepEqual(result.orders, {orders: []});
storage.setItem = () => { throw Error('quota'); };
await assert.rejects(one.save({trades: [trade]}), /本机保存失败/);
assert.deepEqual((await one.load()).trades, []);
console.log('Guest storage: reload, isolation, conflict, update, remove, clear and quota passed.');
