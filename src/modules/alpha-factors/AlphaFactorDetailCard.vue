<template>
  <section class="alpha-block">
    <div class="block-head">
      <div>
        <h3>2. 单标的 {{ assetClass === 'stock' ? `AF_1118 ${activeFactorMeta.length} 因子` : `AF_1118+ ${activeFactorMeta.length} 因子` }}透视面板</h3>
        <small>展示 OKX 最新日线各因子读数、池内横截面分位，并按当前「{{ tradeSide === 'short' ? '看空' : '看多' }}」视角评估 4H/1H 入场节奏。</small>
      </div>
      <div class="coin-panel-actions">
        <el-radio-group
          :model-value="tradeSide"
          size="small"
          @update:model-value="emit('update:trade-side', $event)"
        >
          <el-radio-button value="long">
            看多
          </el-radio-button>
          <el-radio-button value="short">
            看空
          </el-radio-button>
        </el-radio-group>
        <el-select
          :model-value="selectedInstId"
          size="small"
          filterable
          style="width: 195px"
          @update:model-value="emit('update:selected-inst-id', $event)"
        >
          <el-option
            v-for="item in sortedCoins"
            :key="item.instId"
            :label="`${item.mcapRank ? '#' + item.mcapRank + ' ' : ''}${item.symbol} (${exchangeBadge(item.exchanges)})`"
            :value="item.instId"
          />
        </el-select>
        <el-button
          size="small"
          :type="tradeSide === 'short' ? 'danger' : 'primary'"
          plain
          @click="emit('send-to-record', coin.symbol)"
        >
          带入「记录决策（{{ activeDirection }}）」
        </el-button>
      </div>
    </div>

    <div class="af-card">
      <div class="af-card-head">
        <div class="af-card-identity">
          <strong>{{ coin.symbol }}</strong>
          <el-tag
            v-if="coin.mcapRank"
            size="small"
            type="info"
            effect="plain"
          >
            {{ assetClass === 'stock' ? '池序号' : '市值' }} #{{ coin.mcapRank }}
          </el-tag>
          <el-tag
            size="small"
            :type="coin.dualExchange ? 'success' : 'info'"
            effect="plain"
          >
            {{ exchangeBadge(coin.exchanges) }}
          </el-tag>
          <el-tag
            :type="rangeTagType(coin.rangePosition)"
            size="small"
            effect="light"
          >
            {{ rangeText(coin.rangePosition) }}
          </el-tag>
        </div>
        <div class="af-card-price">
          <b>{{ formatPrice(coin.close) }}</b>
          <span :class="numTone(coin.change24h)">
            {{ formatPct(coin.change24h, 2, true) }}
          </span>
        </div>
      </div>

      <div class="af-factor-grid">
        <div
          v-for="factor in activeFactorMeta"
          :key="factor.key"
          class="af-factor-item"
          :class="{ 'is-observation': isObservationFactor(factor.key) }"
        >
          <div class="af-factor-top">
            <span>
              {{ factor.category }} · {{ factor.name }}
              <em
                v-if="isObservationFactor(factor.key)"
                class="obs-badge"
              >仅观察</em>
              <em
                v-else-if="isDampedFactor(factor.key)"
                class="obs-badge obs-badge--warn"
              >降权</em>
              <em
                v-else-if="Number.isFinite(factorWeights?.[factor.key])"
                class="obs-badge"
              >权 {{ Math.round(factorWeights[factor.key] * 100) }}%</em>
            </span>
            <el-tag
              v-if="coin.ranks[factor.key]"
              size="small"
              :type="rankTagType(coin.percentiles[factor.key])"
              effect="light"
            >
              #{{ coin.ranks[factor.key] }} / {{ coin.totals[factor.key] }}
            </el-tag>
          </div>
          <b class="af-factor-val">
            {{ formatFactorValue(coin[factor.key], factor.format) }}
          </b>
          <small v-if="Number.isFinite(coin.percentiles[factor.key])">
            横截面分位 {{ coin.percentiles[factor.key].toFixed(0) }}%
          </small>
          <small v-else-if="factor.swapOnly">仅永续合约提供持仓/大户数据</small>
          <small v-else>K 线不足（需 {{ factor.key === 'dti' ? 81 : 21 }} 根）</small>
          <small
            v-if="coin.byExchange.okx && coin.byExchange.binance && factor.key !== 'resmom'"
            class="exchange-split"
          >
            OKX {{ formatFactorCompact(coin.byExchange.okx[factor.key], factor.format) }} · BN {{ formatFactorCompact(coin.byExchange.binance[factor.key], factor.format) }}
          </small>
        </div>
      </div>

      <div
        v-if="timingEval"
        class="af-timing-bar"
        :class="`af-timing-bar--${timingEval.tagType}`"
      >
        <div class="af-timing-head">
          <div class="af-timing-title">
            <strong>4H 位置 + 1H 入场节奏（{{ tradeSide === 'short' ? '做空防追空' : '做多防追高' }}）</strong>
            <el-tag
              size="small"
              :type="timingEval.tagType"
              effect="light"
            >
              {{ timingEval.verdictLabel }}
            </el-tag>
          </div>
          <el-button
            link
            type="primary"
            size="small"
            :loading="timingLoading"
            @click="emit('refresh-timing')"
          >
            刷新 4H/1H
          </el-button>
        </div>
        <ul class="af-timing-list">
          <li
            v-for="sig in timingEval.items"
            :key="sig.key"
            :class="`is-${sig.level}`"
          >
            <span
              class="af-timing-dot"
              aria-hidden="true"
            />
            <b>{{ sig.label }}：</b>{{ sig.text }}
          </li>
        </ul>
        <div
          v-if="timingHint"
          class="af-timing-summary"
        >
          <span v-if="timingHint.pullbackZone">
            回踩参考区：<b>{{ timingHint.pullbackZone }}</b>
          </span>
          <span v-if="timingHint.swingStopPrice !== null && timingHint.swingStopPct !== null">
            1H 结构止损：<b>{{ formatTimingPrice(timingHint.swingStopPrice) }}</b>（-{{ (timingHint.swingStopPct * 100).toFixed(1) }}%）
          </span>
          <span v-if="timingHint.normalDipPct !== null">
            4H 正常洗盘：<b>约 {{ (timingHint.normalDipPct * 100).toFixed(1) }}%</b><template v-if="timingHint.safeLev"> · 防洗盘建议 ≤ <b>{{ timingHint.safeLev }}×</b></template>
          </span>
        </div>
      </div>

      <div class="af-card-foot">
        <span>前 20 日低点：<b>{{ formatPrice(coin.prevLow) }}</b></span>
        <span>前 20 日高点：<b>{{ formatPrice(coin.prevHigh) }}</b></span>
        <span v-if="Number.isFinite(coin.atr14Pct)">
          1D ATR 波动：<b>{{ formatPct(coin.atr14Pct, 1) }}</b>
        </span>
        <span v-if="Number.isFinite(coin.atr4dPct)">
          4D ATR 波动：<b>{{ formatPct(coin.atr4dPct, 1) }}</b>
        </span>
        <span v-if="assetClass === 'crypto' && Number.isFinite(coin.latestTopPosRatio)">
          大户持仓多空比：<b>{{ coin.latestTopPosRatio.toFixed(2) }}</b>
          <template v-if="Number.isFinite(coin.latestAllAcctRatio)">
            （全市场人数 {{ coin.latestAllAcctRatio.toFixed(2) }}）
          </template>
        </span>
        <span v-if="assetClass === 'crypto' && Number.isFinite(coin.latestFundingRate)">
          最新 8h 费率：<b :class="numTone(-coin.latestFundingRate)">{{ formatPct(coin.latestFundingRate, 4, true) }}</b>
        </span>
        <span>{{ scoreMode === 'core' ? 'AF 核心3因子分' : 'AF_1118 5因子分' }}：<b>{{ coin.af1118Score !== null ? coin.af1118Score.toFixed(1) : '—' }}</b></span>
        <span v-if="assetClass === 'crypto'">{{ scoreModeMeta.shortLabel }}综合分：<b>{{ coin.compositeScore !== null ? coin.compositeScore.toFixed(1) : '—' }}</b></span>
        <span v-if="scoreMode !== 'equal'">原版等权对照：<b>{{ coin.equalScore !== null ? coin.equalScore.toFixed(1) : '—' }}</b></span>
        <el-button
          v-if="!timingEval"
          link
          type="primary"
          size="small"
          :loading="timingLoading"
          @click="emit('refresh-timing')"
        >
          按需查看 4H/1H
        </el-button>
      </div>
    </div>
  </section>
</template>

<script setup>
import {
  ElButton,
  ElOption,
  ElRadioButton,
  ElRadioGroup,
  ElSelect,
  ElTag,
} from 'element-plus';
import { OBSERVATION_FACTOR_KEYS } from './evaluation.mjs';
import {
  formatAssetPrice as formatPrice,
  formatFactorCompact,
  formatFactorDetailed as formatFactorValue,
  rangeLabel as rangeText,
  rangeTagType,
} from './factorStore.mjs';
import { formatTimingPrice } from './entryTiming.mjs';
import {
  exchangeBadge,
  formatPct,
  numTone,
  rankTagType,
} from './factorFormat.mjs';

const props = defineProps({
  coin: { type: Object, required: true },
  sortedCoins: { type: Array, required: true },
  selectedInstId: { type: String, required: true },
  tradeSide: { type: String, required: true },
  activeDirection: { type: String, required: true },
  assetClass: { type: String, required: true },
  activeFactorMeta: { type: Array, required: true },
  scoreMode: { type: String, required: true },
  scoreModeMeta: { type: Object, required: true },
  factorWeights: { type: Object, default: () => ({}) },
  timingEval: { type: Object, default: null },
  timingHint: { type: Object, default: null },
  timingLoading: { type: Boolean, default: false },
});

const emit = defineEmits([
  'update:trade-side',
  'update:selected-inst-id',
  'send-to-record',
  'refresh-timing',
]);

const observationSet = new Set(OBSERVATION_FACTOR_KEYS);

function isObservationFactor(key) {
  if (props.scoreMode === 'adaptive') {
    return props.factorWeights?.[key] === 0;
  }
  return props.scoreMode === 'core' && observationSet.has(key);
}

function isDampedFactor(key) {
  return props.scoreMode === 'damped' && observationSet.has(key);
}
</script>

<style scoped>
.alpha-block {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.block-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 10px 16px;
}
.block-head h3 {
  margin: 0 0 3px;
  font-size: 16px;
}
.block-head small {
  color: var(--muted, #57686b);
  font-size: 12.5px;
}
.coin-panel-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.val-pos {
  color: var(--pos-ink, #14533c);
}
.val-neg {
  color: var(--neg-ink, #b42318);
}
.af-card {
  display: grid;
  gap: 14px;
  padding: 16px 18px;
  border-radius: 14px;
  background: var(--surface-tint, #f4faf7);
  border: 1px solid var(--surface-tint-border, #c6e0d5);
}
.af-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.af-card-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.af-card-identity strong {
  font-size: 20px;
}
.af-card-price {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}
.af-card-price b {
  font-size: 19px;
}
.af-factor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 195px), 1fr));
  gap: 10px;
}
.af-factor-item {
  display: grid;
  gap: 4px;
  padding: 11px 13px;
  border-radius: 10px;
  background: var(--surface-elevated, #fff);
  border: 1px solid var(--line-soft, #dbe9e3);
}
.af-factor-item.is-observation {
  border-style: dashed;
  opacity: 0.78;
}
.obs-badge {
  display: inline-block;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: 4px;
  font-style: normal;
  font-size: 10.5px;
  background: var(--surface-subtle, #eef5f2);
  color: var(--muted, #57686b);
}
.obs-badge--warn {
  background: var(--surface-warn, #fff8eb);
  color: var(--surface-warn-ink, #9a5b08);
}
.af-factor-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  color: var(--muted, #57686b);
}
.af-factor-val {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  color: var(--ink, #172e28);
}
.af-factor-item small {
  font-size: 11.5px;
  color: var(--muted, #57686b);
}
.exchange-split {
  padding-top: 3px;
  border-top: 1px dashed var(--line-soft, #e1ebe8);
  font-variant-numeric: tabular-nums;
}
.af-card-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  padding-top: 8px;
  border-top: 1px dashed var(--surface-tint-border, #c6e0d5);
  font-size: 12.5px;
  color: var(--muted, #57686b);
}
.af-card-foot b {
  color: var(--ink, #172e28);
  font-variant-numeric: tabular-nums;
}
.af-timing-bar {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--line-soft, #dbe9e3);
  background: var(--surface-elevated, #fff);
  font-size: 12.5px;
}
.af-timing-bar--success {
  border-color: #b7dfc9;
  background: #f4fbf7;
}
.af-timing-bar--warning {
  border-color: #f0d8a8;
  background: #fffaf0;
}
.af-timing-bar--danger {
  border-color: #f3c1bc;
  background: #fff5f4;
}
.af-timing-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
}
.af-timing-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.af-timing-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
  line-height: 1.45;
  color: var(--ink, #172e28);
}
.af-timing-list li {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 4px;
}
.af-timing-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  margin-right: 3px;
  background: #1a8a56;
}
.af-timing-list li.is-warn .af-timing-dot {
  background: #c88a12;
}
.af-timing-list li.is-danger .af-timing-dot {
  background: #c5362e;
}
.af-timing-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  padding-top: 6px;
  border-top: 1px dashed var(--line-soft, #dbe9e3);
  font-size: 12px;
  color: var(--muted, #57686b);
}
.af-timing-summary b {
  color: var(--ink, #172e28);
  font-variant-numeric: tabular-nums;
}
</style>
