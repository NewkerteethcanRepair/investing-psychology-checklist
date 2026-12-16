<template>
  <section
    v-if="portfolio.ready"
    class="risk-panel"
    :class="{ 'risk-panel--compact': Boolean(add) }"
  >
    <div class="risk-head">
      <div class="risk-head-main">
        <h3 class="risk-title">
          {{ add ? '加仓前 → 加仓后 · 整体风险' : '当前持仓与风险' }}
        </h3>
        <el-tag
          :type="portfolio.rows.length ? 'success' : 'info'"
          :effect="portfolio.rows.length ? 'light' : 'plain'"
          size="large"
          round
        >
          {{ portfolio.rows.length }} 笔持仓
        </el-tag>
      </div>
      <span
        v-if="!add"
        class="risk-scope"
      >
        仅统计未平仓、未归档的开仓手记（不含 OKX 导入）
      </span>
    </div>

    <div
      v-if="!portfolio.rows.length && !add"
      class="risk-empty"
    >
      <div class="risk-empty-copy">
        <strong>当前暂无持仓手记</strong>
        <p>在「记录决策」保存「已开仓」且未勾选「已平仓」、未归档的开仓记录后，会自动汇总展示在这里。</p>
      </div>
      <el-button
        type="primary"
        plain
        @click="goToRecord"
      >
        去记录开仓
      </el-button>
    </div>

    <el-alert
      v-else-if="!included"
      type="info"
      :closable="false"
      show-icon
      title="原交易未计入持仓手记，无法对比整体风险。"
    />

    <template v-else>
      <div
        v-if="!add"
        class="holdings-section"
      >
        <div class="section-subhead">
          <span>持仓明细</span>
          <small>按当前最新止损与加减仓手记计算</small>
        </div>
        <div class="holding-list">
          <article
            v-for="row in portfolio.rows"
            :key="row.id"
            class="holding-card"
            :class="{ 'holding-card--warn': Boolean(row.warning) }"
          >
            <div class="holding-card-head">
              <div class="holding-identity">
                <strong class="holding-asset">{{ row.asset || row.name }}</strong>
                <el-tag
                  v-if="row.direction"
                  :type="directionTagType(row.direction)"
                  size="small"
                  effect="light"
                >
                  {{ row.direction }}
                </el-tag>
                <el-tag
                  v-if="row.leverage"
                  type="info"
                  size="small"
                  effect="plain"
                >
                  {{ row.leverage }}×
                </el-tag>
                <span
                  v-if="row.date"
                  class="holding-date"
                >{{ row.date }}</span>
                <el-tag
                  v-if="row.warning"
                  type="warning"
                  size="small"
                  effect="light"
                >
                  {{ row.warning }}
                </el-tag>
              </div>
              <el-button
                link
                type="primary"
                size="small"
                @click="locate(row.id)"
              >
                定位卡片
              </el-button>
            </div>
            <div class="holding-metrics">
              <div class="holding-metric">
                <small>保证金</small>
                <b>{{ showAmount(row.margin) }}</b>
              </div>
              <div class="holding-metric">
                <small>名义仓位</small>
                <b>{{ showAmount(row.notional) }}</b>
              </div>
              <div class="holding-metric">
                <small>止损位 SL</small>
                <b>{{ row.stop || '未填' }}</b>
              </div>
              <div class="holding-metric">
                <small>SL 预计亏损{{ row.estimated ? '（估算）' : '' }}</small>
                <b :class="{ 'metric-risk': Number.isFinite(row.risk) }">{{ showAmount(row.risk) }}</b>
              </div>
            </div>
          </article>
        </div>
      </div>

      <div class="risk-summary-block">
        <div
          v-if="!add"
          class="section-subhead"
        >
          <span>整体风险测算</span>
          <small>填入账户权益与当前合计浮盈亏即可自动换算剩余风险占比</small>
        </div>
        <div class="risk-fields">
          <label
            v-for="(title, key) in inputs"
            :key="key"
          >
            <span>{{ title }}</span>
            <el-input
              type="number"
              step="any"
              :model-value="portfolio[key]"
              :placeholder="hints[key]"
              @update:model-value="setValue(key, $event)"
            />
          </label>
        </div>
        <div
          class="risk-grid"
          aria-live="polite"
        >
          <div
            v-for="(label, key) in labels"
            :key="key"
            class="risk-kpi"
            :class="kpiClass(key)"
          >
            <small>{{ label }}</small>
            <b>{{ show(before[key], key) }}<template v-if="add"> → {{ show(after[key], key) }}</template></b>
          </div>
        </div>
      </div>

      <div
        v-if="after.exceeded || after.inconsistent || warnings.length"
        class="risk-alerts"
      >
        <el-alert
          v-if="after.exceeded"
          type="error"
          :closable="false"
          show-icon
          :title="'整体风险超过自设上限 ' + portfolio.limit + '%'"
        />
        <el-alert
          v-if="after.inconsistent"
          type="warning"
          :closable="false"
          show-icon
          title="当前浮亏已超过计划止损总额，请核对止损和浮盈亏。"
        />
        <el-alert
          v-if="warnings.length"
          type="warning"
          :closable="false"
          show-icon
          :title="warnings.join('；')"
        />
      </div>

      <div class="risk-notes">
        <small v-if="after.risk == null">止损信息不全，无法估算整体风险。请补齐各笔止损位和整仓亏损金额。</small>
        <small v-else-if="after.pct == null && !after.inconsistent">请填写正数权益及合计浮盈亏，持平填 0，即可查看风险占比。</small>
        <small v-if="after.margin == null || after.notional == null">部分持仓金额或加减仓单位不明，对应合计暂缺。</small>
        <small>金额按 USD / USDT 等值估算，未计费用和滑点。剩余风险 = 整仓止损亏损合计 + 当前浮盈亏。权益含浮盈亏，以上输入刷新后清空。</small>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed } from 'vue';
import { ElAlert, ElButton, ElInput, ElTag } from 'element-plus';
import { summarize } from '../composables/portfolio.mjs';

const props = defineProps({
  portfolio: { type: Object, required: true },
  add: { type: Object, default: null },
  preview: { type: Object, default: null },
});

const included = computed(() => !props.add || props.portfolio.rows.some(row => row.id === props.add.parent));
const inputs = { equity: '当前账户权益', floating: '这些持仓合计浮盈亏', limit: '风险上限（%）' };
const hints = { equity: '含浮盈亏', floating: '浮亏填负数，持平填 0', limit: '选填' };
const labels = {
  margin: '估算保证金',
  notional: '名义仓位',
  risk: '从开仓算止损亏损',
  remaining: '从现在算剩余风险',
  pct: '剩余风险 / 权益',
  after: '全部止损后权益',
};
const before = computed(() => summarize(props.portfolio));
const after = computed(() => (props.add ? summarize(props.portfolio, props.add, props.preview) : before.value));
const warnings = computed(() => props.portfolio.rows.filter(r => r.warning).map(r => (r.asset || r.name) + ' ' + r.warning));

function setValue(key, value) {
  const model = props.portfolio;
  model[key] = value;
}

function directionTagType(direction) {
  if (direction === '做多') return 'success';
  if (direction === '做空') return 'danger';
  return 'info';
}

function kpiClass(key) {
  if (key === 'pct' && after.value.exceeded) return 'risk-kpi--danger';
  if (key === 'risk' || key === 'remaining') return 'risk-kpi--warn';
  if (key === 'after' && Number.isFinite(after.value.after)) return 'risk-kpi--safe';
  return '';
}

function show(value, key) {
  if (!Number.isFinite(value)) return '—';
  if (key === 'pct') return value.toFixed(2) + '%';
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function showAmount(value) {
  return Number.isFinite(value)
    ? value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' USDT'
    : '—';
}

function goToRecord() {
  document.querySelector('[data-tab="new-view"]')?.click();
}

function locate(id) {
  let card = document.querySelector('#trade-list [data-id="' + CSS.escape(id) + '"]');
  if (!card) {
    const search = document.querySelector('#search');
    const reviewFilter = document.querySelector('#review-filter');
    if (search?.value) {
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (reviewFilter?.checked) {
      reviewFilter.checked = false;
      reviewFilter.dispatchEvent(new Event('change', { bubbles: true }));
    }
    card = document.querySelector('#trade-list [data-id="' + CSS.escape(id) + '"]');
  }
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.animate([{ outline: '3px solid #148678' }, { outline: '3px solid transparent' }], 2000);
}
</script>

<style scoped>
.risk-panel {
  background: var(--card, #fff);
  border: 1px solid #d5e2df;
  border-radius: 16px;
  padding: 20px 22px;
  margin: 0 0 20px;
  display: grid;
  gap: 16px;
  min-width: 0;
  font-size: 14px;
  box-shadow: 0 2px 10px rgb(20 45 36 / 4%);
}
.risk-panel--compact {
  padding: 14px 16px;
  margin: 12px 0;
  gap: 12px;
  box-shadow: none;
}
.risk-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
}
.risk-head-main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.risk-title {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  color: var(--ink, #172e28);
  line-height: 1.3;
}
.risk-panel--compact .risk-title {
  font-size: 15px;
}
.risk-scope {
  color: var(--muted, #57686b);
  font-size: 13px;
}
.risk-empty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px 20px;
  padding: 18px 20px;
  border-radius: 12px;
  background: #f5faf8;
  border: 1px dashed #b9d4c9;
}
.risk-empty-copy {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.risk-empty-copy strong {
  font-size: 16px;
  color: var(--ink, #172e28);
}
.risk-empty-copy p {
  margin: 0;
  font-size: 14px;
  color: var(--muted, #57686b);
  line-height: 1.6;
}
.holdings-section,
.risk-summary-block {
  display: grid;
  gap: 10px;
}
.section-subhead {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
}
.section-subhead span {
  font-size: 15px;
  font-weight: 700;
  color: var(--ink, #172e28);
}
.section-subhead small {
  color: var(--muted, #57686b);
  font-size: 12.5px;
}
.holding-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
  gap: 12px;
}
.holding-card {
  display: grid;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 12px;
  background: #f7fbf9;
  border: 1px solid #d5e6df;
}
.holding-card--warn {
  background: #fffcf7;
  border-color: #eed6a8;
}
.holding-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.holding-identity {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.holding-asset {
  font-size: 17px;
  font-weight: 700;
  color: var(--ink, #172e28);
  overflow-wrap: anywhere;
}
.holding-date {
  font-size: 12.5px;
  color: var(--muted, #57686b);
}
.holding-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
}
.holding-metric {
  display: grid;
  gap: 3px;
  min-width: 0;
}
.holding-metric small {
  color: var(--muted, #57686b);
  font-size: 12.5px;
}
.holding-metric b {
  font-size: 15px;
  font-weight: 700;
  color: var(--ink, #172e28);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.metric-risk {
  color: #b43c1d;
}
.risk-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
  gap: 12px;
}
.risk-fields label {
  display: grid;
  gap: 6px;
  min-width: 0;
  font-weight: 600;
  color: var(--ink, #172e28);
}
.risk-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
  gap: 10px;
}
.risk-kpi {
  display: grid;
  gap: 5px;
  padding: 12px 14px;
  border-radius: 10px;
  background: #f4f8f7;
  border: 1px solid #e1ebe8;
  min-width: 0;
}
.risk-kpi small {
  color: var(--muted, #57686b);
  font-size: 12.5px;
}
.risk-kpi b {
  font-size: 18px;
  font-weight: 700;
  color: var(--ink, #172e28);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.risk-panel--compact .risk-kpi b {
  font-size: 15px;
}
.risk-kpi--warn b {
  color: #a34317;
}
.risk-kpi--danger {
  background: #fdf2f0;
  border-color: #f3c4bc;
}
.risk-kpi--danger b {
  color: var(--red, #b42318);
}
.risk-kpi--safe {
  background: #f2faf6;
  border-color: #c8e5d8;
}
.risk-kpi--safe b {
  color: var(--green-dark, #14533c);
}
.risk-alerts {
  display: grid;
  gap: 8px;
}
.risk-notes {
  display: grid;
  gap: 4px;
}
.risk-notes small {
  color: var(--muted, #57686b);
  font-size: 12.5px;
  line-height: 1.5;
}
@media (max-width: 520px) {
  .risk-panel {
    padding: 16px;
  }
  .holding-metrics {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
