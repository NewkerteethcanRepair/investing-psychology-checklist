import assert from 'node:assert/strict';
import { legacyExitMethod, legacyExitText, updateExitReview } from '../src/composables/exitReview.mjs';
import { canRecordExit, readExpectedDollars, readExpectedPnl, readSignedStopPnl, summarizeActualReturns } from '../src/composables/reconciliationReturns.mjs';
import { exitSummary } from '../src/composables/decisionFields.mjs';

const review = (expectedResult, expectedAmount) => ({expectedResult, expectedAmount});

assert.equal(readExpectedDollars('约 1,200.50 usdt'), 1200.5);
assert.equal(readExpectedDollars('10 刀'), 10);
assert.equal(readExpectedDollars('1,00 USDT'), null);
assert.equal(readExpectedDollars('0'), 0);
assert.equal(readExpectedDollars('20 USD'), 20);
assert.equal(readExpectedDollars('约 $30'), 30);
assert.equal(readExpectedDollars('24u'), 24);
assert.equal(readExpectedDollars('24 U'), 24);
assert.equal(readExpectedDollars('20 CNY'), null);
assert.equal(readSignedStopPnl('+24'), 24);
assert.equal(readSignedStopPnl('+24u'), 24);
assert.equal(readSignedStopPnl('24U'), -24);
assert.equal(readSignedStopPnl('0 USDT'), 0);
assert.equal(readSignedStopPnl('+0'), 0);
assert.equal(exitSummary({ riskAtStop: '+24' }, String), 'SL 保底锁盈 +24');
assert.equal(exitSummary({ riskAtStop: '0 USDT' }, String), 'SL 已保本 0 USDT');
assert.equal(exitSummary({ riskAtStop: '24' }, String), 'SL 预计亏损 24');
assert.equal(readExpectedPnl(review('win', 20.5)), 20.5);
assert.equal(readExpectedPnl(review('loss', '−20.5 USDT')), -20.5);
assert.equal(readExpectedPnl(review('flat', 0)), 0);
assert.equal(readExpectedPnl(review('loss', 0)), 0);
assert.equal(readExpectedPnl(review('loss', '25–30 USDT')), null);
assert.equal(readExpectedPnl(review('loss', '')), null);
assert.equal(readExpectedPnl(), null);
assert.equal(readExpectedPnl(null), null);
const decision = (action, outcome, parentTradeId, actualPnl) => ({
  psychology: { decisionCheck: { action, parentTradeId }, processReview: { outcome, actualPnl } },
});
assert.equal(canRecordExit(decision('entry', 'followed')), true);
assert.equal(canRecordExit(decision('exit', 'executed')), true);
assert.equal(canRecordExit(decision('reentry', 'noTrade')), false);
assert.equal(canRecordExit(decision('add', 'deviated', 'original-trade')), false);
assert.equal(canRecordExit(decision('takeProfit', 'followed')), false);

const actual = summarizeActualReturns([
  decision('entry', 'followed', undefined, 24),
  decision('reentry', 'deviated', undefined, -48),
  decision('entry', 'executed', undefined, 0),
  decision('entry', 'followed', undefined, null),
  decision('entry', 'followed', undefined, ''),
  {
    psychology: {
      decisionCheck: {action: 'entry'},
      processReview: {outcome: 'followed', expectedResult: 'win', expectedAmount: 50, actualReturnPct: 10},
    },
  },
  decision('entry', 'noTrade', undefined, 100),
  decision('reduce', 'followed', 'original-trade', 100),
  decision('stop', 'followed', undefined, 100),
]);
assert.deepEqual(actual, {eligible: 6, included: 3, wins: 1, losses: 1, flats: 1, net: -24});
assert.deepEqual(summarizeActualReturns([]), {eligible: 0, included: 0, wins: 0, losses: 0, flats: 0, net: 0});

assert.equal(legacyExitMethod(decision('stopExit', 'executed')), '止损离场');
const oldExit = {reason: 'stopLoss', discipline: 'followed'};
const mergedExit = updateExitReview(oldExit, {method: 'mixed', note: '  剩余手动平仓  '});
assert.deepEqual(mergedExit, {...oldExit, method: 'mixed', note: '剩余手动平仓'});
assert.equal(legacyExitText(mergedExit), '止损 · 按退出计划');
assert.deepEqual(updateExitReview(mergedExit, {method: '', note: ''}), oldExit);
console.log('Reconciliation returns: dollar amounts, preserved legacy formats and excluded decisions passed.');
