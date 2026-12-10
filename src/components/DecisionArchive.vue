<template>
  <el-dialog
    v-model="visible"
    :title="editing ? '更正退出结果' : '归档复盘'"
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
        <label class="field">
          <span>退出方式（选填）</span>
          <select v-model="method">
            <option value="">未记录</option>
            <option
              v-for="(label, value) in exitMethods"
              :key="value"
              :value="value"
            >
              {{ label }}
            </option>
          </select>
          <small>预设单有调整时，以最后实际执行的订单为准。</small>
          <small v-if="previousMethod">历史退出记录 · {{ previousMethod }}</small>
        </label>
        <label class="field">
          <span>退出备注（选填）</span>
          <input
            v-model="note"
            maxlength="400"
            placeholder="例如一半止盈单成交，剩余手动平仓"
          >
        </label>
        <label class="field">
          <span>最终实际净盈亏（刀，选填）</span>
          <input
            v-model.number="actualPnl"
            type="number"
            step="any"
            placeholder="含交易费用，亏损填负数"
          >
        </label>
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
          :loading="saving"
        >
          {{ editing ? '保存更正' : '确认归档' }}
        </el-button>
      </div>
    </form>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue';
import { confirmCancel } from '../composables/journalDialogs';
import { exitMethods, legacyExitMethod } from '../composables/exitReview.mjs';
import { canRecordExit } from '../composables/reconciliationReturns.mjs';

const visible = ref(false);
const editing = ref(false);
const saving = ref(false);
const asset = ref('');
const showExit = ref(false);
const method = ref('');
const note = ref('');
const previousMethod = ref('');
const actualPnl = ref('');
const error = ref('');
let initialMethod;
let initialNote;
let initialPnl;
let save;

function open(trade, onSave) {
  const { exitReview, processReview } = trade.psychology;
  asset.value = trade.asset;
  showExit.value = canRecordExit(trade);
  editing.value = Boolean(processReview.archivedAt);
  method.value = initialMethod = exitReview?.method || '';
  note.value = initialNote = exitReview?.note || '';
  previousMethod.value = legacyExitMethod(trade);
  actualPnl.value = initialPnl = processReview.actualPnl ?? '';
  error.value = '';
  save = onSave;
  visible.value = true;
}

async function cancel(done) {
  const changed = method.value !== initialMethod || note.value !== initialNote || actualPnl.value !== initialPnl;
  if (saving.value || (changed && !(await confirmCancel()))) return;
  if (typeof done === 'function') done();
  else visible.value = false;
}

async function submit() {
  if (!visible.value || saving.value) return;
  saving.value = true;
  try {
    error.value = await save(showExit.value ? { method: method.value, note: note.value, actualPnl: actualPnl.value } : {});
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
.decision-archive-form .field span { display: block; margin-bottom: 4px; font-weight: 650; }
.decision-archive-actions { display: flex; justify-content: flex-end; gap: 8px; }
.decision-archive-actions :deep(.el-button + .el-button) { margin-left: 0; }
</style>
