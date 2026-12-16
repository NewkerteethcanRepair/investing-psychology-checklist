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
      <p
        v-if="sourceNote"
        class="privacy"
      >
        {{ sourceNote }}
      </p>
      <div class="backfill-fields">
        <el-form-item
          label="发生日期"
          prop="date"
        >
          <el-date-picker
            id="backfill-date"
            v-model="draft.date"
            :disabled="!!sourceNote"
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
            :disabled="!!sourceNote"
            maxlength="80"
            placeholder="例如 BTC"
          />
        </el-form-item>
        <el-form-item
          label="当时的操作"
          prop="action"
        >
          <el-input
            v-if="legacyAction"
            id="backfill-action"
            model-value="平仓"
            readonly
          />
          <el-select
            id="backfill-action"
            v-model="draft.action"
            placeholder="选择操作"
          >
            <el-option
              v-for="(label, value) in newBackfillActions"
              :key="value"
              :disabled="!!sourceNote && !['entry', 'reentry'].includes(value)"
              :label="label"
              :value="value"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="实际行动"
          prop="outcome"
        >
          <el-select
            id="backfill-outcome"
            v-model="draft.outcome"
            placeholder="选择实际行动"
          >
            <el-option
              v-for="(label, value) in outcomes"
              :key="value"
              :disabled="!!sourceNote && value === 'noTrade'"
              :label="label"
              :value="value"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="方向（选填）"
        >
          <el-select
            v-model="draft.direction"
            :disabled="!!sourceNote"
            clearable
            placeholder="选择方向"
          >
            <el-option
              v-for="direction in tradeDirections"
              :key="direction"
              :label="direction"
              :value="direction"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="杠杆倍数（选填）"
        >
          <el-input-number
            v-model="draft.leverage"
            :controls="false"
            :min="1"
            placeholder="1 表示无杠杆"
          />
        </el-form-item>
      </div>
      <p
        v-if="sourceNote"
        class="privacy"
      >
        {{ sourceNote }}
      </p>
      <div class="backfill-fields">
        <el-form-item
          v-for="([label, placeholder], key) in exitPlanFields"
          :key="key"
          :class="estimateFieldClass(key)"
          :label="label + '（选填）'"
        >
          <el-input
            v-model="draft[key]"
            maxlength="300"
            :placeholder="placeholder"
          />
        </el-form-item>
      </div>
      <el-form-item
        class="expected-pnl-field"
        label="初次预期盈亏（刀，选填）"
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
        open
      >
        <summary>心理行为标签 <span class="review-bias-badge">建议勾选（可选）</span></summary>
        <small class="review-bias-hint">按客观执行行为勾选，用于「心理分析」统计；正常按计划交易可留空。</small>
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
          {{ sourceNote ? '保存补录并关联' : editing ? '保存修改' : '保存补录' }}
        </el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup>
import { commonBiasKeys, supplementalBiasKeys, reviewBiases, readBiasTags } from '../composables/reviewBiases';
import { computed, nextTick, reactive, ref } from 'vue';
import { estimateFieldClass, exitPlanFields, legacyExitActions, newBackfillActions, outcomes, pnlDirections } from '../composables/decisionFields.mjs';
import { localDay } from '../composables/journalDates';
import { readExpectedPnl, tradeDirections } from '../composables/reconciliationReturns.mjs';

const visible = ref(false);
const editing = ref(false);
const saving = ref(false);
const oldAmount = ref('');
const error = ref('');
const form = ref(null);
const draft = reactive({});
const detailsKey = ref(0);
const initialBiasTags = ref([]);
const legacyAction = computed(() => editing.value && Object.hasOwn(legacyExitActions, draft.action));
const extraBiasKeys = computed(() => supplementalBiasKeys(initialBiasTags.value));
let save;

const rules = {
  date: [{ required: true, message: '请选择发生日期' }],
  asset: [{ required: true, whitespace: true, message: '请填写标的' }],
  action: [{ required: true, message: '请选择操作' }],
  outcome: [{ required: true, message: '请选择实际行动' }],
};

function isFuture(date) {
  return localDay(date) > localDay(new Date());
}

const sourceNote = ref('');
function open(trade, onSave, source = null) {
  const position = source?.psychology.positionHistory;
  sourceNote.value = position ? '将关联 OKX 开仓 ' + new Date(position.openedAt).toLocaleString('zh-CN') +
    '，带入净盈亏 ' + position.net + ' ' + position.currency + '。保存后请在决策复盘中归档。' : '';
  const check = trade?.psychology.decisionCheck;
  const review = trade?.psychology.processReview;
  const expectedPnl = readExpectedPnl(review);
  initialBiasTags.value = readBiasTags(review?.biasTags);
  Object.assign(draft, {
    date: position ? localDay(new Date(position.openedAt)) : trade?.date || localDay(new Date()),
    asset: source?.asset || trade?.asset || '',
    action: position ? 'entry' : check?.action || '',
    direction: source?.direction || trade?.direction || '',
    leverage: check?.leverage ?? undefined,
    outcome: review?.outcome || '',
    ...Object.fromEntries(Object.keys(exitPlanFields).map(key => [key, check?.plan?.[key] ?? ''])),
    expectedPnl: expectedPnl ?? undefined,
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
    if (!(await form.value.validate().catch(() => false)) || !visible.value) return;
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
