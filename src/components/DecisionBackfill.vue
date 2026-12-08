<template>
  <el-dialog
    v-model="visible"
    :title="editing ? '编辑补录' : '补录决策'"
    class="decision-backfill-dialog"
    width="min(620px, calc(100% - 24px))"
    top="4vh"
    :close-on-click-modal="false"
    :before-close="cancel"
    append-to-body
  >
    <el-form
      id="decision-backfill"
      ref="form"
      :model="draft"
      :rules="rules"
      label-position="top"
      class="backfill-form"
      novalidate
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
            value-format="YYYY-MM-DD"
            :editable="false"
            :clearable="false"
            :disabled-date="isFuture"
          />
        </el-form-item>
        <el-form-item
          label="标的"
          prop="asset"
        >
          <el-input
            id="backfill-asset"
            v-model="draft.asset"
            :readonly="legacyPositionChange"
            maxlength="80"
            placeholder="例如 BTC"
          />
        </el-form-item>
        <el-form-item
          label="当时的操作"
          prop="action"
        >
          <el-input
            v-if="legacyPositionChange"
            id="backfill-action"
            :model-value="backfillActions[draft.action]"
            readonly
          />
          <el-select
            v-else
            id="backfill-action"
            v-model="draft.action"
            placeholder="选择操作"
          >
            <el-option
              v-for="(label, value) in newBackfillActions"
              :key="value"
              :label="label"
              :value="value"
            />
          </el-select>
        </el-form-item>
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
          label="初次预期盈亏（刀）"
          prop="expectedPnl"
        >
          <el-input-number
            id="backfill-expected-pnl"
            v-model="draft.expectedPnl"
            :controls="false"
            placeholder="如 -20，持平填 0"
          />
          <small
            v-if="oldAmount"
            class="backfill-amount-note"
          >原记录 · {{ oldAmount }}</small>
        </el-form-item>
        <el-form-item label="最终实际盈亏（刀，选填）">
          <el-input-number
            v-model="draft.actualPnl"
            :controls="false"
            placeholder="亏损填负数"
          />
        </el-form-item>
      </div>
      <el-form-item label="备注（选填）">
        <el-input
          id="backfill-note"
          v-model="draft.lesson"
          type="textarea"
          :autosize="{ minRows: 1, maxRows: 4 }"
          maxlength="400"
          placeholder="下次想改的一件事"
        />
      </el-form-item>
      <details
        :key="detailsKey"
        class="review-biases"
        :open="initialBiasTags.length > 0"
      >
        <summary>行为金融标签（选填）</summary>
        <div
          class="review-bias-options"
          role="group"
          aria-label="常用标签"
        >
          <button
            v-for="key in commonBiasKeys"
            :key="key"
            type="button"
            class="bias-option"
            :aria-pressed="draft.biasTags.includes(key)"
            @click="toggleBias(key)"
          >
            {{ reviewBiases[key] }}
          </button>
        </div>
        <details
          class="review-bias-more"
          :open="extraBiasKeys.some(key => initialBiasTags.includes(key))"
        >
          <summary>补充标签</summary>
          <div
            class="review-bias-options"
            role="group"
            aria-label="补充标签"
          >
            <button
              v-for="key in extraBiasKeys"
              :key="key"
              type="button"
              class="bias-option"
              :aria-pressed="draft.biasTags.includes(key)"
              @click="toggleBias(key)"
            >
              {{ reviewBiases[key] }}
            </button>
          </div>
        </details>
      </details>
      <details
        :key="'extras-' + detailsKey"
        class="review-extras"
      >
        <summary>补充信息（选填）</summary>
        <div class="backfill-fields">
          <el-form-item label="实际收益率（%）">
            <el-input-number
              v-model="draft.actualReturnPct"
              :controls="false"
              placeholder="例如 -5"
            />
          </el-form-item>
          <el-form-item label="近期事件">
            <el-input
              v-model="draft.recentEvent"
              type="textarea"
              :autosize="{ minRows: 1, maxRows: 4 }"
              maxlength="400"
              placeholder="例如 连续亏损"
            />
          </el-form-item>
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
import { commonBiasKeys, supplementalBiasKeys, reviewBiases, readBiasTags } from '../composables/reviewBiases';
import { computed, nextTick, reactive, ref } from 'vue';
import { backfillActions, newBackfillActions, outcomes, pnlDirections } from '../composables/decisionCheck';
import { changesPosition } from '../composables/positionReviews.mjs';
import { localDay } from '../composables/journalDates';
import { readExpectedPnl } from '../composables/reconciliationReturns.mjs';

const visible = ref(false);
const editing = ref(false);
const saving = ref(false);
const oldAmount = ref('');
const error = ref('');
const form = ref(null);
const draft = reactive({});
const detailsKey = ref(0);
const initialBiasTags = ref([]);
const legacyPositionChange = computed(() => editing.value && changesPosition(draft.action));
const extraBiasKeys = computed(() => supplementalBiasKeys(initialBiasTags.value));
let save;

const rules = {
  date: [{ required: true, message: '请选择发生日期' }],
  asset: [{ required: true, whitespace: true, message: '请填写标的' }],
  action: [{ required: true, message: '请选择操作' }],
  outcome: [{ required: true, message: '请选择执行情况' }],
  expectedPnl: [{ required: true, type: 'number', message: '请输入预期盈亏' }],
};

function isFuture(date) {
  return localDay(date) > localDay(new Date());
}

function open(trade, onSave) {
  const review = trade?.psychology.processReview;
  const expectedPnl = readExpectedPnl(review);
  initialBiasTags.value = readBiasTags(review?.biasTags);
  Object.assign(draft, {
    date: trade?.date || localDay(new Date()),
    asset: trade?.asset || '',
    action: trade?.psychology.decisionCheck.action || '',
    outcome: review?.outcome || '',
    expectedPnl: expectedPnl ?? undefined,
    actualPnl: review?.actualPnl ?? undefined,
    actualReturnPct: review?.actualReturnPct ?? undefined,
    recentEvent: review?.recentEvent || '',
    lesson: review?.lesson || '',
    biasTags: initialBiasTags.value,
  });
  oldAmount.value = expectedPnl === null ? [pnlDirections[review?.expectedResult], review?.expectedAmount].filter(Boolean).join(' ') : '';
  detailsKey.value++;
  editing.value = Boolean(trade);
  error.value = '';
  save = onSave;
  visible.value = true;
  nextTick(() => form.value?.clearValidate());
}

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
    if (!(await form.value.validate().catch(() => false))) return;
    if (!Number.isFinite(draft.expectedPnl)) {
      error.value = '请输入预期盈亏。';
      return;
    }
    if (!visible.value || !(await confirmSave())) return;
    error.value = await save({...draft});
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
  gap: 12px;
}
.backfill-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}
.backfill-form :deep(.el-form-item) {
  min-width: 0;
  margin-bottom: 0;
}
.backfill-form :deep(.el-form-item__label) {
  font-weight: 650;
  line-height: 1.4;
  margin-bottom: 4px;
  white-space: normal;
}
.backfill-form :deep(.el-form-item__error) {
  position: static;
  width: 100%;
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
@media (max-width: 520px) {
  :global(.decision-backfill-dialog) {
    display: flex;
    flex-direction: column;
    max-height: 92dvh;
    --el-dialog-padding-primary: 14px;
  }
  :global(.decision-backfill-dialog .el-dialog__body) {
    overflow-y: auto;
  }
  .backfill-form :deep(input),
  .backfill-form :deep(textarea),
  .backfill-form :deep(.el-select__wrapper) {
    font-size: 16px;
  }
  .backfill-form :deep(input::placeholder),
  .backfill-form :deep(textarea::placeholder) {
    font-size: 12px;
  }
}
</style>
