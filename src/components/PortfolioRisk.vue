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
        <p>点上方「+ 写开仓计划」或从 OKX 实时持仓一键填入并保存后，会自动汇总展示在这里。</p>
      </div>
      <el-button
        type="primary"
        plain
        @click="goToRecord"
      >
        + 写开仓计划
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
          <small>支持移动止损保本 / 锁盈（+金额或高于成本止损价）；未填止损将按裸露保证金提醒</small>
        </div>
        <div class="holding-list">
          <article
            v-for="row in portfolio.rows"
            :key="row.id"
            class="holding-card"
            :class="{
              'holding-card--warn': Boolean(row.warning),
              'holding-card--locked': row.stopStatus === 'locked' || row.stopStatus === 'breakeven',
            }"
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
                  v-if="row.stopStatus === 'locked'"
                  type="success"
                  size="small"
                  effect="light"
                >
                  移动锁盈
                </el-tag>
                <el-tag
                  v-else-if="row.stopStatus === 'breakeven'"
                  type="success"
                  size="small"
                  effect="plain"
                >
                  已保本
                </el-tag>
                <el-tag
                  v-if="row.realizedPnl !== null && row.realizedPnl < 0"
                  type="danger"
                  size="small"
                  effect="light"
                >
                  已锁亏 −{{ showAmount(-row.realizedPnl) }}
                </el-tag>
                <el-tag
                  v-else-if="row.realizedPnl !== null && row.realizedPnl > 0"
                  type="success"
                  size="small"
                  effect="light"
                >
                  已锁盈 +{{ showAmount(row.realizedPnl) }}
                </el-tag>
                <el-tag
                  v-else-if="row.realizedPnl === 0"
                  type="info"
                  size="small"
                  effect="plain"
                >
                  减仓保本
                </el-tag>
                <el-tag
                  v-if="row.warning"
                  type="warning"
                  size="small"
                  effect="light"
                >
                  {{ row.warning }}
                </el-tag>
                <el-tag
                  v-else-if="row.slNeedsCheck"
                  type="info"
                  size="small"
                  effect="plain"
                >
                  仓位已变 · 核对 SL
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
                <b>{{ row.entryPrice ? `${row.entryPrice} / ${row.stop || '未填'}` : (row.stop || stopFallbackLabel(row)) }}</b>
              </div>
              <div class="holding-metric">
                <small>{{ stopMetricLabel(row) }}{{ row.estimated ? '（自动估算）' : '' }}</small>
                <b
                  v-if="row.stopStatus === 'locked'"
                  class="metric-locked"
                >+{{ showAmount(row.lockedProfit) }}</b>
                <b
                  v-else-if="row.stopStatus === 'breakeven'"
                  class="metric-breakeven"
                >0.00 USDT（保本）</b>
                <b
                  v-else-if="Number.isFinite(row.risk)"
                  class="metric-risk"
                >{{ showAmount(row.risk) }}</b>
                <b
                  v-else-if="Number.isFinite(row.margin)"
                  class="metric-unprotected"
                >未设止损（裸露 {{ showAmount(row.margin) }}）</b>
                <b v-else>待补充</b>
              </div>
              <div
                v-if="row.realizedPnl !== null"
                class="holding-metric holding-metric--wide"
              >
                <small>
                  减仓已锁定{{ Number.isFinite(row.stopPnl) ? ' / 若剩仓触及 SL 整笔合计' : '' }}
                </small>
                <b :class="row.realizedPnl < 0 ? 'metric-risk' : row.realizedPnl > 0 ? 'metric-locked' : 'metric-breakeven'">
                  {{ row.realizedPnl < 0 ? '已锁亏 ' : row.realizedPnl > 0 ? '已锁盈 ' : '保本 ' }}{{ showSignedStop(row.realizedPnl) }}
                  <template v-if="Number.isFinite(row.stopPnl)">
                    · 整笔合计 {{ showSignedStop(row.realizedPnl + row.stopPnl) }}
                  </template>
                </b>
              </div>
            </div>
            <SymbolFactorStrip
              mode="holding"
              :asset="row.asset"
              :direction="row.direction"
              :entry-snapshot="row.factorSnapshot"
            />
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
          v-if="after.equity !== null && after.stopCount > 0"
          class="risk-meter"
        >
          <div class="risk-meter-head">
            <div class="risk-meter-title">
              <span>
                {{ riskMode === 'equity' ? '含浮盈权益回撤占比' : '本金止损风险占比' }}：
                <strong>{{ showPct(after.pct) }}</strong>
                <template v-if="after.limit"> / 上限 {{ after.limit }}%</template>
              </span>
              <small v-if="meterHint">{{ meterHint }}</small>
            </div>
            <el-radio-group
              :model-value="riskMode"
              size="small"
              aria-label="风控统计口径"
              @update:model-value="setValue('riskMode', $event)"
            >
              <el-radio-button value="principal">
                按本金风险
              </el-radio-button>
              <el-radio-button value="equity">
                按含浮盈回撤
              </el-radio-button>
            </el-radio-group>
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

          <div
            class="risk-kpi"
            :class="{
              'risk-kpi--safe': after.totalStopNetPnl !== null && after.totalStopNetPnl >= 0,
              'risk-kpi--warn': after.totalStopNetPnl !== null && after.totalStopNetPnl < 0,
            }"
          >
            <small>{{ after.realizedCount > 0 ? '触及 SL 预计总净结果（含已锁定）' : (after.lockedProfit > 0 || after.stopNetPnl === 0 ? '触及 SL 预计净结果' : '已设止损预计亏损') }}</small>
            <b>
              {{ showSignedStop(before.totalStopNetPnl) }}
              <template v-if="add"> → {{ showSignedStop(after.totalStopNetPnl) }}</template>
            </b>
            <small v-if="after.realizedCount > 0 && after.stopNetPnl !== null">
              剩余仓位 SL：{{ showSignedStop(after.stopNetPnl) }}<template v-if="after.lockedProfit > 0 && after.principalLoss > 0">（亏 {{ showAmount(after.principalLoss) }} · 锁盈 +{{ showAmount(after.lockedProfit) }}）</template>
            </small>
            <small v-else-if="after.lockedProfit > 0 && after.principalLoss > 0">
              亏损敞口 {{ showAmount(after.principalLoss) }} · 已锁盈 +{{ showAmount(after.lockedProfit) }}
            </small>
            <small v-else-if="after.lockedProfit > 0">
              已锁定保底盈利（无本金亏损）
            </small>
            <small v-else-if="after.stopNetPnl === 0">
              已全部推至保本位
            </small>
            <small v-if="after.realizedLoss > 0 || after.realizedProfit > 0">
              减仓已锁定：
              <template v-if="after.realizedLoss > 0">亏损 −{{ showAmount(after.realizedLoss) }}</template>
              <template v-if="after.realizedLoss > 0 && after.realizedProfit > 0"> · </template>
              <template v-if="after.realizedProfit > 0">盈利 +{{ showAmount(after.realizedProfit) }}</template>
            </small>
            <small v-if="after.unprotectedCount">
              另有 {{ after.unprotectedCount }} 笔未设止损{{ after.unprotectedMargin ? `（裸露 ${showAmount(after.unprotectedMargin)}）` : '' }}
            </small>
          </div>

          <div
            class="risk-kpi"
            :class="{
              'risk-kpi--danger': after.exceeded,
              'risk-kpi--safe': !after.exceeded && after.pct === 0,
              'risk-kpi--warn': !after.exceeded && after.pct > 0,
            }"
          >
            <small>{{ riskMode === 'equity' ? '权益回撤 / 账户权益' : '本金风险 / 账户权益' }}</small>
            <b>
              {{ showPct(before.pct) }}
              <template v-if="add"> → {{ showPct(after.pct) }}</template>
            </b>
            <small v-if="after.equity === null">填上账户总权益立即换算</small>
            <template v-else-if="riskMode === 'principal'">
              <small v-if="after.principalRemaining !== null">
                本金风险 {{ showAmount(after.principalRemaining) }}
              </small>
              <small v-if="after.profitGiveback > 0">
                另有浮盈回吐 {{ showAmount(after.profitGiveback) }}（{{ showPct(after.equityDrawdownPct) }}）
              </small>
              <small v-else-if="after.needsFloatingForDrawdown">
                填当前浮盈亏后可算浮盈回吐
              </small>
            </template>
            <template v-else>
              <small v-if="after.needsFloatingForDrawdown">请补填当前合计浮盈亏</small>
              <small v-else-if="after.equityDrawdown !== null">
                总回撤 {{ showAmount(after.equityDrawdown) }}
                <template v-if="after.profitGiveback > 0">
                  （本金 {{ showAmount(after.principalRemaining) }} + 浮盈回吐 {{ showAmount(after.profitGiveback) }}）
                </template>
              </small>
            </template>
          </div>

          <div
            class="risk-kpi"
            :class="{ 'risk-kpi--safe': after.after !== null }"
          >
            <small>全部触及 SL 后保底权益</small>
            <b>
              {{ showAmount(before.after) }}
              <template v-if="add"> → {{ showAmount(after.after) }}</template>
            </b>
            <small v-if="after.needsFloatingForDrawdown">补填当前合计浮盈亏后自动估算</small>
            <small v-else-if="after.stopNetPnl > 0 && after.after !== null">
              相对开仓本金保底盈利 +{{ showAmount(after.stopNetPnl) }}
            </small>
            <small v-else-if="after.unprotectedMargin > 0">不含未设止损仓位的额外风险</small>
          </div>

          <div
            v-if="after.longCount > 0 || after.shortCount > 0"
            class="risk-kpi"
            :class="{
              'risk-kpi--warn': after.sameSideConcentrated,
              'risk-kpi--safe': after.isHedged,
            }"
          >
            <small>多空净敞口（防同向高相关）</small>
            <b>
              {{ formatNetExposure(before) }}
              <template v-if="add"> → {{ formatNetExposure(after) }}</template>
            </b>
            <small>
              多 {{ after.longCount }} 笔（{{ formatCompact(after.longNotional) }}）· 空 {{ after.shortCount }} 笔（{{ formatCompact(after.shortNotional) }}）
            </small>
            <small v-if="after.isHedged">
              当前具备多空双向对冲，系统性插针风险更低
            </small>
            <small v-else-if="after.sameSideCryptoMax >= 2 && after.netExposurePct !== null">
              同向加密 {{ after.sameSideCryptoDirection }} {{ after.sameSideCryptoMax }} 笔（单边占比 {{ after.netExposurePct.toFixed(0) }}%）
            </small>
          </div>
        </div>
      </div>

      <div
        v-if="after.exceeded || after.inconsistent || after.unprotectedCount || after.sameSideConcentrated"
        class="risk-alerts"
      >
        <el-alert
          v-if="after.exceeded"
          type="error"
          :closable="false"
          show-icon
          :title="(riskMode === 'equity' ? '当前含浮盈权益回撤 ' : '当前本金止损风险 ') + after.pct.toFixed(2) + '%，已超过自设上限 ' + after.limit + '%'"
        />
        <el-alert
          v-if="after.sameSideConcentrated"
          type="warning"
          :closable="false"
          show-icon
          :title="concentrationAlertTitle"
        />
        <el-alert
          v-if="after.inconsistent"
          type="warning"
          :closable="false"
          show-icon
          title="当前浮盈亏低于已设止损位对应的保底结果，请核对止损和浮盈亏。"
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
import { computed, watch } from 'vue';
import { ElAlert, ElButton, ElInput, ElProgress, ElRadioButton, ElRadioGroup, ElTag } from 'element-plus';
import { summarizePortfolio } from '../composables/portfolio.mjs';
import { journalNav } from '../composables/journalNavigation';
import SymbolFactorStrip from '../modules/alpha-factors/SymbolFactorStrip.vue';
import { ensureFactorPoolsForSymbols } from '../modules/alpha-factors/factorStore.mjs';

const props = defineProps({
  portfolio: { type: Object, required: true },
  add: { type: Object, default: null },
  preview: { type: Object, default: null },
});

watch(
  () => (!props.add && props.portfolio.ready ? props.portfolio.rows.map(r => r.asset).filter(Boolean) : []),
  assets => {
    if (assets.length) ensureFactorPoolsForSymbols(assets);
  },
  { immediate: true },
);

const riskMode = computed(() => (props.portfolio.riskMode === 'equity' ? 'equity' : 'principal'));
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

const meterHint = computed(() => {
  if (after.value.needsFloatingForDrawdown && riskMode.value === 'equity') {
    return '已有锁盈仓位，补填「当前合计浮盈亏」后可算含浮盈回撤';
  }
  if (riskMode.value === 'principal' && after.value.profitGiveback > 0) {
    return `另有浮盈回吐 ${showAmount(after.value.profitGiveback)}（占权益 ${showPct(after.value.equityDrawdownPct)}）`;
  }
  if (after.value.assumedZeroFloating && after.value.stopNetPnl <= 0) {
    return '按当前浮盈亏 0 估算';
  }
  return '';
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
  const names = props.portfolio.rows.filter(r => !Number.isFinite(r.stopPnl)).map(r => r.asset || r.name).join('、');
  const marginNote = after.value.unprotectedMargin > 0
    ? `，已暴露保证金 ${showAmount(after.value.unprotectedMargin)}`
    : '';
  return `${names || '部分持仓'} 尚未明确止损风险${marginNote}；补填止损价或预计亏损金额后会自动计入总风险。`;
});

const concentrationAlertTitle = computed(() => {
  const pct = Number.isFinite(after.value.netExposurePct) ? `（净单边占比 ${after.value.netExposurePct.toFixed(0)}%）` : '';
  return `同向加密集中度偏高：当前同时${after.value.sameSideCryptoDirection} ${after.value.sameSideCryptoMax} 个加密标的${pct}。BTC 急涨急跌时山寨币高度同涨同跌，可能同时触发多笔止损，请注意控仓或适度对冲。`;
});

function formatNetExposure(summary) {
  if (!summary) return '—';
  if (!(summary.grossNotional > 0)) {
    if (summary.longCount > 0 && summary.shortCount === 0) return `纯多 ${summary.longCount} 笔`;
    if (summary.shortCount > 0 && summary.longCount === 0) return `纯空 ${summary.shortCount} 笔`;
    return summary.longCount + summary.shortCount > 0 ? `多 ${summary.longCount} / 空 ${summary.shortCount}` : '—';
  }
  const absNet = Math.abs(summary.netNotional);
  if (absNet < 1e-6) return '多空均衡 (0%)';
  const dirLabel = summary.netNotional > 0 ? '净多' : '净空';
  const pctText = Number.isFinite(summary.netExposurePct) ? ` (${Math.round(summary.netExposurePct)}%)` : '';
  return `${dirLabel} ${formatCompact(absNet)}${pctText}`;
}

function stopFallbackLabel(row) {
  if (row.stopStatus === 'locked') return '按金额锁盈';
  if (row.stopStatus === 'breakeven') return '已移保本';
  return Number.isFinite(row.stopPnl) ? '按金额控损' : '未填';
}

function stopMetricLabel(row) {
  if (row.stopStatus === 'locked') return 'SL 保底盈利';
  if (row.stopStatus === 'breakeven') return 'SL 预计结果';
  return 'SL 预计亏损';
}

function showSignedStop(value) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (value > 0) return `+${abs} USDT`;
  if (value < 0) return `−${abs} USDT`;
  return '0.00 USDT';
}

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
  journalNav.openEntryComposer();
}

function locate(id) {
  journalNav.locateTrade(id, { view: 'history-view' });
}
</script>

<style scoped>
.risk-panel {
  background: var(--card, #fff);
  border: 1px solid var(--line, #d5e2df);
  border-radius: 16px;
  padding: 20px 22px;
  margin: 0 0 20px;
  display: grid;
  gap: 16px;
  min-width: 0;
  font-size: 14px;
  box-shadow: var(--shadow, 0 2px 10px rgb(20 45 36 / 4%));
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
  background: var(--surface-soft, #f5faf8);
  border: 1px dashed var(--surface-tint-border, #b9d4c9);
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
  background: var(--surface-soft, #f7fbf9);
  border: 1px solid var(--line, #d5e6df);
}
.holding-card--warn {
  background: var(--surface-warn, #fffcf7);
  border-color: var(--surface-warn-border, #eed6a8);
}
.holding-card--locked {
  background: var(--surface-safe, #f2faf6);
  border-color: var(--surface-safe-border, #b7dfcc);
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
.holding-metric--wide {
  grid-column: 1 / -1;
  padding-top: 6px;
  border-top: 1px dashed var(--line-soft, #dfeae6);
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
  color: var(--neg-ink, #b43c1d);
}
.metric-locked {
  color: var(--pos-ink, #14533c);
}
.metric-breakeven {
  color: var(--pos-ink, #1f6f54);
}
.metric-unprotected {
  color: var(--surface-warn-ink, #b45309);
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
  background: var(--surface-soft, #f5f9f8);
  border: 1px solid var(--line-soft, #dfeae6);
  display: grid;
  gap: 8px;
}
.risk-meter-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  font-size: 13.5px;
}
.risk-meter-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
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
  background: var(--surface-soft, #f4f8f7);
  border: 1px solid var(--line-soft, #e1ebe8);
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
  color: var(--surface-warn-ink, #a34317);
}
.risk-kpi--danger {
  background: var(--surface-danger, #fdf2f0);
  border-color: var(--surface-danger-border, #f3c4bc);
}
.risk-kpi--danger b {
  color: var(--red, #b42318);
}
.risk-kpi--safe {
  background: var(--surface-safe, #f2faf6);
  border-color: var(--surface-safe-border, #c8e5d8);
}
.risk-kpi--safe b {
  color: var(--pos-ink, #14533c);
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
