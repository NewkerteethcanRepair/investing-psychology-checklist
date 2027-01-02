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
        <el-tag
          v-if="lockedPnl !== null"
          :type="lockedPnl < 0 ? 'danger' : lockedPnl > 0 ? 'success' : 'info'"
          size="small"
          effect="light"
        >
          {{ lockedPnlLabel }}
        </el-tag>
        <span class="archive-subtitle">{{ subtitleText }}</span>
      </div>

      <div
        v-if="unified && archiveContext"
        class="archive-context-box"
        data-archive-context
      >
        <dl
          v-if="archiveContext.metrics.length"
          class="archive-context-grid"
        >
          <div
            v-for="item in archiveContext.metrics"
            :key="item.label"
          >
            <dt>{{ item.label }}</dt>
            <dd>{{ item.value }}</dd>
          </div>
        </dl>
        <div
          v-if="archiveContext.mindset.length"
          class="archive-context-mindset"
        >
          <span
            v-for="tag in archiveContext.mindset"
            :key="tag"
            class="archive-context-chip"
          >{{ tag }}</span>
        </div>
        <p
          v-if="archiveContext.judgment"
          class="archive-context-note"
        >
          <strong>当时依据：</strong>{{ archiveContext.judgment }}
        </p>
      </div>

      <!-- Unified Close + Review Execution Choice -->
      <label
        v-if="unified"
        class="field"
      >
        <span>对照开仓时的条件，实际发生了什么？（必填）</span>
        <select
          v-model="form.execution"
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

      <!-- Corrected SL Risk (amounts-only archived correction) -->
      <label
        v-if="!unified && showExit && amountsOnly"
        class="field expected-pnl-field pnl-loss"
      >
        <span>SL 预计亏损（USD）</span>
        <input
          v-model.number="form.riskAtStop"
          type="number"
          step="any"
          placeholder="例如 23，按绝对值计算"
        >
        <small>用于对账和计算 1R。留空或填 0 不计算止损比例，原计划和止损位保留。</small>
      </label>

      <!-- Shared OKX Position Link + Actual Net PnL -->
      <div
        v-if="showPnlSection && okxPnlMode"
        class="okx-pnl-box"
        data-okx-pnl-box
      >
        <div class="okx-pnl-head">
          <span>最终实际净盈亏（OKX 自动读取）</span>
          <el-button
            link
            type="primary"
            size="small"
            :loading="okxLive.syncing"
            @click="syncOkxHistory"
          >
            同步 OKX 历史
          </el-button>
        </div>
        <div
          v-if="options.length > 1 || (form.positionIds.length && !validLink && options.length)"
          class="okx-pnl-picker"
        >
          <el-select
            :model-value="form.positionIds"
            multiple
            collapse-tags
            collapse-tags-tooltip
            size="small"
            placeholder="可多选同笔交易的加减仓平仓记录（自动合并盈亏）"
            @change="chooseMultiple"
          >
            <el-option
              v-for="item in options"
              :key="item.id"
              :value="item.id"
              :label="item.label"
            />
          </el-select>
          <small class="okx-pnl-picker-hint">同一单有多次加减仓拆分平仓时，可多选合并成整笔净盈亏。</small>
        </div>
        <div class="okx-pnl-value-row">
          <template v-if="selectedOptions.length">
            <strong
              class="okx-pnl-amount"
              :class="pnlTone(selectedCombinedNet)"
            >
              {{ formatSignedPnl(selectedCombinedNet, selectedOptions[0].currency) }}
            </strong>
            <template v-if="selectedOptions.length === 1">
              <small>
                开仓 {{ formatOpenedTime(selectedOptions[0].opened) }}<template v-if="selectedOptions[0].updated"> → 平仓 {{ formatOpenedTime(selectedOptions[0].updated) }}</template> · {{ selectedOptions[0].source === 'okx-api' ? 'OKX API' : 'OKX CSV' }}
              </small>
              <small v-if="selectedOptionBreakdown">
                {{ selectedOptionBreakdown }}
              </small>
            </template>
            <template v-else>
              <small>已合并 {{ selectedOptions.length }} 笔 OKX 平仓记录（加减仓同单汇总，含手续费与资金费）</small>
              <small
                v-for="leg in selectedOptions"
                :key="leg.id"
              >
                · {{ formatOpenedTime(leg.opened) }}<template v-if="leg.updated"> → {{ formatOpenedTime(leg.updated) }}</template>：{{ formatSignedPnl(leg.net, leg.currency) }}<template v-if="formatOptionBreakdown(leg)">（{{ formatOptionBreakdown(leg) }}）</template>
              </small>
            </template>
          </template>
          <template v-else-if="hasNumericActualPnl">
            <strong
              class="okx-pnl-amount"
              :class="pnlTone(Number(form.actualPnl))"
            >
              {{ formatSignedPnl(Number(form.actualPnl), 'USD') }}
            </strong>
            <small>{{ form.positionIds.length && !validLink ? '原关联 OKX 仓位已变化，当前保留原归档金额。' : '保留原记录净盈亏。' }}</small>
          </template>
          <template v-else-if="options.length > 1">
            <strong class="okx-pnl-status">匹配到 {{ options.length }} 笔同方向 OKX 平仓记录</strong>
            <small>请核对上方「开仓 / 平仓时间」勾选对应记录（同一单有加减仓拆分可多选合并）。</small>
          </template>
          <template v-else-if="liveMatch">
            <strong class="okx-pnl-status">
              持仓中<template v-if="Number.isFinite(liveMatch.upl)">（当前浮盈 <span :class="pnlTone(liveMatch.upl)">{{ formatSignedPnl(liveMatch.upl, liveMatch.ccy || 'USDT') }}</span>）</template>
            </strong>
            <small>OKX 平仓并同步后自动带入最终净盈亏；也可先点「先存复盘」记录过程。</small>
          </template>
          <template v-else>
            <strong class="okx-pnl-status">暂未同步到 OKX 平仓记录</strong>
            <small>若刚在 OKX 平仓，点右上角「同步 OKX 历史」自动带入，无需手动填写。</small>
          </template>
        </div>
      </div>
      <div
        v-else-if="showPnlSection"
        :class="unified ? 'archive-pnl-grid' : 'archive-pnl-stack'"
      >
        <div class="field">
          <span>从 OKX 仓位历史带入（选填）</span>
          <el-select
            v-if="options.length || form.positionId"
            :model-value="form.positionId"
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
          <small v-if="form.positionId && !validLink">原关联仓位已变化或不可用，保留原金额，请核对或解除关联。</small>
          <small v-else-if="options.length">同标的、同方向，相差不超过 24 小时，USD / USDT 等值带入。</small>
          <small v-else>暂未匹配到 OKX 仓位，可直接手填净盈亏，或导入仓位 CSV 后再关联。</small>
        </div>
        <div class="field">
          <span>最终实际净盈亏（USD，选填）</span>
          <input
            v-model.number="form.actualPnl"
            :readonly="Boolean(form.positionId)"
            type="number"
            step="any"
            placeholder="含手续费，亏损填负数"
          >
          <small>亏损填负数，盈利填正数，持平填 0。</small>
          <small
            v-if="lockedPnl !== null"
            class="archive-locked-hint"
          >
            {{ lockedPnlLabel }}；请填写含此前减仓在内的整笔合计净盈亏。
            <el-button
              v-if="!form.positionId"
              link
              type="primary"
              size="small"
              @click="form.actualPnl = lockedPnl"
            >
              带入已锁定金额
            </el-button>
          </small>
        </div>
      </div>

      <!-- Unified Bias Tags -->
      <BiasTagPicker
        v-if="unified"
        :key="pickerKey"
        v-model="form.biasTags"
        :initial-tags="initial.biasTags"
        :auto-open="expandBiasTags"
        :badge-text="biasBadgeText"
      />

      <!-- Unified collapsible review notes + exit details -->
      <details
        v-if="unified"
        class="archive-more"
        :open="hasExtraInitial"
      >
        <summary>更多复盘与退出细节（选填：判断验证、教训、退出方式）</summary>
        <div class="archive-more-body">
          <label class="field">
            <span>哪个判断被验证或推翻？（选填）</span>
            <textarea
              v-model="form.evidence"
              rows="2"
              maxlength="400"
              placeholder="例如：突破后没有站稳，原入场依据失效"
            />
          </label>
          <label class="field">
            <span>再遇到这种情况，我会怎么做？（选填）</span>
            <textarea
              v-model="form.lesson"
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
                  v-model="form.method"
                  @change="form.firstPercent = ''"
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
                <select v-model="form.motive">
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
                v-model.number="form.firstPercent"
                type="number"
                inputmode="decimal"
                min="0.01"
                max="99.99"
                step="0.01"
                placeholder="例如 60"
              >
              <small aria-live="polite">{{ splitText(form.method, form.firstPercent) || ('剩余仓位按' + split[1] + '计算，比例不清楚可留空。') }}</small>
            </label>
            <label class="field">
              <span>退出备注（选填）</span>
              <input
                v-model="form.note"
                maxlength="400"
                placeholder="例如：止盈 40%，剩余保本止损"
              >
            </label>
          </template>
        </div>
      </details>

      <!-- Archived exit-only correction fields (shared state) -->
      <template v-else-if="showExit && !amountsOnly">
        <label class="field">
          <span>实际退出方式（选填）</span>
          <select
            v-model="form.method"
            @change="form.firstPercent = ''"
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
          v-if="split"
          class="field"
        >
          <span>{{ split[0] }}占整笔仓位的比例（%，选填）</span>
          <input
            v-model.number="form.firstPercent"
            type="number"
            inputmode="decimal"
            min="0.01"
            max="99.99"
            step="0.01"
            placeholder="例如 60"
          >
          <small aria-live="polite">{{ splitText(form.method, form.firstPercent) || ('剩余仓位按' + split[1] + '计算，比例不清楚可留空。') }}</small>
        </label>
        <label class="field">
          <span>主要退出原因（选填）</span>
          <select v-model="form.motive">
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
        <details :open="Boolean(initial.note) || form.method === 'other' || form.motive === 'other'">
          <summary>退出备注（选填）</summary>
          <label class="field">
            <input
              v-model="form.note"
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
          {{ unified ? '完成复盘并归档' : editing ? '保存更正' : '确认归档' }}
        </el-button>
      </div>
    </form>
  </el-dialog>
</template>

<script setup>
import { computed, reactive, ref } from 'vue';
import { ElButton, ElDialog, ElMessage, ElOption, ElSelect, ElTag } from 'element-plus';
import BiasTagPicker from './BiasTagPicker.vue';
import { confirmCancel, confirmSave } from '../composables/journalDialogs';
import { exitMethods, exitMotives, legacyExitMethod, previousExitMethods, splitMethods, splitText } from '../composables/exitReview.mjs';
import { canRecordExit, lossBudget } from '../composables/reconciliationReturns.mjs';
import { executionChoices } from '../composables/journalDrafts.mjs';
import { displayTime, outcomes } from '../composables/decisionFields.mjs';
import { readBiasTags } from '../composables/reviewBiases.mjs';
import { mindsetSummary } from '../composables/mindset.mjs';
import { okxLive } from '../composables/okxLive.mjs';
import { findLivePositionForTrade } from '../composables/okxSync.mjs';
import { linkedPositionIds, sumPositionNets } from '../composables/positionMatches.mjs';

const emptyFields = () => ({
  execution: '',
  evidence: '',
  lesson: '',
  biasTags: [],
  riskAtStop: '',
  method: '',
  firstPercent: '',
  motive: '',
  note: '',
  actualPnl: '',
  positionId: '',
  positionIds: [],
});

const visible = ref(false);
const unified = ref(false);
const editing = ref(false);
const amountsOnly = ref(false);
const saving = ref(false);
const asset = ref('');
const planHint = ref('');
const lockedPnl = ref(null);
const showExit = ref(false);
const wasExecuted = ref(false);
const legacyOutcome = ref('');
const oldMethod = ref('');
const previousMethod = ref('');
const pickerKey = ref(0);
const options = ref([]);
const error = ref('');
const currentTrade = ref(null);

const form = reactive(emptyFields());
const initial = reactive(emptyFields());
let manualAmount = '';
let save = null;
let refreshMatchesFn = null;

const okxPnlMode = computed(() => Boolean(okxLive.configured));
const selectedOptions = computed(() => {
  const ids = form.positionIds.length ? form.positionIds : (form.positionId ? [form.positionId] : []);
  const byId = new Map(options.value.map(item => [item.id, item]));
  return ids.map(id => byId.get(id)).filter(Boolean);
});
const selectedCombinedNet = computed(() => (
  selectedOptions.value.length === 1
    ? selectedOptions.value[0].net
    : sumPositionNets(selectedOptions.value)
));
function formatOptionBreakdown(item) {
  if (!item) return '';
  const parts = [];
  if (Number.isFinite(item.gross)) parts.push(`平仓盈亏 ${formatSignedPnl(item.gross, '')}`.trim());
  if (Number.isFinite(item.fee) && item.fee !== 0) parts.push(`手续费 ${formatSignedPnl(item.fee, '')}`.trim());
  if (Number.isFinite(item.funding) && item.funding !== 0) parts.push(`资金费 ${formatSignedPnl(item.funding, '')}`.trim());
  if (Number.isFinite(item.liquidation) && item.liquidation !== 0) parts.push(`清算费 ${formatSignedPnl(item.liquidation, '')}`.trim());
  if (Number.isFinite(item.openAvgPx) && Number.isFinite(item.closeAvgPx)) {
    parts.push(`均价 ${fmtPx(item.openAvgPx)} → ${fmtPx(item.closeAvgPx)}`);
  }
  return parts.join(' · ');
}
const selectedOptionBreakdown = computed(() => (
  selectedOptions.value.length === 1 ? formatOptionBreakdown(selectedOptions.value[0]) : ''
));
const hasNumericActualPnl = computed(() => form.actualPnl !== '' && form.actualPnl !== null && Number.isFinite(Number(form.actualPnl)));
const liveMatch = computed(() => (
  okxPnlMode.value && currentTrade.value
    ? findLivePositionForTrade(currentTrade.value, okxLive.livePositions)
    : null
));

function fmtAmount(value, digits = 2) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: digits }) : '';
}

function fmtPx(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  const digits = n >= 1000 ? 2 : n >= 1 ? 4 : 6;
  return n.toLocaleString('en-US', { maximumFractionDigits: digits });
}

const archiveContext = computed(() => {
  const trade = currentTrade.value;
  if (!trade) return null;
  const check = trade.psychology?.decisionCheck || {};
  const live = liveMatch.value;
  const ccy = live?.ccy || 'USDT';
  const margin = live?.margin ?? (Number(check.investment) > 0 ? Number(check.investment) : null);
  const lever = live?.lever ?? (Number(check.leverage) > 0 ? Number(check.leverage) : null);
  const notional = live?.notionalUsd ?? (margin !== null ? margin * (lever || 1) : null);
  const metrics = [];
  if (margin !== null) {
    const showNotional = notional !== null && Math.abs(notional - margin) > 0.05;
    metrics.push({
      label: '保证金 / 仓位',
      value: `${fmtAmount(margin, 2)} ${ccy}${lever ? ` · ${lever}×` : ''}${showNotional ? `（名义 ${fmtAmount(notional, 2)}）` : ''}`,
    });
  } else if (lever) {
    metrics.push({ label: '杠杆', value: `${lever}×` });
  }
  const entryPx = live?.avgPx ?? (Number(check.entryPrice) > 0 ? Number(check.entryPrice) : null);
  const markPx = live?.markPx ?? null;
  if (entryPx !== null) {
    metrics.push({
      label: markPx !== null ? '开仓价 / 现价' : '入场价',
      value: `${fmtPx(entryPx)}${markPx !== null ? ` → ${fmtPx(markPx)}` : ''}`,
    });
  }
  const openedRaw = live?.cTime || check.executedAt || trade.psychology?.recordedAt || trade.createdAt;
  if (openedRaw) {
    metrics.push({ label: '开仓时间', value: displayTime(openedRaw) });
  }
  const slList = live ? (live.slPrices?.length ? live.slPrices : (live.slTriggerPx != null ? [live.slTriggerPx] : [])) : [];
  const tpList = live ? (live.tpPrices?.length ? live.tpPrices : (live.tpTriggerPx != null ? [live.tpTriggerPx] : [])) : [];
  const slText = live ? slList.map(fmtPx).filter(Boolean).join(' / ') : String(check.plan?.stop || '').trim();
  const tpText = live ? tpList.map(fmtPx).filter(Boolean).join(' / ') : String(check.plan?.takeProfit || '').trim();
  const exitParts = [];
  if (slText) exitParts.push(`SL ${slText}`);
  else if (live) exitParts.push('SL 未挂单');
  if (tpText) exitParts.push(`TP ${tpText}`);
  if (exitParts.length) {
    metrics.push({ label: '止损 / 止盈', value: exitParts.join(' · ') });
  }
  const mindset = mindsetSummary(check.mindset);
  const judgment = String(check.judgment || '').trim();
  if (!metrics.length && !mindset.length && !judgment) return null;
  return { metrics, mindset, judgment };
});

const split = computed(() => splitMethods[form.method]);
const validLink = computed(() => {
  const ids = form.positionIds.length ? form.positionIds : (form.positionId ? [form.positionId] : []);
  if (!ids.length) return false;
  if (selectedOptions.value.length !== ids.length) return false;
  return Number.isFinite(Number(form.actualPnl)) && Math.abs(selectedCombinedNet.value - Number(form.actualPnl)) <= 1e-4;
});
const availableExecutionChoices = computed(() => Object.fromEntries(
  Object.entries(executionChoices).filter(([key]) => !wasExecuted.value || key !== 'skipped'),
));
const canShowExit = computed(() => form.execution !== 'skipped' && form.execution !== 'noTrade');
const showPnlSection = computed(() => (unified.value ? canShowExit.value : showExit.value));
const executionOutcome = computed(() => executionChoices[form.execution]?.[1] || '');
const expandBiasTags = computed(() => executionOutcome.value === 'deviated' || executionOutcome.value === 'executed' || form.biasTags.length > 0);
const biasBadgeText = computed(() => (
  executionOutcome.value === 'followed'
    ? '按计划可留空（选填）'
    : executionOutcome.value === 'deviated'
      ? '建议记录偏离原因（选填）'
      : '选填，无偏差可留空'
));
const lockedPnlLabel = computed(() => {
  if (lockedPnl.value === null) return '';
  const abs = Math.abs(lockedPnl.value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  if (lockedPnl.value < 0) return `减仓已锁亏 −${abs} USDT`;
  if (lockedPnl.value > 0) return `减仓已锁盈 +${abs} USDT`;
  return '减仓已保本 0 USDT';
});
const hasExtraInitial = computed(() => Boolean(initial.evidence || initial.lesson || initial.method || initial.motive || initial.note));
const dialogTitle = computed(() => (unified.value ? '复盘' : amountsOnly.value ? '更正盈亏' : editing.value ? '更正退出结果' : '归档复盘'));
const subtitleText = computed(() => {
  if (unified.value) return '一步完成复盘与归档，归档后移至「决策对账」并计入统计。';
  return editing.value ? '保存后继续归档。' : '归档后可在「决策对账」查看。';
});

function formatSignedPnl(value, currency = 'USDT') {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  const suffix = currency ? ` ${currency}` : '';
  return `${sign}${Math.abs(n).toFixed(2)}${suffix}`;
}

function pnlTone(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return '';
  return n > 0 ? 'positive' : 'negative';
}

function formatOpenedTime(ts) {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function buildOptions(matches = []) {
  return matches.map(item => {
    const openText = formatOpenedTime(item.opened);
    const closeText = item.updated ? formatOpenedTime(item.updated) : '';
    const pnlText = formatSignedPnl(item.net, item.currency);
    const sourceTag = item.source === 'okx-api' ? 'API' : 'CSV';
    const timeRange = closeText ? `开 ${openText} | 平 ${closeText}` : `开 ${openText}`;
    return {
      ...item,
      label: `${timeRange} · ${pnlText} · ${item.asset} ${item.direction} (${sourceTag})`,
    };
  });
}

function choose(id) {
  if (!form.positionId) manualAmount = form.actualPnl;
  form.positionId = id || '';
  form.positionIds = id ? [id] : [];
  form.actualPnl = options.value.find(item => item.id === id)?.net ?? manualAmount;
}

function chooseMultiple(ids) {
  const clean = Array.isArray(ids) ? [...new Set(ids.filter(Boolean))] : [];
  if (!form.positionIds.length) manualAmount = form.actualPnl;
  form.positionIds = clean;
  form.positionId = clean[0] || '';
  if (!clean.length) {
    form.actualPnl = okxPnlMode.value ? '' : manualAmount;
    return;
  }
  const byId = new Map(options.value.map(item => [item.id, item]));
  const picked = clean.map(id => byId.get(id)).filter(Boolean);
  form.actualPnl = picked.length === 1 ? picked[0].net : sumPositionNets(picked);
}

async function syncOkxHistory() {
  try {
    await okxLive.syncNow({ pages: 2 });
    if (typeof refreshMatchesFn === 'function') {
      options.value = buildOptions(refreshMatchesFn());
      if (!form.positionIds.length && options.value.length) {
        if (options.value.length === 1 || options.value[0]?.exactPosId) {
          const picked = options.value[0];
          form.positionIds = [picked.id];
          form.positionId = picked.id;
          form.actualPnl = picked.net;
          ElMessage.success(`已自动带入 OKX 平仓盈亏 ${formatSignedPnl(picked.net, picked.currency)}`);
        } else {
          ElMessage.success(`已同步 OKX，匹配到 ${options.value.length} 笔平仓记录，请在下拉中勾选`);
        }
      } else if (options.value.length) {
        ElMessage.success('已刷新 OKX 平仓记录');
      } else {
        ElMessage.info('已同步 OKX，暂未找到该笔的已平仓记录');
      }
    }
  } catch (err) {
    ElMessage.error(err?.message || '同步 OKX 历史失败');
  }
}

function open(trade, onSave, { correctAmounts = false, matches = [], getMatches = null, draft = null, realizedPnl = null, suggestedPositionId = '' } = {}) {
  const { exitReview, processReview = {}, decisionCheck = {} } = trade.psychology;
  const isArchived = Boolean(processReview.archivedAt);
  currentTrade.value = trade;
  refreshMatchesFn = typeof getMatches === 'function' ? getMatches : null;
  asset.value = [trade.asset, trade.direction].filter(Boolean).join(' · ');
  const sl = decisionCheck.plan?.riskAtStop;
  planHint.value = sl ? `计划 SL 预计亏 ${sl}` : '';
  lockedPnl.value = Number.isFinite(realizedPnl) ? realizedPnl : null;
  unified.value = !isArchived && !correctAmounts;
  editing.value = isArchived;
  amountsOnly.value = correctAmounts;
  showExit.value = canRecordExit(trade);
  wasExecuted.value = trade.psychology.stage === 'after' || Boolean(decisionCheck.executedAt) || trade.status === 'open' || trade.status === 'closed';

  const savedChoice = draft?.execution || processReview.execution || ({ executed: 'unplanned', noTrade: 'skipped' })[processReview.outcome] || '';
  legacyOutcome.value = !savedChoice && processReview.outcome && Object.hasOwn(outcomes, processReview.outcome) ? processReview.outcome : '';
  const tags = readBiasTags(draft?.biasTags ?? processReview.biasTags);
  const existingIds = linkedPositionIds(processReview);
  const snap = {
    execution: savedChoice || legacyOutcome.value || '',
    evidence: draft?.evidence ?? processReview.evidence ?? '',
    lesson: draft?.lesson ?? processReview.lesson ?? '',
    biasTags: [...tags],
    riskAtStop: correctAmounts ? (lossBudget(trade.psychology) ?? '') : '',
    method: exitReview?.method || '',
    firstPercent: exitReview?.firstPercent ?? '',
    motive: exitReview?.motive || '',
    note: exitReview?.note || '',
    positionId: existingIds[0] || '',
    positionIds: [...existingIds],
    actualPnl: processReview.actualPnl ?? '',
  };
  Object.assign(initial, snap, { biasTags: [...tags], positionIds: [...existingIds] });
  Object.assign(form, snap, { biasTags: [...tags], positionIds: [...existingIds] });

  oldMethod.value = Object.hasOwn(previousExitMethods, snap.method) ? snap.method : '';
  previousMethod.value = legacyExitMethod(trade);
  options.value = buildOptions(matches);
  if (!form.positionIds.length && options.value.length) {
    const picked = suggestedPositionId
      ? options.value.find(item => item.id === suggestedPositionId)
      : (okxPnlMode.value && (options.value.length === 1 || options.value[0]?.exactPosId) ? options.value[0] : null);
    if (picked) {
      form.positionId = picked.id;
      form.positionIds = [picked.id];
      form.actualPnl = picked.net;
      if (!isArchived) {
        initial.positionId = picked.id;
        initial.positionIds = [picked.id];
        initial.actualPnl = picked.net;
      }
    }
  }
  manualAmount = snap.actualPnl;
  pickerKey.value++;
  error.value = '';
  save = onSave;
  visible.value = true;
}

const riskAmount = () => (form.riskAtStop === '' ? null : Math.abs(form.riskAtStop));
const riskChanged = () => amountsOnly.value && riskAmount() !== (initial.riskAtStop === '' ? null : initial.riskAtStop);
const exitChanged = () => !amountsOnly.value && (
  form.method !== initial.method ||
  form.firstPercent !== initial.firstPercent ||
  form.motive !== initial.motive ||
  form.note.trim() !== initial.note.trim()
);
const reviewChanged = () => unified.value && (
  form.execution !== initial.execution ||
  form.evidence.trim() !== initial.evidence.trim() ||
  form.lesson.trim() !== initial.lesson.trim() ||
  JSON.stringify(form.biasTags) !== JSON.stringify(initial.biasTags)
);
const positionsChanged = () => JSON.stringify(form.positionIds) !== JSON.stringify(initial.positionIds);
const hasChanges = () => positionsChanged() || riskChanged() || form.actualPnl !== initial.actualPnl || exitChanged() || reviewChanged();

function correctionMessage() {
  const usd = value => (Number.isFinite(value) ? `${value} USD` : '未填');
  const changes = [];
  if (positionsChanged()) changes.push(form.positionIds.length ? '更新 OKX 关联' : '解除 OKX 关联');
  if (riskChanged()) changes.push(`SL 预计亏损 ${usd(initial.riskAtStop)} → ${usd(riskAmount())}`);
  if (form.actualPnl !== initial.actualPnl) changes.push(`最终净盈亏 ${usd(initial.actualPnl)} → ${usd(form.actualPnl)}`);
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
  if (unified.value && !form.execution) {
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
        execution: form.execution,
        evidence: form.evidence,
        lesson: form.lesson,
        biasTags: [...form.biasTags],
        ...(canShowExit.value ? {
          method: form.method,
          firstPercent: form.firstPercent,
          motive: form.motive,
          note: form.note,
          actualPnl: form.actualPnl,
          positionId: form.positionIds[0] || undefined,
          positionIds: [...form.positionIds],
        } : {}),
      };
      error.value = await save(fields);
      if (!error.value) visible.value = false;
      return;
    }
    const fields = amountsOnly.value ? {
      actualPnl: form.actualPnl,
      ...(riskChanged() && { correctedRiskAtStop: riskAmount() }),
    } : {
      method: form.method,
      firstPercent: form.firstPercent,
      motive: form.motive,
      note: form.note,
      actualPnl: form.actualPnl,
    };
    fields.positionId = form.positionIds[0] || undefined;
    fields.positionIds = [...form.positionIds];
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
.archive-context-box {
  display: grid;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--paper);
  border: 1px solid var(--line);
}
.archive-context-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: 6px 12px;
  margin: 0;
}
.archive-context-grid dt {
  font-size: 11.5px;
  color: var(--muted);
}
.archive-context-grid dd {
  margin: 2px 0 0;
  font-size: 13px;
  font-weight: 650;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.archive-context-mindset {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.archive-context-chip {
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--line);
  font-size: 12px;
  color: var(--ink);
}
.archive-context-note {
  font-size: 12.5px;
  color: var(--ink);
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.archive-pnl-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}
.archive-pnl-stack { display: grid; gap: 14px; }
.okx-pnl-box {
  display: grid;
  gap: 8px;
  padding: 11px 13px;
  border-radius: 10px;
  background: var(--el-fill-color-lighter);
  border: 1px solid var(--el-border-color-lighter);
}
.okx-pnl-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  font-weight: 650;
  color: var(--ink);
}
.okx-pnl-picker :deep(.el-select) {
  width: 100%;
}
.okx-pnl-picker-hint {
  display: block;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--muted);
}
.okx-pnl-value-row {
  display: grid;
  gap: 3px;
}
.okx-pnl-amount {
  font-size: 18px;
  font-variant-numeric: tabular-nums;
}
.okx-pnl-status {
  font-size: 14px;
  color: var(--ink);
}
.okx-pnl-value-row small {
  font-size: 12px;
  color: var(--muted);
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
