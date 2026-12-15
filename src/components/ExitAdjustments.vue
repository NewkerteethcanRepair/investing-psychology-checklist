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
                <el-form-item :label="target === 'stop' ? '整仓 SL 预计亏损（选填）' : '整仓 TP 预计盈利（选填）'">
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

const visible = ref(false);
const status = ref('');
const items = ref([]);
const error = ref('');
const saving = ref(false);
let nextKey = 0;
let save;
let context;
const draftMessage = ref('');
watch([items, status], () => {
  if (!visible.value || !context) return;
  draftMessage.value = context.write({status: status.value, items: items.value}) ? '草稿已存到本机' : '未缓存';
}, {deep: true, flush: 'sync'});

function draftItem(item = {}) {
  return {
    key: ++nextKey,
    at: item.at,
    targets: [...targetsForAdjustment(item)],
    reason: item.reason || '',
    note: item.note || '',
    changes: Object.fromEntries(Object.keys(adjustmentTargets).map(target => [
      target,
      {from: item.changes?.[target]?.from || '', to: item.changes?.[target]?.to || '', amount: item.changes?.[target]?.amount || ''},
    ])),
  };
}

async function discardDraft() {
  if (!(await confirmDeletion('放弃未保存的调整？', '放弃草稿'))) return;
  context.write(null);
  visible.value = false;
}

function open(original, onSave, options) {
  context = options;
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
        target, {from: changes[target].from.trim(), to: changes[target].to.trim(), amount: changes[target].amount.trim()},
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
.adjustment-levels { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.adjustment-note { grid-column: 1 / -1; }
.adjustment-footer { display: flex; justify-content: flex-end; margin-top: 16px; }
.adjustment-error { color: var(--red); margin-bottom: 0; }
</style>
