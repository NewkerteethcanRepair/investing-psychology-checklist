import assert from 'node:assert/strict';
import {journalDrafts, executionChoices} from '../src/composables/journalDrafts.mjs';

class Storage {
  getItem(key) { return this[key] ?? null; }
  setItem(key, value) { this[key] = value; }
  removeItem(key) { delete this[key]; }
}
globalThis.localStorage = new Storage();
let account = null;
const drafts = journalDrafts(() => account);
assert.equal(drafts.write('entry', {}), false);
account = 'first';
const data = {recordId: '123', values: {asset: 'BTC', stop: '100'}, open: true};
drafts.write('entry', data);
drafts.write('reduce:123', {values: {changeSize: '25%'}});
drafts.write('review:456', {evidence: 'signal', biasTags: ['fomo']});
account = 'second';
assert.equal(drafts.read('entry'), null);
drafts.write('entry', {values: {asset: 'ETH'}});
account = 'first';
assert.deepEqual(drafts.read('entry'), data);
drafts.clear('123');
assert.equal(drafts.read('entry'), null);
assert.equal(drafts.read('reduce:123'), null);
assert.deepEqual(drafts.read('review:456').biasTags, ['fomo']);
drafts.clear();
assert.equal(drafts.read('review:456'), null);
account = 'second';
assert.equal(drafts.read('entry').values.asset, 'ETH');
drafts.write('entry', null);
assert.equal(drafts.read('entry'), null);
delete globalThis.localStorage;
assert.equal(drafts.write('entry', data), false);
assert.equal(drafts.read('entry'), null);
assert.equal(executionChoices.rule[1], 'followed');
assert.equal(executionChoices.evidence[1], 'deviated');
assert.equal(executionChoices.emotion[1], 'deviated');
assert.equal(executionChoices.unplanned[1], 'executed');
assert.equal(executionChoices.skipped[1], 'noTrade');
console.log('Journal drafts and review outcomes passed.');
