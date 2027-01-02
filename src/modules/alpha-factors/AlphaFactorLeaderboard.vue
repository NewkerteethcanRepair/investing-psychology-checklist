<template>
  <section class="alpha-block">
    <div class="block-head">
      <div>
        <h3>1. {{ factorCount }} 因子风格与统计检验榜（{{ assetClass === 'stock' ? '股票合约池 · 纯 AF_1118' : '加密货币蓝筹池' }} · 主近 {{ lookback }} 日 / 辅近 30 日 · T+{{ horizon }}）</h3>
        <small>
          主窗口近 {{ lookback }} 日（T+{{ horizon }}，Newey-West lag={{ Math.max(0, horizon - 1) }}）检验长期有效性（仅用已收盘日线），近 30 日 IC 作为当下风格顺逆风辅助参考；下方综合分当前采用「{{ scoreModeMeta.label }}」（{{ scoreModeMeta.description }}）。
        </small>
      </div>
      <el-radio-group
        :model-value="sortBy"
        size="small"
        @update:model-value="emit('update:sort-by', $event)"
      >
        <el-radio-button value="tstat">
          按 NW t 值
        </el-radio-button>
        <el-radio-button value="ic">
          按 Rank IC
        </el-radio-button>
        <el-radio-button value="icir">
          按 ICIR
        </el-radio-button>
        <el-radio-button value="ls">
          按多空收益
        </el-radio-button>
        <el-radio-button value="top5">
          按 Top 5
        </el-radio-button>
      </el-radio-group>
    </div>

    <el-table
      :data="leaderboard"
      row-key="key"
      size="small"
      stripe
      highlight-current-row
      class="alpha-table"
      @row-click="row => emit('select-factor', row)"
    >
      <el-table-column
        label="排名"
        width="58"
        align="center"
      >
        <template #default="{ row }">
          <el-tag
            :type="row.rank === 1 ? 'success' : row.rank <= 2 ? 'primary' : 'info'"
            size="small"
            effect="dark"
            round
          >
            #{{ row.rank }}
          </el-tag>
        </template>
      </el-table-column>

      <el-table-column
        label="因子与维度"
        min-width="190"
      >
        <template #default="{ row }">
          <div class="factor-name-cell">
            <strong>{{ row.name }}</strong>
            <el-tag
              size="small"
              :type="row.extension ? 'warning' : 'info'"
              effect="plain"
            >
              {{ row.extension ? '扩展 · ' + row.category : row.category }}
            </el-tag>
            <el-tag
              size="small"
              :type="factorWeightTagType(row)"
              effect="plain"
            >
              {{ factorWeightLabel(row) }}
            </el-tag>
            <el-tag
              v-if="activeCoinSort === row.key"
              size="small"
              type="success"
              effect="light"
            >
              当前排序
            </el-tag>
          </div>
          <small class="cell-sub">{{ row.description }}</small>
        </template>
      </el-table-column>

      <el-table-column
        label="当期状态"
        width="92"
        align="center"
      >
        <template #default="{ row }">
          <el-tag
            :type="statusTagType(row.status)"
            size="small"
            effect="light"
          >
            {{ row.statusLabel }}
          </el-tag>
        </template>
      </el-table-column>

      <el-table-column
        label="Rank IC（主 / 近30日辅）"
        width="144"
        align="right"
      >
        <template #header>
          <span
            class="sort-col-head"
            :class="{ 'sort-col-active': sortBy === 'ic' }"
            @click="emit('update:sort-by', 'ic')"
          >
            Rank IC（主 / 近30日）<span v-if="sortBy === 'ic'">↓</span>
          </span>
        </template>
        <template #default="{ row }">
          <b :class="numTone(row.meanIC)">{{ formatFixed(row.meanIC, 4, true) }}</b>
          <div class="cell-sub">
            近30日 <span :class="numTone(row.recent30IC)">{{ formatFixed(row.recent30IC, 3, true) }}</span>
            <template v-if="row.recent30Label && row.recent30Status !== 'insufficient'">
              · {{ row.recent30Label }}
            </template>
          </div>
        </template>
      </el-table-column>

      <el-table-column
        label="NW t 值 / p 值"
        width="124"
        align="right"
      >
        <template #header>
          <span
            class="sort-col-head"
            :class="{ 'sort-col-active': sortBy === 'tstat' }"
            @click="emit('update:sort-by', 'tstat')"
          >
            NW t 值 / p 值<span v-if="sortBy === 'tstat'">↓</span>
          </span>
        </template>
        <template #default="{ row }">
          <b :class="row.pValue !== null && row.pValue < 0.05 ? numTone(row.tStat) : ''">
            {{ formatFixed(row.tStat, 2, true) }}
          </b>
          <div class="cell-sub">
            {{ formatPValue(row.pValue) }}（{{ row.periods }}日）
          </div>
        </template>
      </el-table-column>

      <el-table-column
        label="ICIR / IC Std"
        width="118"
        align="right"
      >
        <template #header>
          <el-tooltip
            content="ICIR = Mean IC / IC Std（单期信息比率，未年化）；IC Std = 主窗口内每日截面 Rank IC 的样本标准差"
            placement="top"
            :show-after="120"
          >
            <span
              class="sort-col-head"
              :class="{ 'sort-col-active': sortBy === 'icir' }"
              @click="emit('update:sort-by', 'icir')"
            >
              ICIR / IC Std<span v-if="sortBy === 'icir'">↓</span>
            </span>
          </el-tooltip>
        </template>
        <template #default="{ row }">
          <b :class="numTone(row.icir)">{{ formatFixed(row.icir, 3, true) }}</b>
          <div class="cell-sub">
            Std {{ formatFixed(row.stdIC, 4) }}
          </div>
        </template>
      </el-table-column>

      <el-table-column
        label="多空每期 / 回撤"
        width="138"
        align="right"
      >
        <template #header>
          <span
            class="sort-col-head"
            :class="{ 'sort-col-active': sortBy === 'ls' }"
            @click="emit('update:sort-by', 'ls')"
          >
            多空每期 / 回撤<span v-if="sortBy === 'ls'">↓</span>
          </span>
        </template>
        <template #default="{ row }">
          <b :class="numTone(row.avgLsReturn)">{{ formatPct(row.avgLsReturn, 2, true) }}</b>
          <div class="cell-sub">
            累计 {{ formatPct(row.cumLsReturn, 1, true) }} · 回撤 {{ formatPct(row.currentDrawdown, 1) }}
          </div>
        </template>
      </el-table-column>

      <el-table-column
        label="Top 5 / 后 20%"
        width="118"
        align="right"
      >
        <template #header>
          <span
            class="sort-col-head"
            :class="{ 'sort-col-active': sortBy === 'top5' }"
            @click="emit('update:sort-by', 'top5')"
          >
            Top 5 / 后 20%<span v-if="sortBy === 'top5'">↓</span>
          </span>
        </template>
        <template #default="{ row }">
          <b :class="numTone(row.avgTop5Return)">{{ formatPct(row.avgTop5Return, 2, true) }}</b>
          <div class="cell-sub">
            后20% {{ formatPct(row.avgBottomReturn, 2, true) }}
          </div>
        </template>
      </el-table-column>

      <el-table-column
        label="Top 5 盘中回撤 (MAE)"
        width="138"
        align="right"
      >
        <template #default="{ row }">
          <b class="f-neg">{{ formatPct(row.avgTop5Mae, 2) }}</b>
          <div class="cell-sub">
            跌超4%占 {{ formatPct(row.top5Hit4Rate, 0) }}
          </div>
        </template>
      </el-table-column>

      <el-table-column
        label="当前最强 Top 3"
        min-width="138"
      >
        <template #default="{ row }">
          <div class="top-symbols">
            <el-tag
              v-for="sym in row.topSymbols"
              :key="sym"
              size="small"
              effect="plain"
              class="symbol-pill"
              @click.stop="emit('select-symbol', sym)"
            >
              {{ sym }}
            </el-tag>
          </div>
        </template>
      </el-table-column>
    </el-table>
  </section>
</template>

<script setup>
import {
  ElRadioButton,
  ElRadioGroup,
  ElTable,
  ElTableColumn,
  ElTag,
  ElTooltip,
} from 'element-plus';
import {
  factorWeightLabel,
  factorWeightTagType,
  formatFixed,
  formatPValue,
  formatPct,
  numTone,
  statusTagType,
} from './factorFormat.mjs';

defineProps({
  leaderboard: { type: Array, required: true },
  sortBy: { type: String, required: true },
  assetClass: { type: String, required: true },
  factorCount: { type: Number, required: true },
  lookback: { type: Number, required: true },
  horizon: { type: Number, required: true },
  scoreModeMeta: { type: Object, required: true },
  activeCoinSort: { type: String, required: true },
});

const emit = defineEmits(['update:sort-by', 'select-factor', 'select-symbol']);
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
.sort-col-head {
  cursor: pointer;
  user-select: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.sort-col-head:hover {
  color: var(--accent, #14533c);
}
.sort-col-active {
  color: var(--accent, #14533c);
  font-weight: 700;
}
.factor-name-cell {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}
.cell-sub {
  font-size: 11.5px;
  color: var(--muted, #57686b);
  line-height: 1.35;
}
.top-symbols {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.symbol-pill {
  cursor: pointer;
}
.val-pos {
  color: var(--pos-ink, #14533c);
}
.val-neg {
  color: var(--neg-ink, #b42318);
}
</style>
