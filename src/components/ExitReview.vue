<template>
  <el-dialog
    v-model="visible"
    :title="archiving ? '归档复盘' : '退出方式'"
    width="min(480px, calc(100% - 24px))"
    top="8vh"
    :close-on-click-modal="false"
    :before-close="cancel"
    append-to-body
  >
    <el-form
      id="exit-review-editor"
      label-position="top"
      class="exit-review-form"
      @submit.prevent="submit"
    >
      <p
        v-if="archiving"
        class="exit-review-hint"
      >
        归档后，这条复盘会移入「决策对账」并锁定。
      </p>
      <el-form-item label="整笔交易的退出方式（选填）">
        <el-radio-group
          v-model="method"
          class="exit-method-options"
        >
          <el-radio
            v-for="(label, value) in exitMethods"
            :key="value"
            :value="value"
          >
            {{ label }}
          </el-radio>
        </el-radio-group>
        <p class="exit-review-hint">
          预设单中途有调整的，以最后实际执行的订单为准。记不清可以留空。
        </p>
        <el-button
          v-if="method"
          type="info"
          text
          @click="method = ''"
        >
          清除选择
        </el-button>
      </el-form-item>
      <el-form-item label="退出备注（选填）">
        <el-input
          v-model="note"
          maxlength="400"
          placeholder="例如 一半止盈单成交，剩余手动平仓"
        />
      </el-form-item>
      <p
        v-if="error"
        class="exit-review-error"
        role="alert"
      >
        {{ error }}
      </p>
      <div class="exit-review-footer">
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
          {{ archiving ? '确认归档' : '保存退出方式' }}
        </el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue';
import { exitMethods } from '../composables/exitReview.mjs';

const visible = ref(false);
const archiving = ref(false);
const method = ref('');
const note = ref('');
const error = ref('');
const saving = ref(false);
let save;

function open(record, onSave, archive = false) {
  method.value = record?.method || '';
  note.value = record?.note || '';
  error.value = '';
  save = onSave;
  archiving.value = archive;
  visible.value = true;
}

function cancel(done) {
  if (saving.value) return;
  if (typeof done === 'function') done();
  else visible.value = false;
}

async function submit() {
  if (!visible.value || saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    error.value = await save({method: method.value, note: note.value});
    if (!error.value) visible.value = false;
  } finally {
    saving.value = false;
  }
}

defineExpose({ open });
</script>

<style scoped>
.exit-review-form { display: grid; gap: 12px; }
.exit-review-form :deep(.el-form-item) { min-width: 0; margin-bottom: 0; }
.exit-method-options { display: grid; justify-items: start; width: 100%; }
.exit-review-hint { color: var(--muted); margin: 0; }
.exit-review-error { color: var(--red); margin: 0; }
.exit-review-footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.exit-review-footer :deep(.el-button + .el-button) { margin-left: 0; }
</style>
