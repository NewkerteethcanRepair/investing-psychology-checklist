<template>
  <section
    v-if="portfolio.ready"
    class="risk-panel"
  >
    <strong>{{ add ? '加仓前 → 加仓后' : '持仓风险' }} · {{ portfolio.rows.length }} 笔手记</strong>
    <small v-if="!portfolio.rows.length && !add">暂无持仓。仅统计已执行、未结束的开仓手记，排除 OKX 导入记录。</small>
    <small v-else-if="!included">原交易未计入持仓手记，无法对比整体风险。</small>
    <template v-else>
      <div class="risk-fields">
        <label
          v-for="(title,key) in inputs"
          :key="key"
        >
          {{ title }}
          <el-input
            type="number"
            step="any"
            :model-value="portfolio[key]"
            :placeholder="hints[key]"
            @update:model-value="setValue(key,$event)"
          />
        </label>
      </div>
      <div
        class="risk-grid"
        aria-live="polite"
      >
        <div
          v-for="(label,key) in labels"
          :key="key"
        >
          <small>{{ label }}</small>
          <b>{{ show(before[key],key) }}<template v-if="add"> → {{ show(after[key],key) }}</template></b>
        </div>
      </div>
      <small v-if="after.risk == null">止损信息不全，无法估算整体风险。请补齐各笔止损位和整仓亏损金额。</small>
      <small v-else-if="after.pct == null && !after.inconsistent">请填写正数权益及合计浮盈亏，持平填 0，即可查看风险占比。</small>
      <div
        v-if="after.exceeded"
        class="warn"
        role="alert"
      >
        整体风险超过自设上限 {{ portfolio.limit }}%
      </div>
      <div
        v-if="after.inconsistent"
        class="warn"
      >
        当前浮亏已超过计划止损总额，请核对止损和浮盈亏。
      </div>
      <div
        v-if="warnings.length"
        class="warn"
      >
        {{ warnings.join('；') }}
      </div>
      <small v-if="after.margin == null || after.notional == null">部分持仓金额或加减仓单位不明，对应合计暂缺。</small>
      <small>仅含手记，不含 OKX 导入。金额按 USD / USDT 等值估算，未计费用和滑点。剩余风险 = 整仓止损亏损合计 + 当前浮盈亏。权益含浮盈亏，以上输入刷新后清空。</small>
      <details v-if="!add">
        <summary>查看持仓明细</summary>
        <div
          v-for="row in portfolio.rows"
          :key="row.id"
          class="holding"
        >
          <b>{{ row.name }}</b>
          <span>保证金 {{ show(row.margin) }} · 名义 {{ show(row.notional) }} · 止损亏损 {{ show(row.risk) }}{{ row.estimated ? '（按比例估算）' : '' }}</span>
        </div>
      </details>
    </template>
  </section>
</template>
<script setup>
import {computed} from 'vue';
import {ElInput} from 'element-plus';
import {summarize} from '../composables/portfolio.mjs';
const props = defineProps({
  portfolio: {type: Object, required: true},
  add: {type: Object, default: null},
  preview: {type: Object, default: null},
});
const included = computed(() => !props.add || props.portfolio.rows.some(row => row.id === props.add.parent));
const inputs = {equity:'当前账户权益', floating:'这些持仓合计浮盈亏', limit:'风险上限（%）'};
const hints = {equity:'含浮盈亏',floating:'浮亏填负数，持平填 0',limit:'选填'};
const labels = {margin:'估算保证金',notional:'名义仓位',risk:'从开仓算止损亏损',remaining:'从现在算剩余风险',pct:'剩余风险 / 权益',after:'全部止损后权益'};
const before = computed(() => summarize(props.portfolio));
const after = computed(() => props.add ? summarize(props.portfolio,props.add,props.preview) : before.value);
const warnings = computed(() => props.portfolio.rows.filter(r => r.warning).map(r => r.name + ' ' + r.warning));
function setValue(key,value) {
  const model = props.portfolio;
  model[key] = value;
}
function show(value,key) {
  return Number.isFinite(value) ? value.toFixed(2) + (key === 'pct' ? '%' : '') : '—';
}
</script>
<style scoped>
.risk-panel {background:var(--card,#fff);border:1px solid #dce5e3;border-radius:14px;padding:16px;margin:0 0 16px;display:grid;gap:12px;min-width:0;font-size:14px}
.risk-fields,.risk-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,175px),1fr));gap:12px}
.risk-grid {background:#f5f8f8;padding:12px;border-radius:10px}
.risk-panel label,.risk-grid div {display:grid;gap:5px;min-width:0}
.risk-panel small {color:#57686b;font-size:13px;line-height:1.5}
.risk-panel b {overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.warn {color:#a34317}
.holding {display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;border-top:1px solid #e4eceb;padding:9px 0}
summary {cursor:pointer}
</style>
