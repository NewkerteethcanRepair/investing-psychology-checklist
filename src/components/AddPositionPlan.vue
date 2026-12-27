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
    <PortfolioRisk
      v-if="state.parent && !editing"
      :portfolio="portfolio"
      :add="state"
      :preview="result"
    />
    <p class="explain">
      加仓仅更新保证金与名义仓位，不会覆盖原有止损 / 止盈；如需更新整仓 SL / TP，保存后请在卡片的「止盈止损调整」统一修改。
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
import { ElInput, ElAlert } from 'element-plus';
import { previewAdd } from '../composables/addPosition.mjs';

const props = defineProps({portfolio: {type: Object, required: true}, editing: Boolean, state: {type: Object, required: true}});
const emit = defineEmits(['update']);
const result = computed(() => previewAdd(props.state));
const format = value => value == null ? '—' : value.toLocaleString('zh-CN', {maximumFractionDigits: 6});
function set(key, value) {
  emit('update', key, value);
}
</script>

<style scoped>
.add-plan { margin: 12px 0; padding: 14px; border: 1px solid var(--line); border-radius: 12px; }
.add-grid { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 12px; }
.add-grid label { display: grid; gap: 5px; font-size: 13px; min-width: 0; }
.explain { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; margin: 10px 0 0; }
.notional { background: var(--el-fill-color-light); padding: 10px; margin-top: 10px; font-size: 13px; }
@media (max-width: 440px) { .add-grid { grid-template-columns: 1fr; } }
</style>
