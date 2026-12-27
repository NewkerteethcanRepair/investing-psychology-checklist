import assert from 'node:assert/strict';
import { legacyExitMethod, legacyExitText, updateExitReview } from '../src/composables/exitReview.mjs';
import {
  applyStopEstimateToChange,
  canRecordExit,
  classifyStopPnl,
  formatStopAmountForSave,
  formatStopEstimateHint,
  isBreakevenStopAmount,
  parseStopEditorState,
  readExpectedDollars,
  readExpectedPnl,
  readSignedStopPnl,
  summarizeActualReturns,
} from '../src/composables/reconciliationReturns.mjs';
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

// Canonical signed stop-plan classification & ExitAdjustments stop-editor codec.
assert.equal(classifyStopPnl('+24 USDT').status, 'locked');
assert.equal(classifyStopPnl('+24 USDT').label, 'SL 保底锁盈');
assert.equal(classifyStopPnl('+24 USDT').shortLabel, '保底锁盈');
assert.equal(classifyStopPnl('+24 USDT').levelLabel, '保护止损位');
assert.equal(classifyStopPnl('0 USDT').status, 'breakeven');
assert.equal(classifyStopPnl('0 USDT').label, 'SL 已保本');
assert.equal(classifyStopPnl('30 USDT').status, 'loss');
assert.equal(classifyStopPnl('30 USDT').risk, 30);
assert.equal(classifyStopPnl('', { hasStopLevel: true }).warning, '待补止损金额');
assert.equal(classifyStopPnl('', { hasStopLevel: false }).warning, '未填止损');
assert.equal(classifyStopPnl('', { hasStopLevel: true, fallbackStopPnl: 18 }).status, 'locked');
assert.equal(classifyStopPnl('', { hasStopLevel: true, fallbackStopPnl: 18 }).autoComputed, true);

assert.equal(isBreakevenStopAmount('0 USDT'), true);
assert.equal(isBreakevenStopAmount('+24 USDT'), false);
assert.deepEqual(parseStopEditorState({ amount: '+24 USDT' }), { mode: 'locked', amount: '24 USDT' });
assert.deepEqual(parseStopEditorState({ amount: '0 USDT' }), { mode: 'locked', amount: '0 USDT' });
assert.deepEqual(parseStopEditorState({ mode: 'breakeven', amount: '' }), { mode: 'locked', amount: '0 USDT' });
assert.deepEqual(parseStopEditorState({ amount: '40 USDT' }), { mode: 'loss', amount: '40 USDT' });
assert.equal(formatStopAmountForSave({ mode: 'locked', amount: '24 USDT' }), '+24 USDT');
assert.equal(formatStopAmountForSave({ mode: 'locked', amount: '0 USDT' }), '0 USDT');
assert.equal(formatStopAmountForSave({ mode: 'loss', amount: '-40 USDT' }), '40 USDT');
assert.match(formatStopEstimateHint(24.5), /移动锁盈 \+24\.50 USDT/);
assert.match(formatStopEstimateHint(0), /已保本 0\.00 USDT/);
assert.match(formatStopEstimateHint(-30), /预计亏损 30\.00 USDT/);

const stopDraft = { mode: 'loss', amount: '' };
applyStopEstimateToChange(stopDraft, 15.25);
assert.deepEqual(stopDraft, { mode: 'locked', amount: '15.25 USDT' });
applyStopEstimateToChange(stopDraft, 0);
assert.deepEqual(stopDraft, { mode: 'locked', amount: '0 USDT' });
applyStopEstimateToChange(stopDraft, -42.5);
assert.deepEqual(stopDraft, { mode: 'loss', amount: '42.5 USDT' });

console.log('Reconciliation returns: dollar amounts, canonical stop-plan codec, preserved legacy formats and excluded decisions passed.');
