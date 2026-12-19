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
        账户权益与风控红线自动保存在本机，随时可改
      </span>
    </div>

    <div
      v-if="!portfolio.rows.length && !add"
      class="risk-empty"
    >
      <div class="risk-empty-copy">
        <strong>当前暂无持仓手记</strong>
        <p>在「记录决策」保存「已开仓」且未勾选「已平仓」、未归档的记录后，会自动汇总展示在这里。</p>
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
          <small>填了止损价或预计亏损均自动计入风险；未填止损将按裸露保证金提醒</small>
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
                <small>{{ row.entryPrice ? '入场 / 止损 SL' : '止损位 SL' }}</small>
                <b>{{ row.entryPrice ? `${row.entryPrice} / ${row.stop || '未填'}` : (row.stop || (Number.isFinite(row.risk) ? '按金额控损' : '未填')) }}</b>
              </div>
              <div class="holding-metric">
                <small>SL 预计亏损{{ row.estimated ? '（自动估算）' : '' }}</small>
                <b
                  v-if="Number.isFinite(row.risk)"
                  class="metric-risk"
                >{{ showAmount(row.risk) }}</b>
                <b
                  v-else-if="Number.isFinite(row.margin)"
                  class="metric-unprotected"
                >未设止损（裸露 {{ showAmount(row.margin) }}）</b>
                <b v-else>待补充</b>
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
          <span>账户风控底线与实时敞口</span>
          <small v-if="updatedLabel">权益更新于 {{ updatedLabel }}</small>
        </div>

        <div class="risk-fields">
          <label>
            <span>账户总权益（USDT）</span>
            <el-input
              type="number"
              step="any"
              :model-value="portfolio.equity"
              placeholder="如 5000，随时可改"
              @update:model-value="setValue('equity', $event)"
            />
          </label>
          <label v-if="!add">
            <span>单笔风险预算（%）</span>
            <el-input
              type="number"
              step="any"
              :model-value="portfolio.singleRiskPct"
              placeholder="如 1（用于以损定仓）"
              @update:model-value="setValue('singleRiskPct', $event)"
            />
          </label>
          <label>
            <span>总持仓风险上限（%）</span>
            <el-input
              type="number"
              step="any"
              :model-value="portfolio.limit"
              placeholder="如 5"
              @update:model-value="setValue('limit', $event)"
            />
          </label>
          <label>
            <span>当前合计浮盈亏（选填）</span>
            <el-input
              type="number"
              step="any"
              :model-value="portfolio.floating"
              placeholder="留空默认按 0 估算"
              @update:model-value="setValue('floating', $event)"
            />
          </label>
        </div>

        <div
          v-if="after.pct !== null"
          class="risk-meter"
        >
          <div class="risk-meter-head">
            <span>
              总止损风险占比：<strong>{{ after.pct.toFixed(2) }}%</strong>
              <template v-if="after.limit"> / 上限 {{ after.limit }}%</template>
            </span>
            <small v-if="after.assumedZeroFloating">按当前浮盈亏 0 估算</small>
          </div>
          <el-progress
            :percentage="meterPercent"
            :status="meterStatus"
            :stroke-width="10"
            :show-text="false"
          />
        </div>

        <div
          class="risk-grid"
          aria-live="polite"
        >
          <div class="risk-kpi">
            <small>已统计保证金 / 名义仓位</small>
            <b>
              {{ formatCompact(before.margin) }} / {{ formatCompact(before.notional) }}
              <template v-if="add"> → {{ formatCompact(after.margin) }} / {{ formatCompact(after.notional) }}</template>
            </b>
            <small v-if="!add && before.marginCount < before.totalCount">
              已填 {{ before.marginCount }} / {{ before.totalCount }} 笔
            </small>
          </div>

          <div class="risk-kpi risk-kpi--warn">
            <small>已设止损预计亏损</small>
            <b>
              {{ showAmount(before.risk) }}
              <template v-if="add"> → {{ showAmount(after.risk) }}</template>
            </b>
            <small v-if="after.unprotectedCount">
              另有 {{ after.unprotectedCount }} 笔未设止损{{ after.unprotectedMargin ? `（裸露 ${showAmount(after.unprotectedMargin)}）` : '' }}
            </small>
          </div>

          <div
            class="risk-kpi"
            :class="{ 'risk-kpi--danger': after.exceeded, 'risk-kpi--warn': !after.exceeded && after.pct !== null }"
          >
            <small>剩余风险 / 账户权益</small>
            <b>
              {{ showPct(before.pct) }}
              <template v-if="add"> → {{ showPct(after.pct) }}</template>
            </b>
            <small v-if="after.equity === null">填上账户总权益立即换算</small>
            <small v-else-if="after.remaining !== null">剩余风险 {{ showAmount(after.remaining) }}</small>
          </div>

          <div
            class="risk-kpi"
            :class="{ 'risk-kpi--safe': after.after !== null }"
          >
            <small>全部止损后剩余权益</small>
            <b>
              {{ showAmount(before.after) }}
              <template v-if="add"> → {{ showAmount(after.after) }}</template>
            </b>
            <small v-if="after.unprotectedMargin > 0">不含未设止损仓位的额外风险</small>
          </div>
        </div>
      </div>

      <div
        v-if="after.exceeded || after.inconsistent || after.unprotectedCount"
        class="risk-alerts"
      >
        <el-alert
          v-if="after.exceeded"
          type="error"
          :closable="false"
          show-icon
          :title="'当前总止损风险 ' + after.pct.toFixed(2) + '%，已超过自设上限 ' + after.limit + '%'"
        />
        <el-alert
          v-if="after.inconsistent"
          type="warning"
          :closable="false"
          show-icon
          title="当前浮亏已超过计划止损总额，请核对止损和浮盈亏。"
        />
        <el-alert
          v-if="after.unprotectedCount"
          type="warning"
          :closable="false"
          show-icon
          :title="unprotectedAlertTitle"
        />
      </div>

      <div
        v-if="!add"
        class="risk-notes"
      >
        <small>金额按 USD / USDT 等值估算，未计手续费和滑点。单笔风险预算用于「记录决策」页的以损定仓建议。</small>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed } from 'vue';
import { ElAlert, ElButton, ElInput, ElProgress, ElTag } from 'element-plus';
import { summarizePortfolio } from '../composables/portfolio.mjs';

const props = defineProps({
  portfolio: { type: Object, required: true },
  add: { type: Object, default: null },
  preview: { type: Object, default: null },
});

const included = computed(() => !props.add || props.portfolio.rows.some(row => row.id === props.add.parent));
const before = computed(() => summarizePortfolio(props.portfolio));
const after = computed(() => (props.add ? summarizePortfolio(props.portfolio, props.add, props.preview) : before.value));

const updatedLabel = computed(() => {
  const raw = props.portfolio.equityUpdatedAt;
  if (!raw) return '';
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
});

const meterPercent = computed(() => {
  const pct = after.value.pct;
  if (pct === null) return 0;
  const cap = after.value.limit || 10;
  return Math.min(100, Math.max(0, Math.round((pct / cap) * 100)));
});

const meterStatus = computed(() => {
  if (after.value.exceeded) return 'exception';
  if (meterPercent.value >= 70) return 'warning';
  return 'success';
});

const unprotectedAlertTitle = computed(() => {
  const names = props.portfolio.rows.filter(r => !Number.isFinite(r.risk)).map(r => r.asset || r.name).join('、');
  const marginNote = after.value.unprotectedMargin > 0
    ? `，已暴露保证金 ${showAmount(after.value.unprotectedMargin)}`
    : '';
  return `${names || '部分持仓'} 尚未明确止损风险${marginNote}；补填止损价或预计亏损金额后会自动计入总风险。`;
});

function setValue(key, value) {
  if (typeof props.portfolio.updateSetting === 'function') {
    props.portfolio.updateSetting(key, value);
    return;
  }
  const model = props.portfolio;
  model[key] = value;
}

function directionTagType(direction) {
  if (direction === '做多') return 'success';
  if (direction === '做空') return 'danger';
  return 'info';
}

function formatCompact(value) {
  return Number.isFinite(value)
    ? value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
    : '—';
}

function showAmount(value) {
  return Number.isFinite(value)
    ? value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' USDT'
    : '—';
}

function showPct(value) {
  return Number.isFinite(value) ? value.toFixed(2) + '%' : '—';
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
.metric-unprotected {
  color: #b45309;
  font-size: 13.5px;
}
.risk-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 175px), 1fr));
  gap: 10px 12px;
}
.risk-fields label {
  display: grid;
  gap: 5px;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink, #172e28);
}
.risk-meter {
  padding: 12px 14px;
  border-radius: 10px;
  background: #f5f9f8;
  border: 1px solid #dfeae6;
  display: grid;
  gap: 8px;
}
.risk-meter-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  font-size: 13.5px;
}
.risk-meter-head small {
  color: var(--muted, #57686b);
  font-size: 12px;
}
.risk-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
  gap: 10px;
}
.risk-kpi {
  display: grid;
  gap: 4px;
  padding: 12px 14px;
  border-radius: 10px;
  background: #f4f8f7;
  border: 1px solid #e1ebe8;
  min-width: 0;
  align-content: start;
}
.risk-kpi small {
  color: var(--muted, #57686b);
  font-size: 12px;
  line-height: 1.4;
}
.risk-kpi b {
  font-size: 17px;
  font-weight: 700;
  color: var(--ink, #172e28);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.risk-panel--compact .risk-kpi b {
  font-size: 14.5px;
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
