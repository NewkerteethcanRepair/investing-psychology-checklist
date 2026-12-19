<template>
  <section class="add-plan">
    <div class="add-grid">
      <label>本次加仓杠杆（倍）
        <el-input
          :model-value="state.leverage"
          type="number"
          min="1"
          step="any"
          required
          @update:model-value="set('leverage', $event)"
        />
      </label>
      <label>加仓前名义仓位（USDT）
        <el-input
          :model-value="state.before"
          type="number"
          min="0"
          step="any"
          placeholder="可手动补充"
          @update:model-value="set('before', $event)"
        />
      </label>
    </div>
    <div
      class="notional"
      aria-live="polite"
    >
      新增名义仓位 <b>{{ format(result.added) }}</b> · 加仓后 <b>{{ format(result.total) }}</b> USDT
    </div>
    <div class="plan-heading">
      <strong>加仓后整仓 SL / TP</strong>
      <el-button
        text
        type="primary"
        @click="set('edits', {})"
      >
        恢复自动估算
      </el-button>
    </div>
    <div class="add-grid">
      <label
        v-for="(label, key) in labels"
        :key="key"
      >{{ label }}
        <el-input
          :model-value="result.values[key]"
          :placeholder="key === 'stop' || key === 'takeProfit' ? '价格或条件' : '手动填写整仓金额'"
          maxlength="300"
          @update:model-value="set('edits', {...state.edits, [key]: $event})"
        />
        <small>原值 {{ state.plan[key] || '—' }}{{ result.estimates.includes(key) ? ' · 自动估算' : '' }}</small>
      </label>
    </div>
    <PortfolioRisk
      v-if="state.parent && !editing"
      :portfolio="portfolio"
      :add="state"
      :preview="result"
    />
    <p class="explain">
      百分比按原仓位计算。假设均价和点位不变，按仓位比例估算，不含费用。均价变化时请手填整仓盈亏。修改点位后，对应金额留空将标为待重新计算。
    </p>
    <el-alert
      v-if="state.size && !result.ratio"
      type="info"
      :closable="false"
      title="请补充原仓位和加仓保证金，或直接填加仓百分比，如 25%。"
    />
    <el-alert
      v-if="state.planned"
      type="info"
      :closable="false"
      title="只保存计划，执行后才会更新主卡片。"
    />
  </section>
</template>

<script setup>
import PortfolioRisk from './PortfolioRisk.vue';
import { computed } from 'vue';
import { ElInput, ElButton, ElAlert } from 'element-plus';
import { previewAdd } from '../composables/addPosition.mjs';

const props = defineProps({portfolio: {type: Object, required: true}, editing: Boolean, state: {type: Object, required: true}});
const emit = defineEmits(['update']);
const labels = {stop: '最终止损位 SL', riskAtStop: 'SL 预计盈亏（锁盈填 +）', takeProfit: '最终止盈位 TP', profitAtTake: 'TP 预计盈利'};
const result = computed(() => previewAdd(props.state));
const format = value => value == null ? '—' : value.toLocaleString('zh-CN', {maximumFractionDigits: 6});
function set(key, value) {
  if (key === 'edits') {
    for (const [level, amount] of [['stop', 'riskAtStop'], ['takeProfit', 'profitAtTake']]) {
      if (value[level] !== props.state.edits[level]) delete value[amount];
    }
  }
  emit('update', key, value);
}
</script>

<style scoped>
.add-plan { margin: 12px 0; padding: 14px; border: 1px solid var(--line); border-radius: 12px; }
.add-grid { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 12px; }
.add-grid label { display: grid; gap: 5px; font-size: 13px; min-width: 0; }
.add-grid small, .explain { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.notional { background: var(--el-fill-color-light); padding: 10px; margin-top: 10px; font-size: 13px; }
.plan-heading { display: flex; align-items: center; justify-content: space-between; margin: 10px 0; font-size: 14px; }
@media (max-width: 440px) { .add-grid { grid-template-columns: 1fr; } }
</style>
