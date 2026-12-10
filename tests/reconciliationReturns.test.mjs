import assert from 'node:assert/strict';
import { legacyExitMethod, legacyExitText, updateExitReview } from '../src/composables/exitReview.mjs';
import { canRecordExit, readExpectedDollars, readExpectedPnl, summarizeReconciliationReturns } from '../src/composables/reconciliationReturns.mjs';

const review = (expectedResult, expectedAmount, outcome = 'followed') => ({
  expectedResult, expectedAmount, outcome
});
const returns = summarizeReconciliationReturns([
  review('win', '约 1,200.50 usdt'),
  review('loss', '−20 USDT', 'deviated'),
  review('flat', '0 USDT'),
  review('win', '１００ 元'),
  review('loss', '25 CNY'),
  review('loss', 5),
  review('win', '10 刀'),
  review('win', '500 USDT', 'noTrade'),
  review('win', '500 USDT', ''),
  review('loss', '25–30 USDT'),
  review('win', '1e3'),
  review('win', '1,00 USDT'),
  review('win', ''),
  {outcome: 'followed', result: 'win'},
]);

assert.deepEqual(returns, {net: 1185.5, included: 5});
assert.equal(readExpectedDollars('0'), 0);
assert.equal(readExpectedDollars('20 USD'), 20);
assert.equal(readExpectedDollars('约 $30'), 30);
assert.equal(readExpectedDollars('20 CNY'), null);
assert.equal(readExpectedPnl(review('win', 20.5)), 20.5);
assert.equal(readExpectedPnl(review('loss', '−20.5 USDT')), -20.5);
assert.equal(readExpectedPnl(review('flat', 0)), 0);
assert.equal(readExpectedPnl(review('loss', 0)), 0);
assert.equal(readExpectedPnl(review('loss', '25–30 USDT')), null);
assert.equal(readExpectedPnl(review('loss', '')), null);
assert.equal(readExpectedPnl(), null);
assert.equal(readExpectedPnl(null), null);
assert.deepEqual(summarizeReconciliationReturns([]), {net: 0, included: 0});
assert.deepEqual(summarizeReconciliationReturns([review('win', '15 USD', 'executed')]), {net: 15, included: 1});

const decision = (action, outcome, parentTradeId) => ({
  psychology: { decisionCheck: { action, parentTradeId }, processReview: { outcome } },
});
assert.equal(canRecordExit(decision('entry', 'followed')), true);
assert.equal(canRecordExit(decision('exit', 'executed')), true);
assert.equal(canRecordExit(decision('reentry', 'noTrade')), false);
assert.equal(canRecordExit(decision('add', 'deviated', 'original-trade')), false);
assert.equal(canRecordExit(decision('takeProfit', 'followed')), false);
assert.equal(legacyExitMethod(decision('stopExit', 'executed')), '止损离场');
const oldExit = {reason: 'stopLoss', discipline: 'followed'};
const mergedExit = updateExitReview(oldExit, {method: 'mixed', note: '  剩余手动平仓  '});
assert.deepEqual(mergedExit, {...oldExit, method: 'mixed', note: '剩余手动平仓'});
assert.equal(legacyExitText(mergedExit), '止损 · 按退出计划');
assert.deepEqual(updateExitReview(mergedExit, {method: '', note: ''}), oldExit);
console.log('Reconciliation returns: dollar amounts, preserved legacy formats and excluded decisions passed.');
