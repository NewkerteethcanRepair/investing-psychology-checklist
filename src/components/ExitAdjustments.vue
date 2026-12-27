<template>
  <el-dialog
    v-model="visible"
    title="止盈止损调整"
    width="min(640px, calc(100% - 24px))"
    top="6vh"
    :close-on-click-modal="false"
    :before-close="cancel"
    append-to-body
  >
    <el-form
      id="exit-adjustment-editor"
      label-position="top"
      class="adjustment-form"
      @submit.prevent="submit"
    >
      <p
        v-if="draftMessage"
        role="status"
      >
        {{ draftMessage }}
        <el-button
          text
          :disabled="saving"
          @click="discardDraft"
        >
          放弃草稿
        </el-button>
      </p>
      <el-form-item label="持仓期间是否调整？">
        <el-radio-group
          v-model="status"
          aria-label="持仓期间是否调整止盈止损"
          @change="startAdjustments"
        >
          <el-radio value="none">
            未调整
          </el-radio>
          <el-radio value="changed">
            有调整
          </el-radio>
        </el-radio-group>
      </el-form-item>
      <template v-if="status === 'changed'">
        <ol class="adjustment-list">
          <li
            v-for="(item, index) in items"
            :key="item.key"
          >
            <div class="adjustment-row-head">
              <strong>第 {{ index + 1 }} 次</strong>
              <el-button
                type="danger"
                text
                :aria-label="'删除第 ' + (index + 1) + ' 次调整'"
                @click="removeItem(item.key, index)"
              >
                删除
              </el-button>
            </div>
            <div class="adjustment-row-fields">
              <el-form-item label="调整了什么">
                <el-select
                  v-model="item.targets"
                  multiple
                  placeholder="可同时选择止盈、止损"
                >
                  <el-option
                    v-for="(label, value) in adjustmentTargets"
                    :key="value"
                    :label="label"
                    :value="value"
                  />
                </el-select>
              </el-form-item>
              <el-form-item label="调整原因">
                <el-select
                  v-model="item.reason"
                  placeholder="选择原因"
                >
                  <el-option
                    v-for="(label, value) in adjustmentReasons"
                    :key="value"
                    :label="label"
                    :value="value"
                  />
                </el-select>
              </el-form-item>
              <el-form-item
                class="adjustment-time"
                label="调整时间（决定与加减仓记录的先后覆盖顺序）"
              >
                <div class="adjustment-time-controls">
                  <el-date-picker
                    :model-value="dateValue(item.at)"
                    type="datetime"
                    format="YYYY-MM-DD HH:mm:ss"
                    placeholder="选择调整时间"
                    :clearable="false"
                    @update:model-value="setItemTime(item, $event)"
                  />
                  <el-button
                    link
                    type="primary"
                    size="small"
                    @click="setItemNow(item)"
                  >
                    设为当前时间
                  </el-button>
                </div>
                <el-alert
                  v-if="isOverriddenByPosition(item)"
                  class="adjustment-time-warning"
                  type="warning"
                  show-icon
                  :closable="false"
                  :title="`此调整时间早于${latestPosition.label}，保存后仍会被该加减仓记录覆盖。若本次调整在加减仓之后，请点击上方「设为当前时间」。`"
                />
              </el-form-item>
              <div
                v-for="target in item.targets"
                :key="target"
                class="adjustment-levels"
              >
                <el-form-item :label="adjustmentTargets[target] + '原位（选填）'">
                  <el-input
                    v-model="item.changes[target].from"
                    maxlength="80"
                    placeholder="价格或条件"
                  />
                </el-form-item>
                <el-form-item :label="adjustmentTargets[target] + '新位（选填）'">
                  <el-input
                    v-model="item.changes[target].to"
                    maxlength="80"
                    placeholder="价格或条件"
                  />
                </el-form-item>
                <el-form-item
                  v-if="target === 'stop'"
                  class="adjustment-stop-outcome"
                  label="触及新止损位时（填 0 表示已保本）"
                >
                  <div class="stop-outcome-controls">
                    <el-radio-group
                      v-model="item.changes.stop.mode"
                      size="small"
                    >
                      <el-radio-button value="loss">
                        预计亏损
                      </el-radio-button>
                      <el-radio-button value="locked">
                        移动锁盈 (+)
                      </el-radio-button>
                    </el-radio-group>
                    <el-input
                      v-model="item.changes.stop.amount"
                      maxlength="80"
                      :placeholder="item.changes.stop.mode === 'locked' ? '如 24 USDT（保底盈利，填 0 为保本）' : '如 50 USDT（填 0 为保本；留空按新点位估算）'"
                    />
                  </div>
                  <div
                    v-if="isBreakevenAmount(item.changes.stop.amount)"
                    class="stop-estimate-hint stop-estimate-hint--gain"
                  >
                    <span>已识别为保本（0 USDT，触及止损不亏不赚）</span>
                  </div>
                  <div
                    v-if="stopEstimate(item.changes.stop.to) !== null"
                    class="stop-estimate-hint"
                    :class="stopEstimate(item.changes.stop.to) >= 0 ? 'stop-estimate-hint--gain' : ''"
                  >
                    <span>{{ stopEstimateLabel(stopEstimate(item.changes.stop.to)) }}</span>
                    <el-button
                      link
                      type="primary"
                      size="small"
                      @click="applyStopEstimate(item.changes.stop)"
                    >
                      填入估算
                    </el-button>
                  </div>
                </el-form-item>
                <el-form-item
                  v-else
                  label="整仓 TP 预计盈利（选填）"
                >
                  <el-input
                    v-model="item.changes[target].amount"
                    maxlength="80"
                    placeholder="改点位后留空需重算"
                  />
                </el-form-item>
              </div>
              <el-form-item
                class="adjustment-note"
                label="备注（选填）"
              >
                <el-input
                  v-model="item.note"
                  maxlength="400"
                  placeholder="例如 跌破昨低"
                />
              </el-form-item>
            </div>
          </li>
        </ol>
        <el-button
          class="add-adjustment"
          plain
          @click="addItem()"
        >
          再记一次调整
        </el-button>
      </template>
      <p
        v-if="error"
        class="adjustment-error"
        role="alert"
      >
        {{ error }}
      </p>
      <div class="adjustment-footer">
        <el-button
          :disabled="saving"
          @click="cancel()"
        >
          关闭
        </el-button>
        <el-button
          type="primary"
          native-type="submit"
          :loading="saving"
        >
          保存调整记录
        </el-button>
      </div>
    </el-form>
  </el-dialog>
</template>

<script setup>
import { ref, watch } from 'vue';
import { adjustmentReasons, adjustmentTargets, targetsForAdjustment } from '../composables/exitAdjustments';
import { confirmDeletion } from '../composables/journalDialogs';
import { readSignedStopPnl } from '../composables/reconciliationReturns.mjs';
import { computeStopPnl } from '../composables/entrySizing.mjs';

const visible = ref(false);
const status = ref('');
const items = ref([]);
const error = ref('');
const saving = ref(false);
const position = ref(null);
const latestPosition = ref(null);
let nextKey = 0;
let save;
let context;
const draftMessage = ref('');
watch([items, status], () => {
  if (!visible.value || !context) return;
  draftMessage.value = context.write({status: status.value, items: items.value}) ? '草稿已存到本机' : '未缓存';
}, {deep: true, flush: 'sync'});

function dateValue(iso) {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? new Date(ts) : null;
}

function setItemTime(item, val) {
  item.at = val instanceof Date && Number.isFinite(val.getTime()) ? val.toISOString() : '';
}

function setItemNow(item) {
  item.at = new Date().toISOString();
}

function isOverriddenByPosition(item) {
  if (!latestPosition.value) return false;
  return (Date.parse(item.at) || 0) <= latestPosition.value.at;
}

function isBreakevenAmount(raw) {
  const text = String(raw || '').trim();
  return Boolean(text) && readSignedStopPnl(text) === 0;
}

function parseStopEditorState(change = {}) {
  const raw = String(change.amount || '').trim();
  if (change.mode === 'breakeven') {
    return { mode: 'locked', amount: '0 USDT' };
  }
  if (['loss', 'locked'].includes(change.mode)) {
    return { mode: change.mode, amount: raw };
  }
  if (!raw) return { mode: 'loss', amount: '' };
  const signed = readSignedStopPnl(raw);
  if (signed === 0) return { mode: 'locked', amount: raw };
  if (signed > 0) {
    return {
      mode: 'locked',
      amount: raw.replace(/^(?:约|≈|~)?\s*(?:锁盈|锁定盈利|保底盈利|止盈|盈利)?\s*\+\s*/, ''),
    };
  }
  return { mode: 'loss', amount: raw };
}

function formatStopAmountForSave(change = {}) {
  const mode = change.mode || 'loss';
  const raw = String(change.amount || '').trim();
  if (!raw) return '';
  if (readSignedStopPnl(raw) === 0) return '0 USDT';
  const cleaned = raw.replace(/^[+-]\s*/, '');
  if (!cleaned) return '';
  return mode === 'locked' ? `+${cleaned}` : cleaned;
}

function stopEstimate(stopTo) {
  if (!position.value || !String(stopTo || '').trim()) return null;
  return computeStopPnl({ ...position.value, stop: stopTo });
}

function stopEstimateLabel(value) {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (value > 0) return `按当前仓位估算：移动锁盈 +${abs} USDT（留空将自动按此估算）`;
  if (value === 0) return '按当前仓位估算：已保本 0.00 USDT';
  return `按当前仓位估算：预计亏损 ${abs} USDT（留空将自动按此估算）`;
}

function applyStopEstimate(stopChange) {
  const value = stopEstimate(stopChange.to);
  if (!Number.isFinite(value)) return;
  const formatted = Number(Math.abs(value).toFixed(2)) + ' USDT';
  if (value > 0) {
    stopChange.mode = 'locked';
    stopChange.amount = formatted;
  } else if (value === 0) {
    stopChange.mode = 'locked';
    stopChange.amount = '0 USDT';
  } else {
    stopChange.mode = 'loss';
    stopChange.amount = formatted;
  }
}

function draftItem(item = {}) {
  return {
    key: ++nextKey,
    at: item.at,
    targets: [...targetsForAdjustment(item)],
    reason: item.reason || '',
    note: item.note || '',
    changes: Object.fromEntries(Object.keys(adjustmentTargets).map(target => {
      const source = item.changes?.[target] || {};
      if (target === 'stop') {
        const stopState = parseStopEditorState(source);
        return [target, { from: source.from || '', to: source.to || '', ...stopState }];
      }
      return [target, { from: source.from || '', to: source.to || '', amount: source.amount || '' }];
    })),
  };
}

async function discardDraft() {
  if (!(await confirmDeletion('放弃未保存的调整？', '放弃草稿'))) return;
  context.write(null);
  visible.value = false;
}

function open(original, onSave, options) {
  context = options;
  position.value = options?.position || null;
  latestPosition.value = options?.latestPosition || null;
  const record = options.draft || original;
  draftMessage.value = options.draft ? '已恢复本机草稿' : '';
  status.value = record?.status || '';
  items.value = (record?.items || []).map(draftItem);
  error.value = '';
  save = onSave;
  visible.value = true;
}

function addItem() {
  const item = draftItem({at: new Date().toISOString()});
  const plan = context.getPlan(items.value);
  for (const target of Object.keys(adjustmentTargets)) {
    item.changes[target].from = String(plan[target] ?? '').slice(0, 80);
  }
  items.value.push(item);
}

function startAdjustments() {
  if (status.value === 'changed' && !items.value.length) addItem();
}

async function removeItem(key, index) {
  if (await confirmDeletion(`删除第 ${index + 1} 次止盈止损调整？保存后会应用这次删除。`)) {
    items.value = items.value.filter(item => item.key !== key);
  }
}

function cancel(done) {
  if (saving.value) return;
  if (typeof done === 'function') done();
  else visible.value = false;
}

async function submit() {
  if (!visible.value || saving.value) return;
  if (!status.value) {
    error.value = '请选择是否调整过止盈止损。';
    return;
  }
  if (status.value === 'changed' && (!items.value.length || items.value.some(item => !item.targets.length || !item.reason))) {
    error.value = '请至少记录一次调整，并为每次填写调整项目和原因。';
    return;
  }
  if (status.value === 'changed') {
    for (const item of items.value) {
      if (!item.targets.includes('stop')) continue;
      const stopChange = item.changes.stop;
      const rawAmount = String(stopChange.amount || '').trim();
      if (stopChange.mode === 'locked' && !rawAmount && stopEstimate(stopChange.to) === null) {
        error.value = '选择「移动锁盈 (+)」时请填写锁定的保底盈利金额（填 0 表示保本），或填写新止损位以便自动估算。';
        return;
      }
      if (rawAmount && readSignedStopPnl(rawAmount) === null) {
        error.value = '止损预计盈亏格式无法识别，请填写有效数字（如 24 或 24 USDT，填 0 表示保本）。';
        return;
      }
    }
  }
  error.value = '';
  saving.value = true;
  try {
    if (status.value === 'none' && items.value.length &&
      !(await confirmDeletion('保存为「未调整」会清除这笔决策已有的调整记录。', '清除调整记录'))) return;
    const entries = status.value === 'changed' ? items.value.map(({at, targets, reason, note, changes}) => ({
      at: at || null,
      targets: [...targets],
      reason,
      note: note.trim(),
      changes: Object.fromEntries(targets.map(target => [
        target,
        {
          from: changes[target].from.trim(),
          to: changes[target].to.trim(),
          amount: target === 'stop' ? formatStopAmountForSave(changes[target]) : changes[target].amount.trim(),
        },
      ])),
    })) : [];
    error.value = await save({status: status.value, items: entries});
    if (!error.value) {
      context.write(null);
      visible.value = false;
    }
  } finally {
    saving.value = false;
  }
}

defineExpose({ open });
</script>

<style scoped>
.adjustment-form > :deep(.el-form-item) { margin-bottom: 12px; }
.adjustment-list { display: grid; gap: 10px; padding: 0; margin: 0 0 12px; list-style: none; }
.adjustment-list > li { border: 1px solid var(--line); border-radius: 9px; padding: 10px 12px; }
.adjustment-row-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
.adjustment-row-fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr); gap: 10px; }
.adjustment-row-fields :deep(.el-form-item) { margin-bottom: 0; }
.adjustment-row-fields :deep(.el-form-item__label) { margin-bottom: 4px; }
.adjustment-time { grid-column: 1 / -1; }
.adjustment-time-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; width: 100%; }
.adjustment-time-warning { margin-top: 6px; }
.adjustment-levels { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.adjustment-stop-outcome { grid-column: 1 / -1; }
.stop-outcome-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; width: 100%; }
.stop-outcome-controls :deep(.el-input) { flex: 1 1 180px; }
.stop-estimate-hint { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 4px; font-size: 12px; color: var(--muted); line-height: 1.4; }
.stop-estimate-hint--gain { color: var(--green-dark, #14533c); }
.adjustment-note { grid-column: 1 / -1; }
.adjustment-footer { display: flex; justify-content: flex-end; margin-top: 16px; }
.adjustment-error { color: var(--red); margin-bottom: 0; }
</style>
