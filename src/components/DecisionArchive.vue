<template>
  <el-dialog
    v-model="visible"
    :title="dialogTitle"
    class="decision-archive-dialog"
    :width="unified ? 'min(600px, calc(100% - 24px))' : 'min(460px, calc(100% - 24px))'"
    :top="unified ? '4vh' : '10vh'"
    :close-on-click-modal="false"
    :before-close="cancel"
    append-to-body
  >
    <form
      class="decision-archive-form"
      @submit.prevent="submit(true)"
    >
      <div class="archive-head-meta">
        <strong>{{ asset }}</strong>
        <el-tag
          v-if="planHint"
          type="info"
          size="small"
          effect="plain"
        >
          {{ planHint }}
        </el-tag>
        <span class="archive-subtitle">{{ subtitleText }}</span>
      </div>

      <!-- Unified 1-step Close + Review + Archive -->
      <template v-if="unified">
        <label class="field">
          <span>对照开仓时的条件，实际发生了什么？（必填）</span>
          <select
            v-model="execution"
            required
          >
            <option value="">选择最影响结果的一项</option>
            <option
              v-if="legacyOutcome"
              :value="legacyOutcome"
            >
              保留原记录 · {{ outcomes[legacyOutcome] }}
            </option>
            <option
              v-for="(item, key) in availableExecutionChoices"
              :key="key"
              :value="key"
            >
              {{ item[0] }}
            </option>
          </select>
          <small>事先约定的移动止损算按计划；临时依据新信号调整算计划外。</small>
        </label>

        <div
          v-if="canShowExit"
          class="archive-pnl-grid"
        >
          <div class="field">
            <span>从 OKX 仓位历史带入（选填）</span>
            <el-select
              v-if="options.length || positionId"
              :model-value="positionId"
              clearable
              placeholder="核对开仓时间后选择"
              @change="choose"
            >
              <el-option
                v-for="item in options"
                :key="item.id"
                :value="item.id"
                :label="item.label"
              />
            </el-select>
            <small v-if="positionId && !validLink">原关联仓位已变化或不可用，保留原金额，请核对或解除关联。</small>
            <small v-else-if="options.length">同标的、同方向，相差不超过 24 小时，USD / USDT 等值带入。</small>
            <small v-else>暂未匹配到 OKX 仓位，可直接手填净盈亏，或导入仓位 CSV 后再关联。</small>
          </div>
          <label class="field">
            <span>最终实际净盈亏（USD，选填）</span>
            <input
              v-model.number="actualPnl"
              :readonly="Boolean(positionId)"
              type="number"
              step="any"
              placeholder="含手续费，亏损填负数"
            >
            <small>亏损填负数，盈利填正数，持平填 0。</small>
          </label>
        </div>

        <BiasTagPicker
          :key="pickerKey"
          v-model="biasTags"
          :initial-tags="initialBiasTags"
          :auto-open="expandBiasTags"
          :badge-text="biasBadgeText"
        />

        <details
          class="archive-more"
          :open="hasExtraInitial"
        >
          <summary>更多复盘与退出细节（选填：判断验证、教训、退出方式）</summary>
          <div class="archive-more-body">
            <label class="field">
              <span>哪个判断被验证或推翻？（选填）</span>
              <textarea
                v-model="evidence"
                rows="2"
                maxlength="400"
                placeholder="例如：突破后没有站稳，原入场依据失效"
              />
            </label>
            <label class="field">
              <span>再遇到这种情况，我会怎么做？（选填）</span>
              <textarea
                v-model="lesson"
                rows="2"
                maxlength="400"
                placeholder="写一条具体的触发条件和动作"
              />
            </label>
            <template v-if="canShowExit">
              <div class="archive-pnl-grid">
                <label class="field">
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
                </label>
                <label class="field">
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
              </div>
              <label
                v-if="split"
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
              <label class="field">
                <span>退出备注（选填）</span>
                <input
                  v-model="note"
                  maxlength="400"
                  placeholder="例如：止盈 40%，剩余保本止损"
                >
              </label>
            </template>
          </div>
        </details>
      </template>

      <!-- Existing archived correction modes -->
      <template v-else-if="showExit">
        <label
          v-if="amountsOnly"
          class="field expected-pnl-field pnl-loss"
        >
          <span>SL 预计亏损（USD）</span>
          <input
            v-model.number="riskAtStop"
            type="number"
            step="any"
            placeholder="例如 23，按绝对值计算"
          >
          <small>用于对账和计算 1R。留空或填 0 不计算止损比例，原计划和止损位保留。</small>
        </label>
        <label
          v-else
          class="field"
        >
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
        <label
          v-if="!amountsOnly"
          class="field"
        >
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
        <div class="field">
          <span>从 OKX 仓位历史带入（选填）</span>
          <el-select
            v-if="options.length || positionId"
            :model-value="positionId"
            clearable
            placeholder="核对开仓时间后选择"
            @change="choose"
          >
            <el-option
              v-for="item in options"
              :key="item.id"
              :value="item.id"
              :label="item.label"
            />
          </el-select>
          <small v-if="positionId && !validLink">原关联仓位已变化或不可用，保留原金额，请核对或解除关联。</small>
          <small v-else-if="options.length">同标的、同方向，相差不超过 24 小时。仅有日期时匹配同日。USD 与 USDT 按等值带入。</small>
          <small v-else>暂无匹配。请核对方向、时间，并导入包含已平仓净盈亏的 Position History CSV。</small>
        </div>
        <label class="field">
          <span>最终实际净盈亏（USD，选填）</span>
          <input
            v-model.number="actualPnl"
            :readonly="Boolean(positionId)"
            type="number"
            step="any"
            placeholder="含交易费用，亏损填负数"
          >
          <small v-if="amountsOnly">亏损填负数，盈利填正数，持平填 0。</small>
        </label>
        <details
          v-if="!amountsOnly"
          :open="Boolean(initialNote) || method === 'other' || motive === 'other'"
        >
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
          v-if="unified"
          :disabled="saving"
          @click="submit(false)"
        >
          先存复盘（暂不归档）
        </el-button>
        <el-button
          type="primary"
          native-type="submit"
          :disabled="!unified && editing && !hasChanges()"
          :loading="saving"
        >
          {{ unified ? '完成平仓并归档' : editing ? '保存更正' : '确认归档' }}
        </el-button>
      </div>
    </form>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue';
import { ElButton, ElDialog, ElOption, ElSelect, ElTag } from 'element-plus';
import BiasTagPicker from './BiasTagPicker.vue';
import { confirmCancel, confirmSave } from '../composables/journalDialogs';
import { exitMethods, exitMotives, legacyExitMethod, previousExitMethods, splitMethods, splitText } from '../composables/exitReview.mjs';
import { canRecordExit, lossBudget } from '../composables/reconciliationReturns.mjs';
import { executionChoices } from '../composables/journalDrafts.mjs';
import { outcomes } from '../composables/decisionFields.mjs';
import { readBiasTags } from '../composables/reviewBiases';

const visible = ref(false);
const unified = ref(false);
const editing = ref(false);
const amountsOnly = ref(false);
const saving = ref(false);
const asset = ref('');
const planHint = ref('');
const showExit = ref(false);
const wasExecuted = ref(false);

const execution = ref('');
const legacyOutcome = ref('');
const evidence = ref('');
const lesson = ref('');
const biasTags = ref([]);
const initialBiasTags = ref([]);
const pickerKey = ref(0);

const riskAtStop = ref('');
const method = ref('');
const oldMethod = ref('');
const firstPercent = ref('');
const split = computed(() => splitMethods[method.value]);
const motive = ref('');
const note = ref('');
const previousMethod = ref('');
const actualPnl = ref('');
const options = ref([]);
const positionId = ref('');
const error = ref('');

const validLink = computed(() => options.value.some(item => item.id === positionId.value && item.net === actualPnl.value));
const availableExecutionChoices = computed(() => Object.fromEntries(
  Object.entries(executionChoices).filter(([key]) => !wasExecuted.value || key !== 'skipped'),
));
const canShowExit = computed(() => execution.value !== 'skipped' && execution.value !== 'noTrade');
const executionOutcome = computed(() => executionChoices[execution.value]?.[1] || '');
const expandBiasTags = computed(() => executionOutcome.value === 'deviated' || executionOutcome.value === 'executed' || biasTags.value.length > 0);
const biasBadgeText = computed(() => (
  executionOutcome.value === 'followed'
    ? '按计划可留空（选填）'
    : executionOutcome.value === 'deviated'
      ? '建议记录偏离原因（选填）'
      : '选填，无偏差可留空'
));
const hasExtraInitial = computed(() => Boolean(initialEvidence || initialLesson || initialMethod || initialMotive || initialNote));
const dialogTitle = computed(() => (unified.value ? '平仓并复盘' : amountsOnly.value ? '更正盈亏' : editing.value ? '更正退出结果' : '归档复盘'));
const subtitleText = computed(() => {
  if (unified.value) return '一步完成复盘与归档，归档后移至「决策对账」并计入统计。';
  return editing.value ? '保存后继续归档。' : '归档后可在「决策对账」查看。';
});

let initialId;
let manualAmount;
let initialExecution;
let initialEvidence;
let initialLesson;
let initialMethod;
let initialPercent;
let initialMotive;
let initialNote;
let initialPnl;
let initialRisk;
let save;

function choose(id) {
  if (!positionId.value) manualAmount = actualPnl.value;
  positionId.value = id || '';
  actualPnl.value = options.value.find(item => item.id === id)?.net ?? manualAmount;
}

function open(trade, onSave, { correctAmounts = false, matches = [], draft = null } = {}) {
  const { exitReview, processReview = {}, decisionCheck = {} } = trade.psychology;
  const isArchived = Boolean(processReview.archivedAt);
  asset.value = [trade.asset, trade.direction].filter(Boolean).join(' · ');
  const sl = decisionCheck.plan?.riskAtStop;
  planHint.value = sl ? `计划 SL 预计亏 ${sl}` : '';
  unified.value = !isArchived && !correctAmounts;
  editing.value = isArchived;
  amountsOnly.value = correctAmounts;
  showExit.value = canRecordExit(trade);
  wasExecuted.value = trade.psychology.stage === 'after' || Boolean(decisionCheck.executedAt) || trade.status === 'open' || trade.status === 'closed';

  const savedChoice = draft?.execution || processReview.execution || ({ executed: 'unplanned', noTrade: 'skipped' })[processReview.outcome] || '';
  legacyOutcome.value = !savedChoice && processReview.outcome && Object.hasOwn(outcomes, processReview.outcome) ? processReview.outcome : '';
  execution.value = initialExecution = savedChoice || legacyOutcome.value || '';
  evidence.value = initialEvidence = draft?.evidence ?? processReview.evidence ?? '';
  lesson.value = initialLesson = draft?.lesson ?? processReview.lesson ?? '';
  initialBiasTags.value = readBiasTags(draft?.biasTags ?? processReview.biasTags);
  biasTags.value = [...initialBiasTags.value];
  pickerKey.value++;

  riskAtStop.value = initialRisk = correctAmounts ? (lossBudget(trade.psychology) ?? '') : '';
  method.value = initialMethod = exitReview?.method || '';
  oldMethod.value = Object.hasOwn(previousExitMethods, initialMethod) ? initialMethod : '';
  firstPercent.value = initialPercent = exitReview?.firstPercent ?? '';
  motive.value = initialMotive = exitReview?.motive || '';
  note.value = initialNote = exitReview?.note || '';
  previousMethod.value = legacyExitMethod(trade);
  positionId.value = initialId = processReview.positionId || '';
  options.value = matches.map(item => ({
    ...item,
    label: [
      new Date(item.opened).toLocaleString('zh-CN', { hour12: false }),
      item.net,
      item.currency,
      item.asset,
      item.direction,
    ].join(' '),
  }));
  manualAmount = actualPnl.value = initialPnl = processReview.actualPnl ?? '';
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

function reviewChanged() {
  if (!unified.value) return false;
  return execution.value !== initialExecution ||
    evidence.value.trim() !== initialEvidence.trim() ||
    lesson.value.trim() !== initialLesson.trim() ||
    JSON.stringify(biasTags.value) !== JSON.stringify(initialBiasTags.value);
}

function hasChanges() {
  return positionId.value !== initialId || riskChanged() || actualPnl.value !== initialPnl || exitChanged() || reviewChanged();
}

function correctionMessage() {
  const usd = value => Number.isFinite(value) ? `${value} USD` : '未填';
  const changes = [];
  if (positionId.value !== initialId) changes.push(positionId.value ? '更新 OKX 关联' : '解除 OKX 关联');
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

async function submit(archiveNow = true) {
  if (!visible.value || saving.value) return;
  if (!unified.value && editing.value && !hasChanges()) return;
  if (unified.value && !execution.value) {
    error.value = '请先选择实际执行情况。';
    return;
  }
  error.value = '';
  saving.value = true;
  try {
    if (!unified.value && editing.value && !(await confirmSave(null, correctionMessage()))) return;
    if (unified.value) {
      const fields = {
        unified: true,
        archive: archiveNow,
        execution: execution.value,
        evidence: evidence.value,
        lesson: lesson.value,
        biasTags: [...biasTags.value],
        ...(canShowExit.value ? {
          method: method.value,
          firstPercent: firstPercent.value,
          motive: motive.value,
          note: note.value,
          actualPnl: actualPnl.value,
          positionId: positionId.value || undefined,
        } : {}),
      };
      error.value = await save(fields);
      if (!error.value) visible.value = false;
      return;
    }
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
    fields.positionId = positionId.value || undefined;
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
.archive-head-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line);
}
.archive-head-meta strong { font-size: 16px; color: var(--ink); }
.archive-subtitle { flex-basis: 100%; font-size: 13px; color: var(--muted); }
.archive-pnl-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}
.archive-more {
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 12px;
}
.archive-more > summary {
  cursor: pointer;
  color: var(--green-dark);
  font-size: 13.5px;
  font-weight: 600;
}
.archive-more-body {
  display: grid;
  gap: 12px;
  margin-top: 12px;
}
.decision-archive-form .field span { display: block; margin-bottom: 4px; font-weight: 650; }
.decision-archive-form .field textarea { min-height: 58px; resize: vertical; }
.decision-archive-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.decision-archive-actions :deep(.el-button + .el-button) { margin-left: 0; }
@media (max-width: 540px) {
  .archive-pnl-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
