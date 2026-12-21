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
          >{{ item.live ? '1D收盘因子' : '开仓因子快照' }}</span>

          <el-tag
            size="small"
            type="info"
            effect="plain"
          >
            {{ item.assetClass === 'stock' ? '股票 5 因子' : '加密 7 因子' }}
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
        v-if="isExpanded(item.key)"
        class="factor-detail-box"
      >
        <div class="factor-detail-grid">
          <div
            v-for="f in item.allFactors"
            :key="f.key"
            class="factor-detail-cell"
          >
            <div class="factor-detail-top">
              <span>{{ f.code }} · {{ f.category }}</span>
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
            <span v-if="item.barDate">最新日线：{{ item.barDate }} (UTC 1D收盘)</span>
            <span v-else-if="item.capturedDate">记录于 {{ item.capturedDate }}</span>
            <span v-if="item.assetClass === 'crypto' && Number.isFinite(item.af1118Score)">
              AF_1118 5因子分：{{ item.af1118Score.toFixed(1) }}
            </span>
            <span v-if="item.poolRegime">
              池均IC(T+{{ item.horizon }})：{{ item.lookback }}日主
              <b :class="numTone(item.poolRegime.meanICMain)">{{ formatIC(item.poolRegime.meanICMain) }}</b>
              · 近30日辅
              <b :class="numTone(item.poolRegime.meanIC30)">{{ formatIC(item.poolRegime.meanIC30) }}</b>（{{ item.poolRegime.label }}）
            </span>
            <span>综合分=池内等权分位（不含 T+N）</span>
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
  ensureFactorPoolsForSymbols,
  factorDirectionHint,
  factorMetaForClass,
  factorState,
  formatFactorCompact,
  formatFactorDetailed,
  isAlphaPreviewDemo,
  lookupFactorInPools,
  normalizeFactorSymbol,
  openInFactorPanel,
  rangeLabel,
  rangeTagType,
  scoreTagType,
} from './factorStore.mjs';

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
  entrySnapshot: {
    type: Object,
    default: null,
  },
});

const expanded = reactive({});
let preloadTimer = null;

function toggleExpand(key) {
  expanded[key] = !expanded[key];
}

function isExpanded(key) {
  return Boolean(expanded[key]);
}

function formatUtcDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function formatLocalDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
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

const QUICK_KEYS_CRYPTO = ['brk', 'rm12', 'cmf', 'dti', 'carry'];
const QUICK_KEYS_STOCK = ['brk', 'rm12', 'seq', 'cmf', 'dti'];

function buildItemFromMatch(match, direction, entrySnapshot = null) {
  const {
    coin,
    assetClass,
    factorMeta,
    factorStats = {},
    poolRegime = null,
    isDemo,
    latestTs,
    poolSize,
    horizon = 5,
    lookback = 180,
  } = match;
  const quickKeys = assetClass === 'stock' ? QUICK_KEYS_STOCK : QUICK_KEYS_CRYPTO;
  const allFactors = factorMeta.map(m => {
    const okxVal = coin.byExchange?.okx && m.key !== 'resmom' && Number.isFinite(coin.byExchange.okx[m.key])
      ? coin.byExchange.okx[m.key]
      : null;
    const bnVal = coin.byExchange?.binance && m.key !== 'resmom' && Number.isFinite(coin.byExchange.binance[m.key])
      ? coin.byExchange.binance[m.key]
      : null;
    const stats = factorStats[m.key] || {};
    return {
      key: m.key,
      code: m.code,
      category: m.category,
      format: m.format,
      value: coin[m.key],
      rank: coin.ranks?.[m.key] || null,
      total: coin.totals?.[m.key] || poolSize || null,
      percentile: coin.percentiles?.[m.key],
      okxVal,
      bnVal,
      meanIC: Number.isFinite(stats.meanIC) ? stats.meanIC : null,
      recent30IC: Number.isFinite(stats.recent30IC) ? stats.recent30IC : null,
      recent30Status: stats.recent30Status || 'insufficient',
      recent30Label: stats.recent30Label || '',
    };
  });

  const quickFactors = quickKeys
    .map(k => allFactors.find(f => f.key === k))
    .filter(f => f && Number.isFinite(f.value));

  const score = Number.isFinite(coin.compositeScore) ? coin.compositeScore : null;
  const entryScore = Number.isFinite(entrySnapshot?.compositeScore) ? entrySnapshot.compositeScore : null;
  const delta = score !== null && entryScore !== null ? score - entryScore : null;

  return {
    key: `${assetClass}:${coin.symbol}`,
    symbol: coin.symbol,
    assetClass,
    live: true,
    isDemo,
    score,
    af1118Score: Number.isFinite(coin.af1118Score) ? coin.af1118Score : null,
    entryScore,
    delta,
    rangePosition: coin.rangePosition || null,
    rangeText: rangeLabel(coin.rangePosition),
    hint: factorDirectionHint(match, direction),
    poolRegime,
    quickFactors,
    allFactors,
    horizon,
    lookback,
    barDate: formatUtcDate(latestTs),
    capturedDate: '',
  };
}

function buildItemFromSnapshotOnly(snapshot) {
  if (!snapshot || !snapshot.symbol) return null;
  const assetClass = snapshot.assetClass === 'stock' ? 'stock' : 'crypto';
  const factorMeta = factorMetaForClass(assetClass);
  const quickKeys = assetClass === 'stock' ? QUICK_KEYS_STOCK : QUICK_KEYS_CRYPTO;

  const allFactors = factorMeta.map(m => ({
    key: m.key,
    code: m.code,
    category: m.category,
    format: m.format,
    value: snapshot.values?.[m.key],
    rank: snapshot.ranks?.[m.key] || null,
    total: snapshot.poolSize || null,
    percentile: snapshot.percentiles?.[m.key],
    okxVal: null,
    bnVal: null,
    meanIC: null,
    recent30IC: null,
    recent30Status: 'insufficient',
    recent30Label: '',
  }));

  const quickFactors = quickKeys
    .map(k => allFactors.find(f => f.key === k))
    .filter(f => f && Number.isFinite(f.value));

  return {
    key: `snap:${assetClass}:${snapshot.symbol}`,
    symbol: snapshot.symbol,
    assetClass,
    live: false,
    isDemo: false,
    score: Number.isFinite(snapshot.compositeScore) ? snapshot.compositeScore : null,
    af1118Score: Number.isFinite(snapshot.af1118Score) ? snapshot.af1118Score : null,
    entryScore: null,
    delta: null,
    rangePosition: snapshot.rangePosition || null,
    rangeText: rangeLabel(snapshot.rangePosition),
    hint: null,
    poolRegime: null,
    quickFactors,
    allFactors,
    horizon: 5,
    lookback: 180,
    barDate: formatUtcDate(snapshot.latestTs),
    capturedDate: formatLocalDate(snapshot.capturedAt),
  };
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
    }, 220);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  if (preloadTimer) clearTimeout(preloadTimer);
});

const items = computed(() => {
  const allowDemo = isAlphaPreviewDemo();
  if (props.mode === 'holding') {
    const match = lookupFactorInPools(factorState, props.asset, { allowDemo });
    if (match) {
      return [buildItemFromMatch(match, props.direction, props.entrySnapshot)];
    }
    const snapItem = buildItemFromSnapshotOnly(props.entrySnapshot);
    return snapItem ? [snapItem] : [];
  }

  const seen = new Set();
  const matched = [];
  for (const raw of targetSymbols.value) {
    const norm = normalizeFactorSymbol(raw);
    if (!norm || seen.has(norm)) continue;
    const match = lookupFactorInPools(factorState, norm, { allowDemo });
    if (!match) continue;
    seen.add(norm);
    matched.push(buildItemFromMatch(match, props.direction, null));
  }
  return matched;
});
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
</style>
