<template>
  <section class="alpha-block">
    <div class="block-head">
      <div>
        <h3>
          3. {{ assetClass === 'stock' ? '股票合约池 · 5 因子' : `加密货币蓝筹池 · ${activeFactorMeta.length} 因子` }}横截面排名
          <el-tag
            size="small"
            :type="tradeSide === 'short' ? 'danger' : 'success'"
            effect="light"
            round
            style="margin-left: 6px; vertical-align: middle"
          >
            {{ tradeSide === 'short' ? '看空后排优先' : '看多前排优先' }}
          </el-tag>
        </h3>
        <small>
          {{ tradeSide === 'short'
            ? '已按综合分/因子从弱到强倒序排布（最弱/散户最拥挤标的排前排），4H/1H 择时自动切换为做空防追空口径（等反弹 4H EMA20 再空）。'
            : '点击任意行查看单标的明细；前 5 候选自动检测 4H/1H 买点（防追高吃回踩），低排名但 SEQ10 + 衍生品/防御转强标的会标出「反转观察」。' }}
        </small>
      </div>
      <div class="coin-table-tools">
        <el-radio-group
          :model-value="tradeSide"
          size="small"
          @update:model-value="emit('update:trade-side', $event)"
        >
          <el-radio-button value="long">
            看多（前排）
          </el-radio-button>
          <el-radio-button value="short">
            看空（后排）
          </el-radio-button>
        </el-radio-group>
        <el-button
          size="small"
          plain
          :loading="batchTimingLoading"
          @click="emit('load-batch-timing')"
        >
          {{ batchTimingLoading ? `扫描 4H/1H (${batchTimingProgress.done}/${batchTimingProgress.total})…` : (tradeSide === 'short' ? '扫描全部 4H/1H 空点' : '扫描全部 4H/1H 买点') }}
        </el-button>
        <el-select
          :model-value="activeCoinSort"
          size="small"
          style="width: 195px"
          @update:model-value="emit('update:active-coin-sort', $event)"
        >
          <el-option
            :label="`${scoreModeMeta.shortLabel}综合分`"
            value="composite"
          />
          <el-option
            v-if="assetClass === 'crypto'"
            :label="scoreMode === 'core' ? `按 AF 核心 (${coreFocusedCount}因子)` : `按 AF_1118 (${coreActiveCount}因子)`"
            value="af1118"
          />
          <el-option
            :label="assetClass === 'stock' ? '按股票池序号' : '按全球市值排名'"
            value="mcap"
          />
          <el-option
            v-for="factor in activeFactorMeta"
            :key="factor.key"
            :label="'按 ' + factor.name"
            :value="factor.key"
          />
        </el-select>
        <el-input
          :model-value="symbolFilter"
          size="small"
          clearable
          :placeholder="assetClass === 'stock' ? '筛选如 NVDA' : '筛选如 BTC / SOL'"
          style="width: 150px"
          @update:model-value="emit('update:symbol-filter', $event)"
        />
      </div>
    </div>

    <el-table
      :data="coins"
      size="small"
      stripe
      highlight-current-row
      class="alpha-table"
      @row-click="row => emit('select-coin', row.instId)"
    >
      <el-table-column
        label="排名"
        width="54"
        align="center"
      >
        <template #default="{ $index }">
          {{ $index + 1 }}
        </template>
      </el-table-column>

      <el-table-column
        :label="assetClass === 'stock' ? '标的 / 来源' : '标的（市值 / 来源）'"
        min-width="156"
        fixed
      >
        <template #default="{ row }">
          <div class="symbol-cell">
            <strong>{{ row.symbol }}</strong>
            <span
              v-if="row.mcapRank"
              class="mcap-badge"
            >
              {{ assetClass === 'stock' ? '#' : '市值#' }}{{ row.mcapRank }}
            </span>
            <el-tag
              size="small"
              :type="row.dualExchange ? 'success' : 'info'"
              effect="plain"
            >
              {{ exchangeBadge(row.exchanges) }}
            </el-tag>
            <el-tooltip
              v-if="row.reversalWatch"
              content="综合分靠后，但 SEQ10 影线确认与反拥挤/防御分位已进入前 30%，可留意早期反转"
              placement="top"
              :show-after="120"
            >
              <el-tag
                size="small"
                type="warning"
                effect="plain"
              >
                反转观察
              </el-tag>
            </el-tooltip>
          </div>
          <div class="cell-sub">
            <template v-if="row.mcapUsd">
              市值 {{ formatMcap(row.mcapUsd) }} ·
            </template>
            均额 {{ formatVolume(row.volCcy24h) }}
          </div>
        </template>
      </el-table-column>

      <el-table-column
        label="日线收盘 / 24h"
        min-width="116"
        align="right"
      >
        <template #default="{ row }">
          <div>{{ formatPrice(row.close) }}</div>
          <small :class="numTone(row.change24h)">{{ formatPct(row.change24h, 2, true) }}</small>
        </template>
      </el-table-column>

      <el-table-column
        :label="assetClass === 'stock' ? `${scoreModeMeta.shortLabel}分` : `${scoreModeMeta.shortLabel} / AF`"
        width="124"
        align="right"
      >
        <template #default="{ row }">
          <b>{{ row.compositeScore !== null ? row.compositeScore.toFixed(1) : '—' }}</b>
          <div
            v-if="assetClass === 'crypto'"
            class="cell-sub"
          >
            {{ scoreMode === 'core' ? `AF${coreFocusedCount}` : `AF${coreActiveCount}` }} {{ row.af1118Score !== null ? row.af1118Score.toFixed(1) : '—' }}
          </div>
          <div
            v-else-if="scoreMode !== 'equal'"
            class="cell-sub"
          >
            等权 {{ row.equalScore !== null ? row.equalScore.toFixed(1) : '—' }}
          </div>
        </template>
      </el-table-column>

      <el-table-column
        :label="tradeSide === 'short' ? '4H/1H 做空提示' : '4H/1H 做多提示'"
        min-width="156"
        align="left"
      >
        <template #default="{ row }">
          <el-tooltip
            v-if="timingHintForRow(row)"
            :content="timingTooltipForRow(row)"
            placement="top"
            :show-after="140"
          >
            <div class="timing-cell">
              <div class="timing-cell-top">
                <el-tag
                  :type="timingHintForRow(row).tagType"
                  size="small"
                  effect="light"
                >
                  {{ timingHintForRow(row).badge }}
                </el-tag>
                <span
                  v-if="timingHintForRow(row).safeLev"
                  class="timing-lev"
                >
                  ≤{{ timingHintForRow(row).safeLev }}×
                </span>
              </div>
              <div
                v-if="timingHintForRow(row).subText"
                class="cell-sub timing-cell-sub"
              >
                {{ timingHintForRow(row).subText }}
              </div>
            </div>
          </el-tooltip>
          <span
            v-else-if="timingLoadingMap[row.symbol]"
            class="cell-sub"
          >
            获取 4H/1H 中…
          </span>
          <el-button
            v-else
            link
            type="primary"
            size="small"
            @click.stop="emit('refresh-coin-timing', row.symbol)"
          >
            查 4H/1H
          </el-button>
        </template>
      </el-table-column>

      <el-table-column
        label="1D / 4D ATR 波动"
        min-width="142"
        align="right"
      >
        <template #default="{ row }">
          <el-tooltip
            v-if="Number.isFinite(row.atr14Pct) || Number.isFinite(row.atr4dPct)"
            :content="atrTooltip(row)"
            placement="top"
            :show-after="150"
          >
            <div class="atr-cell">
              <div>
                <span class="atr-tag">1D</span>
                <b :class="atrTone(row.atr14Pct)">{{ formatPct(row.atr14Pct, 1) }}</b>
              </div>
              <div
                v-if="Number.isFinite(row.atr4dPct)"
                class="cell-sub timing-cell-sub"
              >
                4D {{ formatPct(row.atr4dPct, 1) }}
              </div>
            </div>
          </el-tooltip>
          <span
            v-else
            class="cell-sub"
          >
            —
          </span>
        </template>
      </el-table-column>

      <el-table-column
        v-for="col in visibleFactorColumns"
        :key="col.key"
        :label="col.label"
        :width="col.width"
        align="right"
      >
        <template #default="{ row }">
          <span :class="numTone(row[col.key])">{{ col.format(row[col.key]) }}</span>
          <div class="cell-sub">
            #{{ row.ranks[col.key] || '—' }}
          </div>
        </template>
      </el-table-column>

      <el-table-column
        label="20日价格位置"
        width="124"
        align="center"
      >
        <template #default="{ row }">
          <el-tag
            :type="rangeTagType(row.rangePosition)"
            size="small"
            effect="plain"
          >
            {{ rangeText(row.rangePosition) }}
          </el-tag>
        </template>
      </el-table-column>
    </el-table>
  </section>
</template>

<script setup>
import { computed } from 'vue';
import {
  ElButton,
  ElInput,
  ElOption,
  ElRadioButton,
  ElRadioGroup,
  ElSelect,
  ElTable,
  ElTableColumn,
  ElTag,
  ElTooltip,
} from 'element-plus';
import {
  buildAtrSummary,
  buildTimingRowSummary,
  formatAssetPrice as formatPrice,
  formatFactorDetailed as formatFactorValue,
  rangeLabel as rangeText,
  rangeTagType,
} from './factorStore.mjs';
import {
  exchangeBadge,
  formatFixed,
  formatMcap,
  formatPct,
  formatVolume,
  numTone,
} from './factorFormat.mjs';

const props = defineProps({
  coins: { type: Array, required: true },
  assetClass: { type: String, required: true },
  activeFactorMeta: { type: Array, required: true },
  activeFactorKeySet: { type: Object, required: true },
  scoreMode: { type: String, required: true },
  scoreModeMeta: { type: Object, required: true },
  coreFocusedCount: { type: Number, required: true },
  coreActiveCount: { type: Number, required: true },
  tradeSide: { type: String, required: true },
  activeDirection: { type: String, required: true },
  activeCoinSort: { type: String, required: true },
  symbolFilter: { type: String, required: true },
  batchTimingLoading: { type: Boolean, default: false },
  batchTimingProgress: { type: Object, required: true },
  timingBySymbol: { type: Object, required: true },
  timingLoadingMap: { type: Object, required: true },
});

const emit = defineEmits([
  'update:trade-side',
  'update:active-coin-sort',
  'update:symbol-filter',
  'select-coin',
  'load-batch-timing',
  'refresh-coin-timing',
]);

const visibleFactorColumns = computed(() => {
  const isCrypto = props.assetClass === 'crypto';
  const isCore = props.scoreMode === 'core';
  const keys = props.activeFactorKeySet;
  return [
    { key: 'brk', label: 'BRK20 距前高', width: 110, show: keys.has('brk'), format: v => formatFactorValue(v, 'percent') },
    { key: 'rm12', label: 'RM12 区间迁移', width: 112, show: true, format: v => formatFixed(v, 4) },
    { key: 'seq', label: 'SEQ10 影线确认', width: 116, show: true, format: v => formatFixed(v, 4) },
    { key: 'cmf', label: isCore ? 'CMF20 (观察)' : 'CMF20 资金流', width: 114, show: true, format: v => formatFixed(v, 4) },
    { key: 'dti', label: isCore ? 'DTI (观察)' : 'DTI 尾部改善', width: 110, show: true, format: v => formatFixed(v, 4) },
    { key: 'resmom', label: 'RESMOM20 残差', width: 118, show: isCrypto, format: v => formatFactorValue(v, 'percent') },
    { key: 'oidiv', label: 'OIDIV5 价仓确认', width: 120, show: isCrypto, format: v => formatFactorValue(v, 'percent') },
    { key: 'smartls', label: 'SMARTLS 聪明钱', width: 120, show: isCrypto, format: v => formatFixed(v, 2, true) },
    { key: 'volc', label: 'VOLC 低波蓄势', width: 116, show: isCrypto, format: v => formatFixed(v, 3, true) },
    { key: 'takerimb', label: 'TAKERIMB45 吃单', width: 126, show: isCrypto && keys.has('takerimb'), format: v => formatFactorValue(v, 'percent') },
    { key: 'carry', label: 'CARRY7D 费率反向', width: 128, show: isCrypto, format: v => formatFactorValue(v, 'percent3') },
  ].filter(col => col.show);
});

function timingHintForRow(row) {
  return buildTimingRowSummary(row, props.timingBySymbol[row?.symbol], props.activeDirection);
}

function timingTooltipForRow(row) {
  return timingHintForRow(row)?.fullTooltip || '';
}

function atrTooltip(coin) {
  return buildAtrSummary(coin).tooltip;
}

function atrTone(atrPct) {
  return buildAtrSummary({ atr14Pct: atrPct }).tone;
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
.coin-table-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.alpha-table {
  width: 100%;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--line-soft, #e1ebe8);
}
.alpha-table :deep(.el-table__cell) {
  padding: 10px 6px;
}
.alpha-table :deep(.el-table__row) {
  cursor: pointer;
}
.symbol-cell {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}
.mcap-badge {
  font-size: 11px;
  color: var(--muted, #57686b);
  background: var(--surface-subtle, #eef4f2);
  padding: 1px 5px;
  border-radius: 4px;
}
.cell-sub {
  font-size: 11.5px;
  color: var(--muted, #57686b);
  line-height: 1.35;
}
.val-pos {
  color: var(--pos-ink, #14533c);
}
.val-neg {
  color: var(--neg-ink, #b42318);
}
.val-warn {
  color: var(--surface-warn-ink, #b45309);
}
.atr-cell {
  display: inline-grid;
  justify-items: end;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}
.atr-tag {
  margin-right: 4px;
  font-size: 11px;
  color: var(--muted, #57686b);
}
.timing-cell {
  display: grid;
  gap: 2px;
}
.timing-cell-top {
  display: flex;
  align-items: center;
  gap: 6px;
}
.timing-lev {
  font-size: 11px;
  font-weight: 600;
  color: var(--muted, #57686b);
  font-variant-numeric: tabular-nums;
}
.timing-cell-sub {
  font-variant-numeric: tabular-nums;
}
</style>
