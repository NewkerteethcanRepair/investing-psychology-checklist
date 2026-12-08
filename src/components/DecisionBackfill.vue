<template>
  <el-dialog
    v-model="visible"
    :title="editing ? '编辑补录' : '补录决策'"
    width="min(680px, calc(100% - 24px))"
    top="6vh"
    :close-on-click-modal="false"
    :before-close="cancel"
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
            :readonly="changesPosition(draft.action)"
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
      <div
        v-if="changesPosition(draft.action)"
        class="backfill-fields"
      >
        <el-form-item label="对应的原交易">
          <el-select
            v-model="draft.parentTradeId"
            filterable
            placeholder="按标的、方向或日期选择"
          >
            <el-option
              v-for="parent in parents"
              :key="parent.id"
              :label="parent.label"
              :value="parent.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="调整数量 / 比例（选填）">
          <el-input
            v-model="draft.changeSize"
            maxlength="80"
            placeholder="例如减当前仓位的 50%"
          />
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
            <template #suffix>
              刀
            </template>
          </el-input-number>
        </el-form-item>
        <el-form-item label="实际收益率">
          <el-input-number
            v-model="draft.actualReturnPct"
            :controls="false"
            placeholder="选填，如 -5"
          >
            <template #suffix>
              %
            </template>
          </el-input-number>
        </el-form-item>
      </div>
      <el-form-item label="近期事件（选填）">
        <el-input
          v-model="draft.recentEvent"
          type="textarea"
          :rows="2"
          maxlength="400"
          placeholder="例如：刚经历连续亏损、重大新闻或生活事件"
        />
      </el-form-item>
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
      <details class="review-biases">
        <summary>心理标签（选填，可多选）</summary>
        <div
          class="review-bias-options"
          role="group"
          aria-label="心理标签"
        >
          <button
            v-for="([label, prompt], key) in reviewBiases"
            :key="key"
            type="button"
            class="bias-option"
            :aria-pressed="draft.biasTags.includes(key)"
            @click="toggleBias(key)"
          >
            <span>{{ label }}</span>
            <span class="bias-option-prompt">{{ prompt }}</span>
          </button>
        </div>
      </details>
      <div class="backfill-footer">
        <p
          v-if="error"
          role="alert"
        >
          {{ error }}
        </p>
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
          {{ editing ? '保存修改' : '保存补录' }}
        </el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup>
import { confirmCancel, confirmSave } from '../composables/journalDialogs';
import { reviewBiases, readBiasTags } from '../composables/reviewBiases';
import { nextTick, reactive, ref, watch } from 'vue';
import { backfillActions, outcomes, pnlDirections } from '../composables/decisionCheck';
import { changesPosition, parentTradeId } from '../composables/positionReviews.mjs';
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
const parents = ref([]);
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

function open(trade, onSave, { options, parent, action } = {}) {
  const review = trade?.psychology.processReview;
  const amount = readExpectedDollars(review?.expectedAmount);
  parents.value = options || [];
  Object.assign(draft, {
    date: trade?.date || localDay(new Date()),
    asset: trade?.asset || parent?.asset || '',
    action: trade?.psychology.decisionCheck.action || action || '',
    parentTradeId: trade ? parentTradeId(trade) || '' : parent?.id || '',
    changeSize: trade?.psychology.decisionCheck.changeSize || '',
    outcome: review?.outcome || '',
    expectedResult: review?.expectedResult || '',
    expectedAmount: amount ?? undefined,
    actualPnl: review?.actualPnl ?? undefined,
    actualReturnPct: review?.actualReturnPct ?? undefined,
    recentEvent: review?.recentEvent || '',
    lesson: review?.lesson || '',
    biasTags: readBiasTags(review?.biasTags),
  });
  oldAmount.value = amount === null ? review?.expectedAmount || '' : '';
  editing.value = Boolean(trade);
  error.value = '';
  save = onSave;
  visible.value = true;
  nextTick(() => form.value?.clearValidate());
}

watch(() => [draft.action, draft.parentTradeId], ([action, id]) => {
  const parent = parents.value.find(trade => trade.id === id);
  if (parent && changesPosition(action)) draft.asset = parent.asset;
});

function toggleBias(key) {
  draft.biasTags = draft.biasTags.includes(key)
    ? draft.biasTags.filter(value => value !== key)
    : [...draft.biasTags, key];
}

async function cancel(done) {
  if (saving.value || !(await confirmCancel())) return;
  if (typeof done === 'function') done();
  else visible.value = false;
}

async function submit() {
  if (!visible.value || saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    if (changesPosition(draft.action) && !parents.value.some(parent => parent.id === draft.parentTradeId)) {
      error.value = '请选择对应的原交易。';
      return;
    }
    if (!(await form.value.validate().catch(() => false))) return;
    if (!visible.value || !(await confirmSave())) return;
    error.value = await save({...draft, expectedResult: draft.expectedResult || ''});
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
