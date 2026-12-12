<template>
  <el-dialog
    v-model="visible"
    :title="amountsOnly ? '更正盈亏' : editing ? '更正退出结果' : '归档复盘'"
    width="min(460px, calc(100% - 24px))"
    :close-on-click-modal="false"
    :before-close="cancel"
    append-to-body
  >
    <form
      class="decision-archive-form"
      @submit.prevent="submit"
    >
      <p>{{ asset }} · {{ editing ? '保存后继续归档。' : '归档后可在「决策对账」查看。' }}</p>
      <template v-if="showExit">
        <label v-if="amountsOnly" class="field expected-pnl-field pnl-loss">
          <span>SL 预计亏损（USD）</span>
          <input
            v-model.number="riskAtStop"
            type="number"
            step="any"
            placeholder="例如 23，按绝对值计算"
          >
          <small>用于对账和计算 1R。留空或填 0 不计算止损比例，原计划和止损位保留。</small>
        </label>
        <label v-else class="field">
          <span>实际退出方式（选填）</span>
          <select
            v-model="method"
            @change="firstPercent = ''"
          >
            <option value="">未记录</option>
            <option
              v-if="oldMethod"
              :value="oldMethod"
            >
              保留原记录 · {{ previousExitMethods[oldMethod] }}
            </option>
            <option
              v-for="(label, value) in exitMethods"
              :key="value"
              :value="value"
            >
              {{ label }}
            </option>
          </select>
          <small>按整笔仓位的成交情况选择。移动止损后盈利出场也算止损。</small>
          <small v-if="previousMethod">历史退出记录 · {{ previousMethod }}</small>
        </label>
        <label
          v-if="!amountsOnly && split"
          class="field"
        >
          <span>{{ split[0] }}占整笔仓位的比例（%，选填）</span>
          <input
            v-model.number="firstPercent"
            type="number"
            inputmode="decimal"
            min="0.01"
            max="99.99"
            step="0.01"
            placeholder="例如 60"
          >
          <small aria-live="polite">{{ splitText(method, firstPercent) || ('剩余仓位按' + split[1] + '计算，比例不清楚可留空。') }}</small>
        </label>
        <label v-if="!amountsOnly" class="field">
          <span>主要退出原因（选填）</span>
          <select v-model="motive">
            <option value="">未记录</option>
            <option
              v-for="(label, value) in exitMotives"
              :key="value"
              :value="value"
            >
              {{ label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>最终实际净盈亏（USD，选填）</span>
          <input
            v-model.number="actualPnl"
            type="number"
            step="any"
            placeholder="含交易费用，亏损填负数"
          >
          <small v-if="amountsOnly">亏损填负数，盈利填正数，持平填 0。</small>
        </label>
        <details v-if="!amountsOnly" :open="Boolean(initialNote) || method === 'other' || motive === 'other'">
          <summary>退出备注（选填）</summary>
          <label class="field">
            <input
              v-model="note"
              aria-label="退出备注"
              maxlength="400"
              placeholder="例如止盈 40%，止损 30%，剩余手动平仓"
            >
          </label>
        </details>
      </template>
      <p
        v-if="error"
        class="negative"
        role="alert"
      >
        {{ error }}
      </p>
      <div class="decision-archive-actions">
        <el-button
          :disabled="saving"
          @click="cancel()"
        >
          取消
        </el-button>
        <el-button
          type="primary"
          native-type="submit"
          :disabled="editing && !hasChanges()"
          :loading="saving"
        >
          {{ editing ? '保存更正' : '确认归档' }}
        </el-button>
      </div>
    </form>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue';
import { confirmCancel, confirmSave } from '../composables/journalDialogs';
import { exitMethods, exitMotives, legacyExitMethod, previousExitMethods, splitMethods, splitText } from '../composables/exitReview.mjs';
import { canRecordExit, lossBudget } from '../composables/reconciliationReturns.mjs';

const visible = ref(false);
const editing = ref(false);
const amountsOnly = ref(false);
const riskAtStop = ref('');
const saving = ref(false);
const asset = ref('');
const showExit = ref(false);
const method = ref('');
const oldMethod = ref('');
const firstPercent = ref('');
const split = computed(() => splitMethods[method.value]);
const motive = ref('');
const note = ref('');
const previousMethod = ref('');
const actualPnl = ref('');
const error = ref('');
let initialMethod;
let initialPercent;
let initialMotive;
let initialNote;
let initialPnl;
let initialRisk;
let save;

function open(trade, onSave, { correctAmounts = false } = {}) {
  const { exitReview, processReview } = trade.psychology;
  asset.value = trade.asset;
  showExit.value = canRecordExit(trade);
  editing.value = Boolean(processReview.archivedAt);
  amountsOnly.value = correctAmounts;
  riskAtStop.value = initialRisk = correctAmounts ? (lossBudget(trade.psychology) ?? '') : '';
  method.value = initialMethod = exitReview?.method || '';
  oldMethod.value = Object.hasOwn(previousExitMethods, initialMethod) ? initialMethod : '';
  firstPercent.value = initialPercent = exitReview?.firstPercent ?? '';
  motive.value = initialMotive = exitReview?.motive || '';
  note.value = initialNote = exitReview?.note || '';
  previousMethod.value = legacyExitMethod(trade);
  actualPnl.value = initialPnl = processReview.actualPnl ?? '';
  error.value = '';
  save = onSave;
  visible.value = true;
}

function riskAmount() {
  return riskAtStop.value === '' ? null : Math.abs(riskAtStop.value);
}

function riskChanged() {
  return amountsOnly.value && riskAmount() !== (initialRisk === '' ? null : initialRisk);
}

function exitChanged() {
  return !amountsOnly.value && (method.value !== initialMethod || firstPercent.value !== initialPercent ||
    motive.value !== initialMotive || note.value.trim() !== initialNote.trim());
}

function hasChanges() {
  return riskChanged() || actualPnl.value !== initialPnl || exitChanged();
}

function correctionMessage() {
  const usd = value => Number.isFinite(value) ? `${value} USD` : '未填';
  const changes = [];
  if (riskChanged()) changes.push(`SL 预计亏损 ${usd(initialRisk)} → ${usd(riskAmount())}`);
  if (actualPnl.value !== initialPnl) changes.push(`最终净盈亏 ${usd(initialPnl)} → ${usd(actualPnl.value)}`);
  if (exitChanged()) changes.push('退出记录有改动');
  return `${asset.value} · ${changes.join('，')}。确认保存到归档记录？`;
}

async function cancel(done) {
  if (saving.value || (hasChanges() && !(await confirmCancel()))) return;
  if (typeof done === 'function') done();
  else visible.value = false;
}

async function submit() {
  if (!visible.value || saving.value || (editing.value && !hasChanges())) return;
  saving.value = true;
  try {
    if (editing.value && !(await confirmSave(null, correctionMessage()))) return;
    const fields = amountsOnly.value ? {
      actualPnl: actualPnl.value,
      ...(riskChanged() && { correctedRiskAtStop: riskAmount() }),
    } : {
      method: method.value,
      firstPercent: firstPercent.value,
      motive: motive.value,
      note: note.value,
      actualPnl: actualPnl.value,
    };
    error.value = await save(showExit.value ? fields : {});
    if (!error.value) visible.value = false;
  } finally {
    saving.value = false;
  }
}

defineExpose({ open });
</script>

<style scoped>
.decision-archive-form { display: grid; gap: 14px; }
.decision-archive-form p { margin: 0; }
.decision-archive-form summary { cursor: pointer; color: var(--muted); font-size: 14px; }
.decision-archive-form details[open] summary { margin-bottom: 6px; }
.decision-archive-form .field span { display: block; margin-bottom: 4px; font-weight: 650; }
.decision-archive-actions { display: flex; justify-content: flex-end; gap: 8px; }
.decision-archive-actions :deep(.el-button + .el-button) { margin-left: 0; }
</style>
