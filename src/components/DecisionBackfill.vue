<template>
  <el-dialog
    v-model="visible"
    :title="editing ? '编辑补录' : '补录决策'"
    width="min(680px, calc(100% - 24px))"
    top="6vh"
    :close-on-click-modal="false"
    append-to-body
    @opened="assetInput?.focus()"
  >
    <el-form
      id="decision-backfill"
      ref="form"
      :model="draft"
      :rules="rules"
      label-position="top"
      class="backfill-form"
      @submit.prevent="submit"
    >
      <div class="backfill-fields">
        <el-form-item
          label="发生日期"
          prop="date"
        >
          <el-date-picker
            id="backfill-date"
            v-model="draft.date"
            type="date"
            format="YYYY-MM-DD"
            value-format="YYYY-MM-DD"
            placeholder="选择日期"
            :editable="false"
            :clearable="false"
            :teleported="false"
            :disabled-date="isFuture"
          />
        </el-form-item>
        <el-form-item
          label="标的"
          prop="asset"
        >
          <el-input
            id="backfill-asset"
            ref="assetInput"
            v-model="draft.asset"
            maxlength="80"
            placeholder="例如 BTC"
          />
        </el-form-item>
        <el-form-item
          label="当时的操作"
          prop="action"
        >
          <el-select
            id="backfill-action"
            v-model="draft.action"
            placeholder="选择操作"
          >
            <el-option
              v-for="(label, value) in backfillActions"
              :key="value"
              :label="label"
              :value="value"
            />
          </el-select>
        </el-form-item>
      </div>
      <div class="backfill-fields">
        <el-form-item
          label="执行情况"
          prop="outcome"
        >
          <el-select
            id="backfill-outcome"
            v-model="draft.outcome"
            placeholder="选择执行情况"
          >
            <el-option
              v-for="(label, value) in outcomes"
              :key="value"
              :label="label"
              :value="value"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="初次预期盈亏"
          prop="expectedResult"
        >
          <el-select
            id="backfill-expected-result"
            v-model="draft.expectedResult"
            placeholder="选填"
            clearable
          >
            <el-option
              v-for="(label, value) in pnlDirections"
              :key="value"
              :label="label"
              :value="value"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="初次预期金额"
          prop="expectedAmount"
        >
          <el-input-number
            id="backfill-expected-amount"
            v-model="draft.expectedAmount"
            :min="0"
            :controls="false"
            :disabled="!draft.expectedResult"
            placeholder="选填"
          >
            <template #suffix>
              刀
            </template>
          </el-input-number>
          <small
            v-if="oldAmount"
            class="backfill-amount-note"
          >原金额 · {{ oldAmount }}</small>
        </el-form-item>
      </div>
      <div class="backfill-fields backfill-actual">
        <el-form-item label="最终实际盈亏">
          <el-input-number
            v-model="draft.actualPnl"
            :controls="false"
            placeholder="选填，亏损填负数"
          >
            <template #suffix>刀</template>
          </el-input-number>
        </el-form-item>
        <el-form-item label="实际收益率">
          <el-input-number
            v-model="draft.actualReturnPct"
            :controls="false"
            placeholder="选填，如 -5"
          >
            <template #suffix>%</template>
          </el-input-number>
        </el-form-item>
      </div>
      <el-form-item
        label="备注"
        prop="lesson"
      >
        <el-input
          id="backfill-note"
          v-model="draft.lesson"
          type="textarea"
          :rows="2"
          maxlength="400"
          placeholder="选填，可记下次想改的一件事"
        />
      </el-form-item>
      <div class="backfill-footer">
        <p
          v-if="error"
          role="alert"
        >
          {{ error }}
        </p>
        <el-button @click="visible = false">
          取消
        </el-button>
        <el-button
          type="primary"
          native-type="submit"
          :loading="saving"
        >
          {{ editing ? '保存修改' : '保存补录' }}
        </el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup>
import { nextTick, reactive, ref } from 'vue';
import { backfillActions, outcomes, pnlDirections } from '../composables/decisionCheck';
import { localDay } from '../composables/journalDates';
import { readExpectedDollars } from '../composables/reconciliationReturns.mjs';

const visible = ref(false);
const editing = ref(false);
const saving = ref(false);
const oldAmount = ref('');
const error = ref('');
const form = ref(null);
const assetInput = ref(null);
const draft = reactive({});
let save;

const rules = {
  date: [{ required: true, message: '请选择发生日期' }],
  asset: [{ required: true, whitespace: true, message: '请填写标的' }],
  action: [{ required: true, message: '请选择当时的操作' }],
  outcome: [{ required: true, message: '请选择执行情况' }],
};

function isFuture(date) {
  return localDay(date) > localDay(new Date());
}

function open(trade, onSave) {
  const review = trade?.psychology.processReview;
  const amount = readExpectedDollars(review?.expectedAmount);
  Object.assign(draft, {
    date: trade?.date || localDay(new Date()),
    asset: trade?.asset || '',
    action: trade?.psychology.decisionCheck.action || '',
    outcome: review?.outcome || '',
    expectedResult: review?.expectedResult || '',
    expectedAmount: amount ?? undefined,
    actualPnl: review?.actualPnl ?? undefined,
    actualReturnPct: review?.actualReturnPct ?? undefined,
    lesson: review?.lesson || '',
  });
  oldAmount.value = amount === null ? review?.expectedAmount || '' : '';
  editing.value = Boolean(trade);
  error.value = '';
  save = onSave;
  visible.value = true;
  nextTick(() => form.value?.clearValidate());
}

async function submit() {
  if (!visible.value || saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    if (!(await form.value.validate().catch(() => false))) return;
    if (!visible.value) return;
    error.value = save({...draft, expectedResult: draft.expectedResult || ''});
    if (!error.value) visible.value = false;
  } finally {
    saving.value = false;
  }
}

defineExpose({ open });
</script>

<style scoped>
.backfill-form {
  display: grid;
  gap: 20px;
}
.backfill-fields {
  display: grid;
  grid-template-columns: 1.15fr repeat(2, minmax(0, 1fr));
  column-gap: 14px;
  row-gap: 20px;
}
.backfill-fields + .backfill-fields {
  border-top: 1px solid var(--line);
  padding-top: 18px;
}
.backfill-form :deep(.el-form-item) {
  min-width: 0;
  margin-bottom: 0;
}
.backfill-form :deep(.el-form-item__label) {
  font-weight: 650;
  margin-bottom: 5px;
}
.backfill-form :deep(.el-date-editor),
.backfill-form :deep(.el-select),
.backfill-form :deep(.el-input-number) {
  width: 100%;
}
.backfill-form :deep(.el-input-number input) {
  text-align: start;
}
.backfill-amount-note {
  color: var(--muted);
  width: 100%;
  overflow-wrap: anywhere;
  line-height: 1.5;
  margin-top: 3px;
}
.backfill-footer {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}
.backfill-footer :deep(.el-button + .el-button) {
  margin-left: 0;
}
.backfill-footer p {
  flex-basis: 100%;
  color: var(--red);
  margin: 0;
}
@media (max-width: 580px) {
  .backfill-fields {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .backfill-fields:first-child > :first-child,
  .backfill-fields + .backfill-fields:not(.backfill-actual) > :first-child {
    grid-column: 1 / -1;
  }
}
</style>
