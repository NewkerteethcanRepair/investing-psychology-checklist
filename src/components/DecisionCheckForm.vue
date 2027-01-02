<template>
  <form
    data-decision-check
    :inert="saving"
    @submit.prevent="handleSubmit(false)"
  >
    <div class="draft-bar">
      <small
        data-draft-status
        role="status"
      >{{ draftStatus }}</small>
      <span class="draft-bar-actions">
        <el-button
          v-if="showCopyLatest"
          size="small"
          plain
          @click="copyLatestEntry"
        >
          复用上一笔
        </el-button>
        <el-button
          v-if="hasUnsavedDraft"
          size="small"
          text
          @click="discardDraft"
        >
          放弃草稿
        </el-button>
      </span>
    </div>

    <div
      v-if="queued.length"
      class="entry-pending"
    >
      <strong>待保存 · {{ queued.length }} 笔</strong>
      <div
        v-for="(item, idx) in queued"
        :key="item.id || idx"
      >
        <span>
          {{ item.asset }} · {{ item.psychology.stage === 'after' ? displayTime(item.psychology.decisionCheck.executedAt) : '开仓前' }} · {{ actions[item.psychology.decisionCheck.action] }} {{ item.direction }} · {{ investmentText(item.psychology.decisionCheck) ? investmentText(item.psychology.decisionCheck) + ' · ' : '' }}{{ item.psychology.decisionCheck.judgment }}
        </span>
        <el-button
          size="small"
          text
          @click="dropQueued(idx)"
        >
          移除
        </el-button>
      </div>
      <el-button
        size="small"
        plain
        @click="saveQueuedOnly"
      >
        保存以上记录
      </el-button>
    </div>

    <fieldset
      v-if="showStageChoice && !isOkxReadonlyPosition"
      class="quick-choice stage-choice"
    >
      <legend>要记录什么？</legend>
      <div class="quick-options">
        <label
          v-for="(label, key) in visibleActions"
          :key="key"
        >
          <input
            v-model="form.action"
            type="radio"
            name="action"
            :value="key"
            :disabled="isActionDisabled(key)"
            required
            @change="onActionChange"
          >
          {{ label }}
        </label>
      </div>
    </fieldset>

    <div v-if="!isPositionAction">
      <div
        v-if="isOkxReadonlyPosition"
        class="okx-readonly-summary"
        data-okx-readonly-summary
      >
        <div class="okx-readonly-head">
          <div class="okx-readonly-identity">
            <strong>{{ form.asset }}</strong>
            <el-tag
              v-if="form.direction"
              :type="form.direction === '做多' ? 'success' : 'danger'"
              size="small"
              effect="light"
            >
              {{ form.direction }}
            </el-tag>
            <el-tag
              v-if="form.leverage"
              type="info"
              size="small"
              effect="plain"
            >
              {{ form.leverage }}× 杠杆
            </el-tag>
            <el-tag
              type="info"
              size="small"
              effect="plain"
            >
              OKX 实时持仓 · 只读
            </el-tag>
          </div>
          <span
            v-if="okxReadonlyOpenedText"
            class="okx-readonly-time"
          >
            开仓 {{ okxReadonlyOpenedText }}
          </span>
        </div>
        <dl class="okx-readonly-grid">
          <div>
            <dt>保证金 / 名义</dt>
            <dd>
              {{ form.investment ? `${form.investment} USDT` : '—' }}
              <small v-if="okxReadonlyNotionalText">（名义约 {{ okxReadonlyNotionalText }} USDT）</small>
            </dd>
          </div>
          <div>
            <dt>入场价</dt>
            <dd>{{ form.entryPrice || '—' }}</dd>
          </div>
          <div>
            <dt>止损 SL</dt>
            <dd :class="{ 'is-sl': Boolean(form.plan.stop || form.plan.riskAtStop) }">
              <template v-if="form.plan.stop || form.plan.riskAtStop">
                {{ form.plan.stop || '未设价' }}<small v-if="form.plan.riskAtStop">（预计 {{ form.plan.riskAtStop }}）</small>
              </template>
              <template v-else>
                暂未挂单
              </template>
            </dd>
          </div>
          <div>
            <dt>止盈 TP</dt>
            <dd :class="{ 'is-tp': Boolean(form.plan.takeProfit || form.plan.profitAtTake) }">
              <template v-if="form.plan.takeProfit || form.plan.profitAtTake">
                {{ form.plan.takeProfit || '未设价' }}<small v-if="form.plan.profitAtTake">（预计 {{ form.plan.profitAtTake }}）</small>
              </template>
              <template v-else>
                暂未挂单
              </template>
            </dd>
          </div>
        </dl>
        <p class="okx-readonly-note">
          仓位参数以 OKX 实时持仓为准，只需填写下方入场依据与心理状态。
        </p>
      </div>
      <template v-else>
        <label class="field">
          <span data-symbol-label>{{ batchMode ? '标的（可用空格或逗号分隔）' : '标的' }}</span>
          <input
            ref="assetInput"
            v-model="form.asset"
            name="asset"
            required
            :maxlength="batchMode ? 500 : 80"
            :placeholder="batchMode ? '例如 BTC ETH SOL' : '例如 BTC 或 SNDK'"
            @input="onFormInput"
          >
        </label>
        <small
          v-if="batchMode && symbolList.length >= 2"
          data-batch-note
        >
          {{ symbolList.join('、') }} 将共用发生时间、方向、每笔投入金额、杠杆、心理和止盈止损计划。若条件不同，请分开填写。
        </small>
      </template>
      <div
        class="factor-preview-host"
        data-factor-preview
      >
        <SymbolFactorStrip
          v-if="symbolList.length"
          mode="entry"
          :symbols="symbolList"
          :direction="isEntry ? form.direction : ''"
          :leverage="isEntry ? numericOrNull(form.leverage) : null"
          :entry-price="isEntry ? numericOrNull(form.entryPrice) : null"
          :stop-price="isEntry ? positiveFloat(form.plan.stop) : null"
        />
      </div>
    </div>

    <div
      v-if="!isOkxReadonlyPosition"
      class="entry-timing"
    >
      <label
        v-if="!isPositionAction && !isBackfillDialog"
        class="field"
        data-timing
      >
        <span>记录时机</span>
        <select
          v-model="form.timing"
          name="timing"
          :disabled="Boolean(recordId) || isPositionAction"
          @change="onTimingChange"
        >
          <option value="after">已开仓 / 补录</option>
          <option value="before">开仓前自检</option>
        </select>
      </label>
      <div
        v-if="showTimeField"
        class="field"
        data-time
      >
        <span>{{ isPositionAction ? '实际发生日期与时间' : '开仓日期与时间' }}</span>
        <div class="occurred-controls">
          <el-radio-group
            :model-value="occurredPreset"
            size="small"
            class="occurred-preset-group"
            @change="onOccurredPresetChange"
          >
            <el-radio-button value="now">
              现在
            </el-radio-button>
            <el-radio-button value="yesterday">
              昨天
            </el-radio-button>
            <el-radio-button value="twoDaysAgo">
              前天
            </el-radio-button>
          </el-radio-group>
          <el-date-picker
            ref="occurredInput"
            :model-value="occurredDate"
            class="journal-date-picker occurred-date-picker"
            type="date"
            format="YYYY-MM-DD"
            value-format="YYYY-MM-DD"
            value-on-clear=""
            placeholder="今天（按现在）"
            :disabled-date="isFutureDate"
            :editable="false"
            clearable
            @update:model-value="onOccurredDateChange"
          />
          <el-time-picker
            :model-value="occurredTime"
            class="journal-date-picker occurred-time-picker"
            format="HH:mm"
            value-format="HH:mm"
            value-on-clear=""
            placeholder="当前时间"
            :clearable="false"
            @update:model-value="onOccurredTimeChange"
          />
        </div>
      </div>
      <label
        v-if="isAfterEntry"
        class="check"
        data-closed
      >
        <input
          v-model="form.alreadyClosed"
          type="checkbox"
          name="alreadyClosed"
          @change="cache"
        >
        已平仓
      </label>
    </div>

    <div
      v-if="isEntry && !isOkxReadonlyPosition"
      data-entry-instrument
      class="holding-fields"
    >
      <label class="field">
        <span>方向（选填）</span>
        <select
          v-model="form.direction"
          name="direction"
          @change="onSizingTrigger"
        >
          <option value="">选择方向</option>
          <option
            v-for="dir in directionList"
            :key="dir"
            :value="dir"
          >{{ dir }}</option>
        </select>
      </label>
      <label class="field">
        <span>每笔投入金额（选填，USDT）</span>
        <input
          v-model="form.investment"
          name="investment"
          type="number"
          inputmode="decimal"
          min="0.00000001"
          step="any"
          placeholder="现货填本金，合约填保证金"
          @input="onSizingTrigger"
        >
      </label>
      <label class="field">
        <span>杠杆倍数（选填）</span>
        <input
          v-model="form.leverage"
          name="leverage"
          type="number"
          min="1"
          step="any"
          placeholder="留空按 1 倍估算"
          @input="onSizingTrigger"
        >
      </label>
      <label class="field">
        <span>入场价（选填）</span>
        <input
          ref="entryPriceInput"
          v-model="form.entryPrice"
          name="entryPrice"
          type="number"
          inputmode="decimal"
          min="0.0000000001"
          step="any"
          placeholder="填了可自动算 SL/TP 盈亏和建议仓位"
          @input="onSizingTrigger"
        >
      </label>
      <output
        v-if="investmentPreview"
        class="investment-preview"
      >{{ investmentPreview }}</output>
    </div>

    <div
      v-if="isEntry && !isOkxReadonlyPosition && (hasExitPlanValues || okxLive.configured)"
      class="exit-auto-summary"
      data-entry-exits-summary
    >
      <span class="exit-auto-label">{{ okxLive.configured ? '止盈止损（以 OKX 挂单为准 · 自动读取）' : '止盈止损（自动读取/估算）' }}</span>
      <span
        v-if="form.plan.stop || form.plan.riskAtStop"
        class="exit-auto-chip is-sl"
      >
        SL {{ form.plan.stop || '未设价' }}<template v-if="form.plan.riskAtStop">（预计 {{ form.plan.riskAtStop }}）</template>
      </span>
      <span
        v-if="form.plan.takeProfit || form.plan.profitAtTake"
        class="exit-auto-chip is-tp"
      >
        TP {{ form.plan.takeProfit || '未设价' }}<template v-if="form.plan.profitAtTake">（预计 {{ form.plan.profitAtTake }}）</template>
      </span>
      <span
        v-if="okxLive.configured && !hasExitPlanValues"
        class="exit-auto-empty"
      >
        当前暂未检测到挂单，在 OKX 设置后刷新自动同步
      </span>
    </div>

    <details
      v-if="isEntry && !okxLive.configured"
      class="quick-detail exit-plan-fold"
      data-entry-exits
    >
      <summary>手动填写 / 调整止盈止损（选填）</summary>
      <div class="holding-fields exit-plan-inputs">
        <label
          v-for="(cfg, name) in exitPlanFields"
          :key="name"
          class="field"
          :class="cfg[3] || ''"
        >
          <span>{{ cfg[0] }}（选填）</span>
          <input
            v-model="form.plan[name]"
            :name="name"
            maxlength="300"
            :placeholder="cfg[1]"
            @input="onPlanFieldInput(name)"
          >
        </label>
      </div>
    </details>

    <div
      v-if="isEntry && sizingLines.length"
      class="sizing-preview"
      data-sizing-preview
      aria-live="polite"
    >
      <div
        v-for="(line, idx) in sizingLines"
        :key="idx"
        class="sizing-line"
        :class="{ 'sizing-line--warn': line.warn }"
      >
        {{ line.text }}
      </div>
    </div>

    <div
      v-if="isPositionAction"
      data-position-parent
    >
      <label class="field">
        <span>对应的原交易</span>
        <select
          v-model="form.parentTradeId"
          name="parentTradeId"
          required
          @change="onParentChange"
        >
          <option value="">{{ parentOptions.length ? '请选择这次操作对应的原交易' : '先记录开仓决策或导入 OKX 仓位' }}</option>
          <option
            v-for="item in parentOptions"
            :key="item.id"
            :value="item.id"
          >
            {{ tradeLabel(item) }}
          </option>
        </select>
      </label>
      <label class="field">
        <span data-position-size-label>{{ sizeLabel }}</span>
        <input
          ref="changeSizeInput"
          v-model="form.changeSize"
          name="changeSize"
          maxlength="80"
          :required="changeSizeRequired"
          :placeholder="form.action === 'reduce' ? '例如 50%（止损/止盈一半）或 150 USDT（保证金）' : '例如 150 USDT 或 25%'"
          @input="onChangeSizeInput"
        >
      </label>
      <div
        v-if="form.action === 'reduce' && !form.planOnly"
        class="field reduce-realized-field"
        :class="form.realizedMode === 'loss' ? 'expected-pnl-field pnl-loss' : form.realizedMode === 'profit' ? 'expected-pnl-field pnl-gain' : ''"
      >
        <span>本次减仓已锁定盈亏（如止损一半先亏多少，选填，USDT）</span>
        <div class="reduce-realized-controls">
          <el-radio-group
            v-model="form.realizedMode"
            size="small"
            @change="onRealizedModeChange"
          >
            <el-radio-button value="loss">
              锁定亏损 (−)
            </el-radio-button>
            <el-radio-button value="breakeven">
              保本 (0)
            </el-radio-button>
            <el-radio-button value="profit">
              锁定盈利 (+)
            </el-radio-button>
          </el-radio-group>
          <input
            ref="realizedPnlInput"
            v-model="form.realizedPnl"
            name="realizedPnl"
            type="number"
            inputmode="decimal"
            min="0"
            step="any"
            :disabled="form.realizedMode === 'breakeven'"
            :placeholder="form.realizedMode === 'profit' ? '如 40（已落袋盈利）' : '如 50（例如止损一半已亏 50 USDT）'"
            @input="onFormInput"
          >
        </div>
        <small>部分止损或部分止盈时填写；保存后会同步显示在当前持仓风控与复盘卡片中。</small>
      </div>
      <label class="field">
        <span>原因（选填）</span>
        <textarea
          v-model="form.positionReason"
          name="positionReason"
          rows="1"
          maxlength="500"
          @input="onFormInput"
        />
      </label>
      <label
        v-if="!editingPosition"
        class="check"
        data-position-plan
      >
        <input
          v-model="form.planOnly"
          type="checkbox"
          name="planOnly"
          @change="onPlanOnlyChange"
        >
        只记计划，尚未执行
      </label>

      <AddPositionPlan
        v-if="form.action === 'add'"
        :portfolio="portfolio"
        :editing="editingPosition?.state === 'executed'"
        :state="addState"
        @update="onUpdateAdd"
      />

      <p
        v-else
        class="privacy"
      >
        减仓仅更新剩余仓位与本次已锁定盈亏，不会覆盖原有止损 / 止盈；如需更新剩余仓位的 SL / TP，保存后请在卡片的「止盈止损调整」统一修改。
      </p>
    </div>

    <div
      v-if="!isPositionAction"
      data-decision-context
    >
      <MindsetInput
        :key="mindsetRevision"
        :model="form.mindset"
        :preferences="preferences"
        :legacy="entryMoods[form.entryMood] || ''"
        @change="onMindsetChange"
        @legacy-clear="onLegacyMoodClear"
      />
      <details
        class="entry-notes"
        :open="notesOpen"
        @toggle="notesOpen = $event.target.open"
      >
        <summary>{{ isAfterEntry ? '入场依据与失效条件（选填）' : '开仓前核对：入场依据与失效条件（选填）' }}</summary>
        <label class="field">
          <span>入场依据</span>
          <textarea
            v-model="form.judgment"
            name="judgment"
            rows="2"
            maxlength="500"
            :placeholder="judgmentPlaceholder"
            @input="onFormInput"
          />
        </label>
        <label
          v-if="isEntry"
          class="field"
          data-invalidation-field
        >
          <span>反向证据 / 失效条件</span>
          <textarea
            v-model="form.plan.invalidation"
            name="invalidation"
            rows="2"
            maxlength="300"
            placeholder="什么情况出现说明我看错了、必须认损？"
            @input="onFormInput"
          />
        </label>
        <label class="field">
          <span>心里原话 / 备注（选填）</span>
          <textarea
            v-model="form.thought"
            name="thought"
            rows="2"
            maxlength="500"
            placeholder="一句话记当时脑子里的真实念头，例如：刚止损怕踏空。"
            @input="onFormInput"
          />
        </label>
        <p class="holding-guidance">
          假设上一笔盈亏为零，我还会现在做同一个动作吗？
        </p>
      </details>
    </div>

    <EntryWarnings
      v-if="warnings.length"
      :warnings="warnings"
    />

    <details
      v-if="isLegacyAdjust"
      class="decision-plan"
      :open="detailsOpen"
      @toggle="detailsOpen = $event.target.open"
    >
      <summary>准备调整？核对原计划与新证据（选填）</summary>
      <fieldset
        class="decision-plan-fields"
        aria-label="计划检查"
      >
        <div class="holding-fields">
          <label
            v-for="(cfg, name) in legacyAdjustFields"
            :key="name"
            class="field"
          >
            <span>{{ cfg[0] }}{{ cfg[2] ? '（选填）' : '' }}</span>
            <input
              v-model="form.plan[name]"
              :name="name"
              maxlength="300"
              :placeholder="cfg[1]"
              @input="onFormInput"
            >
          </label>
        </div>
      </fieldset>
    </details>

    <div class="quick-options decision-actions">
      <el-button
        type="primary"
        native-type="submit"
        :loading="saving"
      >
        {{ submitLabel }}
      </el-button>
      <el-button
        plain
        :disabled="saving"
        @click="saveDraftExplicit"
      >
        保存草稿
      </el-button>
      <el-button
        v-if="batchMode"
        plain
        :disabled="saving"
        @click="handleSubmit(true)"
      >
        ＋ 再加一笔
      </el-button>
      <el-button
        v-if="showReopenButton"
        plain
        :disabled="saving"
        @click="triggerReopen"
      >
        重新开仓
      </el-button>
      <el-button
        v-if="showNewButton"
        text
        :disabled="saving"
        @click="startNewRecord"
      >
        新记一条
      </el-button>
    </div>

    <small
      data-draft-confirm
      role="status"
    >{{ draftConfirm }}</small>
    <p
      role="status"
      data-saved
      :data-state="feedbackState || undefined"
    >
      {{ feedbackText }}
    </p>
  </form>
</template>

<script setup>
import { computed, nextTick, reactive, ref } from 'vue';
import { ElButton, ElDatePicker, ElRadioButton, ElRadioGroup, ElTag, ElTimePicker } from 'element-plus';
import { localDay } from '../composables/journalDates';
import MindsetInput from './MindsetInput.vue';
import EntryWarnings from './EntryWarnings.vue';
import SymbolFactorStrip from '../modules/alpha-factors/SymbolFactorStrip.vue';
import AddPositionPlan from './AddPositionPlan.vue';
import { captureDecisionFactorSnapshot } from '../modules/alpha-factors/factorStore.mjs';
import { buildEntryWarnings } from '../composables/entryWarnings.mjs';
import { readMindset } from '../composables/mindset.mjs';
import { entryMoods } from '../composables/journalAnalysis.mjs';
import { changesPosition, currentExitPlan, listParentTrades } from '../composables/positionReviews.mjs';
import { actions, displayTime, exitPlanFields, investmentText, localMinute, planFields } from '../composables/decisionFields.mjs';
import { okxLive } from '../composables/okxLive.mjs';
import { findLivePositionForTrade } from '../composables/okxSync.mjs';
import { tradeDirections } from '../composables/reconciliationReturns.mjs';
import { currentExposure } from '../composables/portfolio.mjs';
import { computeEntryPreview } from '../composables/entrySizing.mjs';
import { normalizeAssetInput } from '../composables/entryDecision.mjs';
import {
  buildDecisionSubmission,
  createEmptyFormValues,
  detectOccurredPreset,
  duplicateValuesFromTrade,
  findLatestEntryTrade,
  hasDraftContent,
  parseSymbolList,
  shiftOccurredDay,
  updateOccurredDate,
  updateOccurredTime,
  valuesFromTrade,
} from '../composables/decisionForm.mjs';
import { notifyError, notifyInfo, notifySaved as notifyLocalSaved, notifyWarning } from '../composables/journalDialogs';

const props = defineProps({
  portfolio: { type: Object, required: true },
  preferences: { type: Object, required: true },
  getTrades: { type: Function, required: true },
  tradeLabel: { type: Function, required: true },
  id: { type: Function, required: true },
  today: { type: Function, required: true },
  stamp: { type: Function, required: true },
  save: { type: Function, required: true },
  saveBatch: { type: Function, required: true },
  drafts: { type: Object, required: true },
  dialogMode: { type: Boolean, default: false },
  reopen: { type: Function, default: null },
  notifySaved: { type: Function, default: notifyLocalSaved },
  onCloseDialog: { type: Function, default: null },
});

const directionList = Object.values(tradeDirections);
const assetInput = ref(null);
const occurredInput = ref(null);
const entryPriceInput = ref(null);
const changeSizeInput = ref(null);
const realizedPnlInput = ref(null);

function isFutureDate(date) {
  return localDay(date) > localDay(new Date());
}

const form = reactive(createEmptyFormValues('entry'));
const occurredDate = computed(() => (form.occurred ? form.occurred.slice(0, 10) : ''));
const occurredTime = computed(() => (form.occurred && form.occurred.length >= 16 ? form.occurred.slice(11, 16) : ''));
const occurredPreset = computed(() => detectOccurredPreset(form.occurred));
const addState = reactive({ parent: '', leverage: '1', before: '', size: '', plan: {}, edits: {}, planned: false });
const queued = ref([]);
const recordId = ref(null);
const editingPosition = ref(null);
const draftKey = ref('entry');
const draftStatus = ref('');
const draftConfirm = ref('');
const hasUnsavedDraft = ref(false);
const feedbackText = ref('');
const feedbackState = ref('');
const saving = ref(false);
const notesOpen = ref(false);
const detailsOpen = ref(false);
const mindsetRevision = ref(0);
const showStageChoice = ref(true);
const customJudgmentPlaceholder = ref('');
const customSubmitLabel = ref('');
const parentsRefreshTick = ref(0);

let autoFilledRisk = false;
let autoFilledProfit = false;
let resetDialogFn = null;

const isBackfillDialog = computed(() => draftKey.value === 'backfill');
const isPositionAction = computed(() => changesPosition(form.action));
const isEntry = computed(() => form.action === 'entry' || form.action === 'reentry');
const isLegacyAdjust = computed(() => Boolean(form.action) && !isEntry.value && !isPositionAction.value);
const legacyAdjustFields = computed(() => (isLegacyAdjust.value ? planFields(form.action) : {}));
const isAfterEntry = computed(() => !isPositionAction.value && form.timing === 'after');
const showTimeField = computed(() => (isPositionAction.value ? !form.planOnly && !recordId.value : isAfterEntry.value));
const batchMode = computed(() => (!props.dialogMode || isBackfillDialog.value) && !recordId.value && !isPositionAction.value);
const symbolList = computed(() => parseSymbolList(form.asset, batchMode.value));

const visibleActions = computed(() => {
  if (!isBackfillDialog.value && !okxLive.configured) return actions;
  return Object.fromEntries(Object.entries(actions).filter(([k]) => !changesPosition(k) || k === form.action));
});

const parentOptions = computed(() => {
  void parentsRefreshTick.value;
  if (!isPositionAction.value) return [];
  return listParentTrades(props.getTrades(), recordId.value);
});

const changeSizeRequired = computed(() => isPositionAction.value && !form.planOnly && (!editingPosition.value || Boolean(editingPosition.value.size)));
const sizeLabel = computed(() => {
  const unit = form.action === 'add' ? '加仓保证金（USDT）或比例' : '减仓保证金（USDT）或比例';
  return (form.planOnly ? '计划' : '实际') + unit + (changeSizeRequired.value ? '' : '（选填）');
});

const showCopyLatest = computed(() => {
  void parentsRefreshTick.value;
  return !props.dialogMode && !recordId.value && !isPositionAction.value && !isOkxReadonlyPosition.value && Boolean(findLatestEntryTrade(props.getTrades()));
});

const showNewButton = computed(() => !props.dialogMode && Boolean(recordId.value));
const showReopenButton = computed(() => !okxLive.configured && showNewButton.value && !editingPosition.value && typeof props.reopen === 'function');

const judgmentPlaceholder = computed(() => customJudgmentPlaceholder.value || '为什么开这笔单？写下触发信号或核心判断。');

const warnings = computed(() => {
  void parentsRefreshTick.value;
  return buildEntryWarnings(props.getTrades(), {
    mindset: form.mindset,
    action: form.action,
    excludeId: recordId.value,
  });
});

const investmentPreview = computed(() => {
  if (!isEntry.value) return '';
  const inv = Number(form.investment);
  const lev = form.leverage === '' || form.leverage == null ? 1 : Number(form.leverage);
  return investmentText({ investment: Number.isFinite(inv) ? inv : NaN, leverage: Number.isFinite(lev) ? lev : 1 }, symbolList.value.length);
});

const hasExitPlanValues = computed(() =>
  Boolean(form.plan.stop || form.plan.takeProfit || form.plan.riskAtStop || form.plan.profitAtTake),
);

const isOkxReadonlyPosition = computed(() => {
  if (!okxLive.configured || !isEntry.value) return false;
  if (form.okxPosId) return true;
  if (!recordId.value) return false;
  return Boolean(findLivePositionForTrade(
    { id: recordId.value, asset: form.asset, direction: form.direction },
    okxLive.livePositions,
  ));
});

const okxReadonlyOpenedText = computed(() => {
  const raw = form.okxOpenedAt || form.occurred;
  if (!raw) return '';
  return displayTime(raw);
});

const okxReadonlyNotionalText = computed(() => {
  const inv = Number(form.investment);
  const lev = form.leverage === '' || form.leverage == null ? 1 : Number(form.leverage);
  if (!Number.isFinite(inv) || inv <= 0 || !Number.isFinite(lev) || lev <= 0) return '';
  return formatAmount(inv * lev);
});

const formatAmount = value => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });

const sizingCalc = computed(() => {
  if (!isEntry.value) return null;
  return computeEntryPreview({
    direction: form.direction,
    investment: numericOrUndefined(form.investment),
    leverage: numericOrUndefined(form.leverage),
    entryPrice: numericOrUndefined(form.entryPrice),
    stop: form.plan.stop,
    takeProfit: form.plan.takeProfit,
    riskAtStop: autoFilledRisk ? '' : form.plan.riskAtStop,
    profitAtTake: autoFilledProfit ? '' : form.plan.profitAtTake,
    equity: props.portfolio.equity,
    singleRiskPct: props.portfolio.singleRiskPct,
  });
});

const sizingLines = computed(() => {
  const calc = sizingCalc.value;
  if (!calc) return [];
  const lines = [];
  for (const w of calc.warnings) lines.push({ text: `⚠️ ${w}`, warn: true });
  const parts = [];
  if (calc.stopPct !== null) parts.push(`止损幅度 ${(calc.stopPct * 100).toFixed(2)}%`);
  if (calc.rr !== null) parts.push(`计划盈亏比 1 : ${Number(calc.rr.toFixed(2))}`);
  if (calc.riskPctOfEquity !== null) parts.push(`占总权益 ${calc.riskPctOfEquity.toFixed(2)}%`);
  if (parts.length) lines.push({ text: parts.join(' · '), warn: false });
  if (calc.inferredStopPrice !== null) {
    lines.push({ text: `💡 按当前预计亏损推算，${form.direction}止损价约 ${Number(calc.inferredStopPrice.toPrecision(6))}`, warn: false });
  }
  if (calc.maxNotional !== null && calc.riskBudget !== null) {
    lines.push({
      text: `${calc.exceedsSingleRisk ? '⚠️' : '💡'} 按单笔 ${calc.singleRiskPct}% 预算（${formatAmount(calc.riskBudget)} USDT）：建议名义仓位 ≤ ${formatAmount(calc.maxNotional)} USDT（${calc.leverage}× 保证金 ≤ ${formatAmount(calc.maxMargin)} USDT）${calc.exceedsSingleRisk ? `；当前预计亏损 ${formatAmount(calc.effectiveRisk)} USDT 已超单笔预算` : ''}`,
      warn: Boolean(calc.exceedsSingleRisk),
    });
  } else if (calc.exceedsSingleRisk && calc.riskBudget !== null) {
    lines.push({
      text: `⚠️ 当前预计亏损 ${formatAmount(calc.effectiveRisk)} USDT，已超过单笔风险预算 ${formatAmount(calc.riskBudget)} USDT（${calc.singleRiskPct}%）。`,
      warn: true,
    });
  }
  return lines;
});

const submitLabel = computed(() => {
  if (customSubmitLabel.value) return customSubmitLabel.value;
  if (isPositionAction.value) {
    return form.planOnly ? '保存计划' : form.action === 'add' ? '保存加仓' : '保存减仓';
  }
  if (recordId.value) return '更新这笔记录';
  const count = queued.value.length + symbolList.value.length;
  if (batchMode.value) {
    if (count > 1) return `全部保存（${count} 笔）`;
    if (isBackfillDialog.value) return '保存补录';
    return form.timing === 'after' ? '保存记录' : '保存自检';
  }
  return '保存当下';
});

function numericOrNull(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function numericOrUndefined(v) {
  const n = numericOrNull(v);
  return n === null ? undefined : n;
}

function positiveFloat(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function isActionDisabled(key) {
  if (recordId.value) return key !== form.action;
  if ((!props.dialogMode || isBackfillDialog.value) && (isBackfillDialog.value || queued.value.length > 0) && changesPosition(key)) {
    return true;
  }
  return false;
}

function setFeedback(text = '', state = '') {
  feedbackText.value = text;
  feedbackState.value = state;
}

function applyAutoSizing() {
  if (!isEntry.value) return;
  const calc = sizingCalc.value;
  if (!calc) return;
  if (autoFilledRisk || !String(form.plan.riskAtStop || '').trim()) {
    if (calc.autoRisk !== null) {
      form.plan.riskAtStop = `${Number(calc.autoRisk.toFixed(2))} USDT`;
      autoFilledRisk = true;
    } else if (autoFilledRisk) {
      form.plan.riskAtStop = '';
      autoFilledRisk = false;
    }
  }
  if (autoFilledProfit || !String(form.plan.profitAtTake || '').trim()) {
    if (calc.autoProfit !== null) {
      form.plan.profitAtTake = `${Number(calc.autoProfit.toFixed(2))} USDT`;
      autoFilledProfit = true;
    } else if (autoFilledProfit) {
      form.plan.profitAtTake = '';
      autoFilledProfit = false;
    }
  }
}

function syncAddFromParent(resetEdits = false) {
  if (form.action !== 'add') return;
  const trades = props.getTrades();
  const parent = trades.find(t => t.id === form.parentTradeId);
  const others = trades.filter(t => t.id !== recordId.value);
  if (resetEdits || addState.parent !== form.parentTradeId) {
    addState.parent = form.parentTradeId;
    addState.edits = {};
    addState.leverage = String(parent?.psychology?.decisionCheck?.leverage ?? 1);
    addState.before = parent ? String(currentExposure(parent, others).notional ?? '') : '';
  }
  addState.plan = parent ? currentExitPlan(parent, others) : {};
  addState.size = String(form.changeSize || '').trim();
  addState.planned = Boolean(form.planOnly);
}

function cache() {
  if (saving.value) return false;
  draftConfirm.value = '';
  const values = {
    action: form.action,
    asset: form.asset,
    timing: form.timing,
    occurred: form.occurred,
    alreadyClosed: form.alreadyClosed,
    direction: form.direction,
    investment: form.investment,
    leverage: form.leverage,
    entryPrice: form.entryPrice,
    okxPosId: form.okxPosId,
    okxOpenedAt: form.okxOpenedAt,
    thought: form.thought,
    judgment: form.judgment,
    parentTradeId: form.parentTradeId,
    changeSize: form.changeSize,
    realizedMode: form.realizedMode,
    realizedPnl: form.realizedPnl,
    positionReason: form.positionReason,
    planOnly: form.planOnly,
    ...form.plan,
    ...Object.fromEntries(Object.entries(form.positionExit).map(([k, v]) => [`position_${k}`, v])),
    entryMood: form.entryMood,
    mindset: readMindset(form.mindset),
  };
  if (form.action === 'add') {
    values.addPlan = { leverage: addState.leverage, before: addState.before, edits: { ...addState.edits } };
  }
  const ok = props.drafts.write(draftKey.value, {
    recordId: recordId.value,
    values,
    open: detailsOpen.value,
    notesOpen: notesOpen.value,
    queued: queued.value,
  });
  draftStatus.value = ok ? `本机草稿已保存 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}` : '未缓存，请检查浏览器存储';
  hasUnsavedDraft.value = true;
  return ok;
}

function assignValues(next) {
  Object.assign(form, next);
  Object.assign(form.plan, next.plan);
  Object.assign(form.positionExit, next.positionExit);
  form.mindset = readMindset(next.mindset);
  mindsetRevision.value++;
}

function loadRecord(trade, startingAction = 'entry', parentId = '', sourcePlan = null) {
  queued.value = [];
  recordId.value = trade?.id || null;
  customJudgmentPlaceholder.value = '';
  customSubmitLabel.value = '';
  const { values, editingPosition: pos } = valuesFromTrade(trade, startingAction, parentId, sourcePlan);
  editingPosition.value = pos;
  assignValues(values);
  autoFilledRisk = false;
  autoFilledProfit = false;
  draftConfirm.value = '';
  draftStatus.value = '';
  hasUnsavedDraft.value = false;
  notesOpen.value = Boolean(trade && (values.thought || values.judgment || values.plan.invalidation));
  detailsOpen.value = Boolean(isLegacyAdjust.value && trade?.psychology?.decisionCheck?.plan);
  addState.parent = '';
  syncAddFromParent(true);
  const savedAdd = trade?.psychology?.decisionCheck || sourcePlan;
  if (form.action === 'add' && savedAdd) {
    addState.leverage = String(savedAdd.leverage ?? addState.leverage);
    if (savedAdd.beforeNotional) addState.before = String(savedAdd.beforeNotional);
    addState.edits = { ...(savedAdd.positionExit || {}) };
    for (const field of savedAdd.autoEstimates || []) delete addState.edits[field];
  }
  setFeedback();
  parentsRefreshTick.value++;
}

function restore() {
  draftConfirm.value = '';
  const draft = props.drafts.read(draftKey.value);
  if (!draft?.values) return;
  const v = draft.values;
  if ((!props.dialogMode || isBackfillDialog.value) && !draft.recordId && Array.isArray(draft.queued)) {
    queued.value = draft.queued;
  }
  if (draft.recordId && draft.recordId !== recordId.value) {
    const trade = props.getTrades().find(t => t.id === draft.recordId);
    if (!trade || trade.psychology?.processReview?.archivedAt) return;
    loadRecord(trade);
  }
  if (!recordId.value && Object.hasOwn(actions, v.action)) form.action = v.action;
  if (!recordId.value) form.timing = v.timing || (changesPosition(v.action) ? 'after' : 'before');
  for (const key of ['asset', 'occurred', 'direction', 'investment', 'leverage', 'entryPrice', 'thought', 'judgment', 'parentTradeId', 'changeSize', 'realizedMode', 'realizedPnl', 'positionReason']) {
    if (Object.hasOwn(v, key)) form[key] = v[key];
  }
  form.alreadyClosed = Boolean(v.alreadyClosed);
  form.planOnly = Boolean(v.planOnly);
  for (const key of Object.keys(form.plan)) {
    if (Object.hasOwn(v, key)) form.plan[key] = v[key] ?? '';
  }
  for (const key of Object.keys(form.positionExit)) {
    const k = `position_${key}`;
    if (Object.hasOwn(v, k)) form.positionExit[key] = v[k] ?? '';
  }
  form.mindset = readMindset(v.mindset);
  form.entryMood = Object.hasOwn(entryMoods, v.entryMood) ? v.entryMood : '';
  mindsetRevision.value++;
  if (form.action === 'add') {
    syncAddFromParent(true);
    if (v.addPlan) Object.assign(addState, v.addPlan);
    else addState.edits = { ...form.positionExit };
  }
  notesOpen.value = Boolean(draft.notesOpen || form.thought || form.judgment || (isEntry.value && form.plan.invalidation));
  detailsOpen.value = Boolean(isLegacyAdjust.value && draft.open);
  hasUnsavedDraft.value = true;
  draftStatus.value = '已恢复本机草稿';
}

function onFormInput() {
  setFeedback();
  cache();
}

function onOccurredDateChange(value) {
  form.occurred = updateOccurredDate(form.occurred, value || '');
  onFormInput();
}

function onOccurredTimeChange(value) {
  form.occurred = updateOccurredTime(form.occurred, value || '');
  onFormInput();
}

function onOccurredPresetChange(preset) {
  if (preset === 'now') form.occurred = '';
  else if (preset === 'yesterday') form.occurred = shiftOccurredDay(form.occurred, 1);
  else if (preset === 'twoDaysAgo') form.occurred = shiftOccurredDay(form.occurred, 2);
  onFormInput();
}

function onRealizedModeChange() {
  if (form.realizedMode === 'breakeven') {
    form.realizedPnl = '0';
  } else if (String(form.realizedPnl).trim() === '0') {
    form.realizedPnl = '';
  }
  onFormInput();
}

function onActionChange() {
  if (form.action === 'add') syncAddFromParent(true);
  cache();
}

function onTimingChange() {
  notesOpen.value = form.timing === 'before' || Boolean(form.thought || form.judgment || (isEntry.value && form.plan.invalidation));
  cache();
}

function onSizingTrigger() {
  setFeedback();
  applyAutoSizing();
  cache();
}

function onPlanFieldInput(name) {
  setFeedback();
  if (name === 'riskAtStop') autoFilledRisk = false;
  else if (name === 'profitAtTake') autoFilledProfit = false;
  else if (name === 'stop' || name === 'takeProfit') applyAutoSizing();
  cache();
}

function onParentChange() {
  syncAddFromParent(true);
  cache();
}

function onChangeSizeInput() {
  setFeedback();
  if (form.action === 'add') addState.size = String(form.changeSize || '').trim();
  cache();
}

function onPlanOnlyChange() {
  if (form.action === 'add') addState.planned = Boolean(form.planOnly);
  cache();
}

function onUpdateAdd(key, value) {
  addState[key] = value;
  cache();
}

function onMindsetChange(value) {
  form.mindset = readMindset(value);
  setFeedback();
  cache();
}

function onLegacyMoodClear() {
  if (!form.entryMood) return;
  form.entryMood = '';
  cache();
}

function saveDraftExplicit() {
  if (saving.value) return;
  if (!hasDraftContent(form, queued.value)) {
    draftConfirm.value = '先填一项内容，例如标的或投入金额。';
    notifyWarning('先填一项内容，例如标的或投入金额。');
    return;
  }
  setFeedback();
  const ok = cache();
  draftConfirm.value = ok ? '已保存到「记录决策 → 本机草稿」，可稍后继续填写。' : '保存失败，请确认已允许浏览器存储。';
  if (ok) notifyLocalSaved('本机草稿已保存');
  else notifyError('草稿保存失败，请确认已允许浏览器存储。');
}

function discardDraft() {
  if (saving.value || !window.confirm('放弃这份未保存的内容？')) return;
  props.drafts.write(draftKey.value, null);
  if (props.dialogMode && resetDialogFn) resetDialogFn();
  else loadRecord(props.getTrades().find(t => t.id === recordId.value) || null, 'entry');
}

function startNewRecord() {
  if (saving.value) return;
  if (hasUnsavedDraft.value && !window.confirm('放弃当前草稿并新记一条？')) return;
  props.drafts.write(draftKey.value, null);
  loadRecord(null, 'entry');
}

function triggerReopen() {
  const trade = props.getTrades().find(t => t.id === recordId.value);
  if (trade && props.reopen) props.reopen(trade);
}

function duplicate(trade, { sourceLabel = '' } = {}) {
  const next = duplicateValuesFromTrade(trade);
  if (!next) return false;
  loadRecord(null, next.action);
  assignValues(next);
  notesOpen.value = Boolean(form.thought || form.judgment || (isEntry.value && form.plan.invalidation));
  cache();
  const label = sourceLabel || `${form.asset || '该笔'}开仓参数`;
  setFeedback(`已复制${label}（已清空入场价、止盈止损价与时间，按本次实际调整后保存）。`, 'success');
  notifyInfo(`已复制${label}`);
  nextTick(() => (isEntry.value ? entryPriceInput.value : assetInput.value)?.focus({ preventScroll: true }));
  return true;
}

function copyLatestEntry() {
  if (saving.value) return;
  const latest = findLatestEntryTrade(props.getTrades());
  if (!latest) {
    notifyWarning('暂时没有可复用的历史开仓记录。');
    return;
  }
  if (hasUnsavedDraft.value && !window.confirm('用上一笔开仓覆盖当前未保存内容？')) return;
  duplicate(latest, { sourceLabel: `上一笔（${normalizeAssetInput(latest.asset) || '未命名'}）` });
}

function prefillSymbol(rawSymbol, direction = '', details = null) {
  const clean = normalizeAssetInput(rawSymbol);
  if (!clean) return;
  if (recordId.value || isPositionAction.value) loadRecord(null, 'entry');
  form.asset = clean;
  form.okxPosId = '';
  form.okxOpenedAt = '';
  if (direction === '做多' || direction === '做空') {
    form.direction = direction;
  }
  if (details && typeof details === 'object') {
    form.timing = details.timing || 'after';
    form.alreadyClosed = false;
    form.okxPosId = String(details.okxPosId || '').trim();
    form.okxOpenedAt = String(details.okxOpenedAt || '').trim();
    if (Number.isFinite(Number(details.entryPrice)) && Number(details.entryPrice) > 0) {
      form.entryPrice = String(Number(details.entryPrice));
    }
    if (Number.isFinite(Number(details.leverage)) && Number(details.leverage) > 0) {
      form.leverage = String(Number(details.leverage));
    }
    if (Number.isFinite(Number(details.investment)) && Number(details.investment) > 0) {
      form.investment = String(Number(Number(details.investment).toFixed(2)));
    }
    if (details.occurred) {
      const parsed = new Date(details.occurred);
      if (Number.isFinite(parsed.getTime())) form.occurred = localMinute(parsed);
    }
    if ('stop' in details || 'takeProfit' in details) {
      form.plan.stop = Number.isFinite(Number(details.stop)) && Number(details.stop) > 0
        ? String(Number(details.stop))
        : '';
      form.plan.takeProfit = Number.isFinite(Number(details.takeProfit)) && Number(details.takeProfit) > 0
        ? String(Number(details.takeProfit))
        : '';
      form.plan.riskAtStop = '';
      form.plan.profitAtTake = '';
      autoFilledRisk = true;
      autoFilledProfit = true;
      applyAutoSizing();
    }
    if (details.sourceLabel) {
      const hasExit = Boolean(form.plan.stop || form.plan.takeProfit);
      setFeedback(
        hasExit
          ? `已自动读取 OKX ${clean}（${form.direction || '待选方向'}）持仓与止盈止损，只需补充入场依据与心理状态即可保存。`
          : `已自动读取 OKX ${clean}（${form.direction || '待选方向'}）实时持仓（OKX 暂未挂止盈止损），补充入场依据后即可保存。`,
        'info',
      );
    }
  }
  cache();
  nextTick(() => assetInput.value?.focus({ preventScroll: true }));
}

function dropQueued(index) {
  if (saving.value) return;
  queued.value.splice(index, 1);
  if (hasDraftContent(form, queued.value)) cache();
  else {
    props.drafts.write(draftKey.value, null);
    hasUnsavedDraft.value = false;
    draftStatus.value = '';
  }
}

async function persistRecord(payload, previous = null) {
  draftConfirm.value = '';
  setFeedback('正在保存…', 'pending');
  saving.value = true;
  let ok = false;
  try {
    ok = Array.isArray(payload) ? await props.saveBatch(payload) : await props.save(payload, previous, {});
    if (ok) {
      props.drafts.write(draftKey.value, null);
      draftStatus.value = '';
      hasUnsavedDraft.value = false;
    } else {
      setFeedback('保存失败，请重试。', 'error');
    }
    return ok;
  } finally {
    saving.value = false;
    if (ok && props.dialogMode && props.onCloseDialog) props.onCloseDialog();
  }
}

async function saveQueuedOnly() {
  if (saving.value || !queued.value.length) return;
  const count = queued.value.length;
  if (!(await persistRecord([...queued.value]))) return;
  queued.value = [];
  setFeedback(`已保存 ${count} 笔，当前表单未提交。`, 'success');
  props.notifySaved(`已保存 ${count} 笔记录`);
}

async function handleSubmit(queueOnly = false) {
  if (saving.value) return;
  const trades = props.getTrades();
  const previous = recordId.value ? trades.find(t => t.id === recordId.value) : null;
  if (recordId.value && !previous) {
    setFeedback('原记录已找不到。你可以点「新记一条」。', 'error');
    return;
  }

  const res = buildDecisionSubmission({
    values: form,
    addState,
    previous,
    trades,
    batchEnabled: batchMode.value,
    queued: queued.value,
    queueOnly,
    at: props.stamp(),
    today: props.today(),
    id: props.id,
    captureSnapshot: (sym, ctx) => captureDecisionFactorSnapshot(sym, ctx),
  });

  if (!res.ok) {
    setFeedback(res.error, 'error');
    if (res.focus === 'asset') assetInput.value?.focus();
    else if (res.focus === 'occurred') occurredInput.value?.focus();
    else if (res.focus === 'changeSize') changeSizeInput.value?.focus();
    else if (res.focus === 'realizedPnl') realizedPnlInput.value?.focus();
    return;
  }

  if (res.kind === 'queue') {
    const mode = form.action;
    const stage = form.timing;
    const date = form.occurred;
    loadRecord(null, mode);
    form.timing = stage;
    notesOpen.value = stage === 'before';
    form.occurred = date;
    queued.value = res.batch;
    cache();
    notifyInfo(`已加入待保存列表（共 ${res.batch.length} 笔），点击「全部保存」后正式保存`);
    nextTick(() => assetInput.value?.focus({ preventScroll: true }));
    return;
  }

  if (res.kind === 'batch') {
    if (!(await persistRecord(res.batch))) return;
    loadRecord(null, 'entry');
    setFeedback(res.label, 'success');
    props.notifySaved(res.label);
    return;
  }

  if (res.kind === 'position') {
    if (!(await persistRecord(res.trade, previous))) return;
    loadRecord(res.trade);
    setFeedback(`${res.label}。`, 'success');
    props.notifySaved(res.label);
    return;
  }

  if (!(await persistRecord(res.trade, previous))) return;
  recordId.value = res.trade.id;
  form.asset = res.symbol;
  if (form.timing === 'after' && res.trade.psychology.decisionCheck.executedAt) {
    form.occurred = localMinute(new Date(res.trade.psychology.decisionCheck.executedAt));
  }
  setFeedback(`${res.label}，可以在「决策复盘」回看。`, 'success');
  props.notifySaved(res.label);
}

function openBackfill() {
  draftKey.value = 'backfill';
  resetDialogFn = () => {
    loadRecord(null, 'entry');
    showStageChoice.value = true;
    customJudgmentPlaceholder.value = '补记开仓时的判断和依据，可以稍后再填。';
  };
  resetDialogFn();
  restore();
  nextTick(() => assetInput.value?.focus({ preventScroll: true }));
}

function openForTrade(trade, mode, source = trade) {
  const position = changesPosition(mode);
  draftKey.value = `${mode}:${source.id}`;
  resetDialogFn = () => {
    loadRecord(mode === 'edit' ? trade : null, mode, trade.id, source !== trade ? source.psychology.decisionCheck : null);
    showStageChoice.value = false;
    customJudgmentPlaceholder.value = '写下判断和新出现的证据。';
    if (mode === 'reentry') {
      form.asset = normalizeAssetInput(trade.asset || '');
      form.direction = trade.direction || '';
      form.leverage = trade.psychology.decisionCheck?.leverage ?? '';
      customJudgmentPlaceholder.value = '这次出现了什么新信号？上一笔的判断哪里变了？';
      customSubmitLabel.value = '保存为新一笔';
    } else if (mode === 'edit') {
      notesOpen.value = true;
      if (isLegacyAdjust.value) detailsOpen.value = true;
      customSubmitLabel.value = '保存修改';
    }
  };
  resetDialogFn();
  restore();
  if (position) form.parentTradeId = trade.id;
  nextTick(() => (position ? changeSizeInput.value : assetInput.value)?.focus({ preventScroll: true }));
}

function refreshRecord(trade) {
  if (trade.id === recordId.value && !hasUnsavedDraft.value) loadRecord(trade);
}

function refreshParents() {
  parentsRefreshTick.value++;
  if (form.action === 'add') syncAddFromParent(false);
}

function refreshSizing() {
  parentsRefreshTick.value++;
}

function reset() {
  loadRecord(null, 'entry');
}

if (!props.dialogMode) {
  loadRecord(null, 'entry');
}

defineExpose({
  open: openForTrade,
  openBackfill,
  duplicate,
  prefillSymbol,
  restore,
  refreshRecord,
  refreshParents,
  refreshSizing,
  reset,
  isSaving: () => saving.value,
});
</script>

<style scoped>
.exit-auto-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--el-fill-color-lighter);
  font-size: 13px;
}
.exit-auto-label {
  color: var(--el-text-color-secondary);
  font-size: 12.5px;
}
.exit-auto-chip {
  font-weight: 600;
}
.exit-auto-chip.is-sl {
  color: var(--el-color-danger);
}
.exit-auto-chip.is-tp {
  color: var(--el-color-success);
}
.exit-auto-empty {
  color: var(--el-text-color-secondary);
  font-size: 12.5px;
}
.exit-plan-fold {
  margin-top: 2px;
}
.okx-readonly-summary {
  display: grid;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--el-fill-color-lighter);
  border: 1px solid var(--el-border-color-lighter);
}
.okx-readonly-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}
.okx-readonly-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}
.okx-readonly-identity strong {
  font-size: 17px;
}
.okx-readonly-time {
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
  font-variant-numeric: tabular-nums;
}
.okx-readonly-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: 8px 14px;
  margin: 0;
}
.okx-readonly-grid dt {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.okx-readonly-grid dd {
  margin: 2px 0 0;
  font-size: 14px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.okx-readonly-grid dd small {
  font-weight: 400;
  color: var(--el-text-color-secondary);
}
.okx-readonly-grid dd.is-sl {
  color: var(--el-color-danger);
}
.okx-readonly-grid dd.is-tp {
  color: var(--el-color-success);
}
.okx-readonly-note {
  margin: 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
