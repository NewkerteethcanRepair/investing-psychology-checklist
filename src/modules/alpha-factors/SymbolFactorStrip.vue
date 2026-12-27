<template>
  <div
    v-if="items.length"
    class="factor-strip-list"
    :class="mode === 'holding' ? 'factor-strip-list--holding' : 'factor-strip-list--entry'"
  >
    <div
      v-for="item in items"
      :key="item.key"
      class="factor-strip"
      :class="mode === 'holding' ? 'factor-strip--holding' : 'factor-strip--entry'"
    >
      <div class="factor-strip-head">
        <div class="factor-strip-badges">
          <strong
            v-if="mode === 'entry'"
            class="factor-strip-symbol"
          >{{ item.symbol }}</strong>
          <span
            v-else
            class="factor-strip-label"
          >{{ item.live ? '1D日线因子' : '开仓因子快照' }}</span>

          <el-tag
            size="small"
            type="info"
            effect="plain"
          >
            {{ item.assetClass === 'stock' ? '股票 5 因子' : `加密 ${item.allFactors?.length || 11} 因子` }}
          </el-tag>

          <el-tag
            v-if="item.isDemo"
            size="small"
            type="warning"
            effect="light"
          >
            演示
          </el-tag>

          <el-tag
            v-if="Number.isFinite(item.score)"
            size="small"
            :type="scoreTagType(item.score)"
            effect="light"
          >
            {{ item.live ? '综合分' : '开仓分' }} {{ item.score.toFixed(1) }}
          </el-tag>

          <span
            v-if="item.delta !== null"
            class="factor-strip-delta"
            :class="deltaTone(item.delta)"
          >
            开仓 {{ item.entryScore.toFixed(1) }} → {{ item.score.toFixed(1) }} ({{ formatDelta(item.delta) }})
          </span>

          <el-tag
            v-if="item.rangeText"
            size="small"
            :type="rangeTagType(item.rangePosition)"
            effect="plain"
          >
            {{ item.rangeText }}
          </el-tag>

          <el-tag
            v-if="item.marketWeather"
            size="small"
            :type="item.marketWeather.tagType || 'info'"
            effect="plain"
          >
            天气·{{ item.marketWeather.label }}
          </el-tag>

          <el-tag
            v-if="item.poolRegime"
            size="small"
            :type="regimeTagType(item.poolRegime.status)"
            effect="plain"
          >
            {{ item.poolRegime.label }}
          </el-tag>

          <el-tag
            v-if="mode === 'holding' && item.hint"
            size="small"
            type="warning"
            effect="light"
          >
            {{ item.hint.short }}
          </el-tag>
        </div>

        <el-button
          link
          type="primary"
          size="small"
          @click="toggleExpand(item.key)"
        >
          {{ isExpanded(item.key) ? '收起明细' : '展开明细' }}
        </el-button>
      </div>

      <div class="factor-quick-row">
        <span
          v-for="pill in item.quickFactors"
          :key="pill.key"
          class="factor-pill"
        >
          <span class="factor-pill-code">{{ pill.code }}</span>
          <b :class="numTone(pill.value)">{{ formatFactorCompact(pill.value, pill.format) }}</b>
          <small v-if="pill.rank">#{{ pill.rank }}</small>
        </span>
      </div>

      <div
        v-if="mode === 'entry' && item.hint"
        class="factor-strip-hint"
      >
        {{ item.hint.text }}
      </div>

      <div
        v-if="mode === 'entry' && item.timingEval"
        class="timing-box"
        :class="`timing-box--${item.timingEval.tagType}`"
      >
        <div class="timing-head">
          <div class="timing-head-left">
            <span class="timing-title">4H 位置 + 1H 节奏</span>
            <el-tag
              size="small"
              :type="item.timingEval.tagType"
              effect="light"
            >
              {{ item.timingEval.verdictLabel }}
            </el-tag>
            <span
              v-if="item.timing && Number.isFinite(item.timing.price)"
              class="timing-meta"
            >
              现价 {{ formatTimingPrice(item.timing.price) }}
            </span>
          </div>
          <el-button
            link
            type="primary"
            size="small"
            :loading="item.timingLoading"
            @click="refreshTiming(item.symbol)"
          >
            刷新4H/1H
          </el-button>
        </div>
        <ul class="timing-list">
          <li
            v-for="sig in item.timingEval.items"
            :key="sig.key"
            class="timing-item"
            :class="`timing-item--${sig.level}`"
          >
            <span
              class="timing-dot"
              aria-hidden="true"
            />
            <b>{{ sig.label }}：</b>
            <span>{{ sig.text }}</span>
          </li>
        </ul>
      </div>
      <div
        v-else-if="mode === 'entry' && item.timingLoading"
        class="timing-loading"
      >
        正在获取 {{ item.symbol }} 4H/1H 择时位置…
      </div>

      <div
        v-if="isExpanded(item.key)"
        class="factor-detail-box"
      >
        <div class="factor-detail-grid">
          <div
            v-for="f in item.allFactors"
            :key="f.key"
            class="factor-detail-cell"
            :class="{ 'is-observation': f.observationOnly }"
          >
            <div class="factor-detail-top">
              <span>{{ f.code }} · {{ f.category }}<em
                v-if="f.observationOnly"
                class="obs-inline"
              >观察</em></span>
              <small v-if="f.rank">#{{ f.rank }}{{ f.total ? `/${f.total}` : '' }}</small>
            </div>
            <b :class="numTone(f.value)">{{ formatFactorDetailed(f.value, f.format) }}</b>
            <small
              v-if="Number.isFinite(f.percentile)"
              class="factor-detail-sub"
            >
              分位 {{ f.percentile.toFixed(0) }}%
            </small>
            <small
              v-if="f.okxVal !== null && f.bnVal !== null"
              class="factor-detail-sub"
            >
              OKX {{ formatFactorCompact(f.okxVal, f.format) }} · BN {{ formatFactorCompact(f.bnVal, f.format) }}
            </small>
            <small
              v-if="f.meanIC !== null || f.recent30IC !== null"
              class="factor-detail-ic"
            >
              T+{{ item.horizon }} IC · {{ item.lookback }}日
              <span :class="numTone(f.meanIC)">{{ formatIC(f.meanIC) }}</span>
              · 30日
              <span :class="numTone(f.recent30IC)">{{ formatIC(f.recent30IC) }}</span>
              <template v-if="f.recent30Label && f.recent30Status !== 'insufficient'">
                ({{ f.recent30Label }})
              </template>
            </small>
          </div>
        </div>

        <div class="factor-detail-foot">
          <div class="factor-detail-meta">
            <span v-if="item.barDate">最新日线：{{ item.barDate }} (UTC 1D)</span>
            <span v-else-if="item.capturedDate">记录于 {{ item.capturedDate }}</span>
            <span v-if="Number.isFinite(item.atr1dPct)">
              1D ATR(14)：{{ (item.atr1dPct * 100).toFixed(1) }}%
            </span>
            <span v-if="item.entryTimingLabel">
              开仓 4H/1H 择时：<b>{{ item.entryTimingLabel }}</b>
            </span>
            <span v-if="item.assetClass === 'crypto' && Number.isFinite(item.af1118Score)">
              {{ item.scoreMode === 'core' ? 'AF 核心3因子分' : 'AF_1118 5因子分' }}：{{ item.af1118Score.toFixed(1) }}
            </span>
            <span v-if="item.poolRegime">
              池均IC(T+{{ item.horizon }})：{{ item.lookback }}日主
              <b :class="numTone(item.poolRegime.meanICMain)">{{ formatIC(item.poolRegime.meanICMain) }}</b>
              · 近30日辅
              <b :class="numTone(item.poolRegime.meanIC30)">{{ formatIC(item.poolRegime.meanIC30) }}</b>（{{ item.poolRegime.label }}）
            </span>
            <span>综合分={{ item.scoreModeLabel }}{{ item.scoreMode === 'adaptive' ? '' : '（不含 T+N）' }}</span>
          </div>
          <el-button
            v-if="item.live"
            link
            type="primary"
            size="small"
            @click="openInFactorPanel(item.symbol, item.assetClass)"
          >
            去因子排名看透视 →
          </el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, reactive, watch } from 'vue';
import { ElButton, ElTag } from 'element-plus';
import {
  connectFactorNavigation,
  defaultFactorWorkspace,
  ensureEntryTiming,
  ensureFactorPoolsForSymbols,
  formatFactorCompact,
  formatFactorDetailed,
  isAlphaPreviewDemo,
  normalizeFactorSymbol,
  openInFactorPanel,
  rangeTagType,
  scoreTagType,
} from './factorStore.mjs';
import { formatTimingPrice } from './entryTiming.mjs';
import { journalNav } from '../../composables/journalNavigation';

connectFactorNavigation(journalNav);

const props = defineProps({
  mode: {
    type: String,
    default: 'entry',
  },
  symbols: {
    type: Array,
    default: () => [],
  },
  asset: {
    type: String,
    default: '',
  },
  direction: {
    type: String,
    default: '',
  },
  leverage: {
    type: Number,
    default: null,
  },
  entryPrice: {
    type: Number,
    default: null,
  },
  stopPrice: {
    type: Number,
    default: null,
  },
  entrySnapshot: {
    type: Object,
    default: null,
  },
});

function refreshTiming(symbol) {
  void ensureEntryTiming(symbol, { refresh: true, allowDemo: isAlphaPreviewDemo() });
}

const expanded = reactive({});
let preloadTimer = null;

function toggleExpand(key) {
  expanded[key] = !expanded[key];
}

function isExpanded(key) {
  return Boolean(expanded[key]);
}

function numTone(value) {
  if (!Number.isFinite(value) || value === 0) return '';
  return value > 0 ? 'f-pos' : 'f-neg';
}

function deltaTone(delta) {
  if (!Number.isFinite(delta) || Math.abs(delta) < 1) return '';
  return delta > 0 ? 'f-pos' : 'f-neg';
}

function formatDelta(delta) {
  if (!Number.isFinite(delta)) return '';
  const sign = delta > 0 ? '+' : '';
  return sign + delta.toFixed(1);
}

function formatIC(value) {
  if (!Number.isFinite(value)) return '—';
  return (value > 0 ? '+' : '') + value.toFixed(2);
}

function regimeTagType(status) {
  if (status === 'tailwind') return 'success';
  if (status === 'headwind') return 'warning';
  return 'info';
}

const targetSymbols = computed(() => {
  if (props.mode === 'holding') {
    return props.asset ? [props.asset] : [];
  }
  return Array.isArray(props.symbols) ? props.symbols.filter(Boolean) : [];
});

watch(
  targetSymbols,
  list => {
    if (preloadTimer) clearTimeout(preloadTimer);
    if (!list.length) return;
    if (props.mode === 'holding') {
      ensureFactorPoolsForSymbols(list);
      return;
    }
    preloadTimer = setTimeout(() => {
      ensureFactorPoolsForSymbols(list);
      const allowDemo = isAlphaPreviewDemo();
      for (const raw of list.slice(0, 3)) {
        const sym = normalizeFactorSymbol(raw);
        if (sym) void ensureEntryTiming(sym, { allowDemo });
      }
    }, 220);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  if (preloadTimer) clearTimeout(preloadTimer);
});

const items = computed(() => defaultFactorWorkspace.assessSymbols({
  mode: props.mode,
  symbols: targetSymbols.value,
  asset: props.asset,
  direction: props.direction,
  leverage: props.leverage,
  entryPrice: props.entryPrice,
  stopPrice: props.stopPrice,
  entrySnapshot: props.entrySnapshot,
  allowDemo: isAlphaPreviewDemo(),
}));
</script>

<style scoped>
.factor-strip-list {
  display: grid;
  gap: 8px;
}
.factor-strip-list--entry {
  margin-top: 8px;
}
.factor-strip-list--holding {
  margin-top: 2px;
}
.factor-strip {
  display: grid;
  gap: 7px;
  font-size: 12.5px;
  color: var(--ink, #172e28);
}
.factor-strip--entry {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--surface-soft, #f5faf8);
  border: 1px solid var(--surface-tint-border, #d5e6df);
}
.factor-strip--holding {
  padding-top: 10px;
  border-top: 1px dashed var(--line, #d0e2db);
}
.factor-strip-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
}
.factor-strip-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.factor-strip-symbol {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink, #172e28);
}
.factor-strip-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--muted, #57686b);
}
.factor-strip-delta {
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--muted, #57686b);
}
.factor-quick-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 8px;
  align-items: center;
}
.factor-pill {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--surface-subtle, #eef5f2);
  border: 1px solid var(--line-soft, #dce9e3);
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}
.factor-strip--holding .factor-pill {
  background: var(--surface-elevated, #fff);
  border-color: var(--line-soft, #dce9e3);
}
.factor-pill-code {
  font-size: 11.5px;
  color: var(--muted, #57686b);
}
.factor-pill b {
  font-size: 12px;
  font-weight: 700;
}
.factor-pill small {
  font-size: 11px;
  color: var(--muted, #57686b);
}
.factor-strip-hint {
  font-size: 12px;
  color: var(--surface-warn-ink, #9a5b08);
  background: var(--surface-warn, #fff8eb);
  border: 1px solid var(--surface-warn-border, #f0d8a8);
  border-radius: 7px;
  padding: 5px 9px;
  line-height: 1.45;
}
.factor-detail-box {
  display: grid;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--line-soft, #e1ede8);
}
.factor-detail-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(128px, 1fr));
  gap: 6px 8px;
}
.factor-detail-cell {
  display: grid;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--surface-elevated, #fff);
  border: 1px solid var(--line-soft, #e1ede8);
  font-variant-numeric: tabular-nums;
}
.factor-detail-cell.is-observation {
  border-style: dashed;
  opacity: 0.78;
}
.obs-inline {
  margin-left: 4px;
  font-style: normal;
  font-size: 10px;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--surface-subtle, #eef5f2);
  color: var(--muted, #57686b);
}
.factor-detail-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 11.5px;
  color: var(--muted, #57686b);
}
.factor-detail-cell b {
  font-size: 13px;
  font-weight: 700;
}
.factor-detail-sub {
  font-size: 11px;
  color: var(--muted, #57686b);
}
.factor-detail-ic {
  font-size: 10.5px;
  color: var(--muted, #57686b);
  padding-top: 2px;
  border-top: 1px dashed var(--line-soft, #e7f0ec);
}
.factor-detail-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  font-size: 11.5px;
  color: var(--muted, #57686b);
}
.factor-detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
}
.f-pos {
  color: var(--pos-ink, #13734a);
}
.f-neg {
  color: var(--neg-ink, #b42318);
}
.timing-box {
  display: grid;
  gap: 5px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--line-soft, #dce9e3);
  background: var(--surface-elevated, #fff);
  font-size: 12px;
  line-height: 1.45;
}
.timing-box--success {
  border-color: #b7dfc9;
  background: #f4fbf7;
}
.timing-box--warning {
  border-color: #f0d8a8;
  background: #fffaf0;
}
.timing-box--danger {
  border-color: #f3c1bc;
  background: #fff5f4;
}
.timing-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.timing-head-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.timing-title {
  font-weight: 700;
  color: var(--ink, #172e28);
}
.timing-meta {
  font-size: 11.5px;
  color: var(--muted, #57686b);
  font-variant-numeric: tabular-nums;
}
.timing-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 3px;
}
.timing-item {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 4px;
  color: var(--ink, #172e28);
}
.timing-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  margin-right: 2px;
  background: #1a8a56;
}
.timing-item--warn .timing-dot {
  background: #c88a12;
}
.timing-item--danger .timing-dot {
  background: #c5362e;
}
.timing-loading {
  font-size: 11.5px;
  color: var(--muted, #57686b);
}
</style>
