<template>
  <section
    class="factor-attr-card"
    aria-label="开仓因子快照实盘复盘"
  >
    <div class="factor-attr-head">
      <div class="factor-attr-title">
        <h3>开仓因子快照 × 实盘盈亏复盘</h3>
        <el-tag
          size="small"
          :type="summary.withSnapshotCount ? 'success' : 'info'"
          effect="plain"
          round
        >
          含快照 {{ summary.withSnapshotCount }} / {{ summary.settledCount }} 笔
        </el-tag>
      </div>
      <el-radio-group
        v-if="summary.withSnapshotCount"
        v-model="dimension"
        size="small"
      >
        <el-radio-button value="timing">
          按 4H/1H 择时
        </el-radio-button>
        <el-radio-button value="alignment">
          按顺逆因子
        </el-radio-button>
        <el-radio-button value="weather">
          按大盘天气
        </el-radio-button>
      </el-radio-group>
    </div>

    <p class="factor-attr-headline">
      <strong>结论：</strong>{{ summary.headline }}
    </p>

    <el-table
      v-if="summary.withSnapshotCount && activeRows.length"
      :data="activeRows"
      size="small"
      stripe
      class="factor-attr-table"
    >
      <el-table-column
        label="开仓状态分组"
        min-width="190"
      >
        <template #default="{ row }">
          <el-tag
            :type="row.tagType"
            size="small"
            effect="light"
          >
            {{ row.label }}
          </el-tag>
        </template>
      </el-table-column>

      <el-table-column
        label="笔数 / 胜负"
        width="130"
        align="right"
      >
        <template #default="{ row }">
          <b>{{ row.count }} 笔</b>
          <div class="attr-sub">
            {{ row.wins }} 胜 {{ row.losses }} 负{{ row.flats ? ` ${row.flats} 平` : '' }}
          </div>
        </template>
      </el-table-column>

      <el-table-column
        label="胜率"
        width="88"
        align="right"
      >
        <template #default="{ row }">
          <b :class="row.winRate >= 50 ? 'attr-pos' : 'attr-neg'">{{ row.winRate }}%</b>
        </template>
      </el-table-column>

      <el-table-column
        label="累计净盈亏"
        width="138"
        align="right"
      >
        <template #default="{ row }">
          <b :class="pnlTone(row.net)">{{ formatUsd(row.net) }}</b>
        </template>
      </el-table-column>

      <el-table-column
        label="平均 R"
        width="104"
        align="right"
      >
        <template #default="{ row }">
          <b
            v-if="row.meanR !== null"
            :class="pnlTone(row.meanR)"
          >{{ formatR(row.meanR) }}</b>
          <span
            v-else
            class="attr-sub"
          >—</span>
        </template>
      </el-table-column>
    </el-table>
  </section>
</template>

<script setup>
import { computed, ref } from 'vue';
import { ElRadioButton, ElRadioGroup, ElTable, ElTableColumn, ElTag } from 'element-plus';
import { buildFactorAttribution } from '../composables/factorAttribution.mjs';
import { journalDates } from '../composables/journalDates';
import { signedFormat } from '../composables/decisionFields.mjs';

const props = defineProps({
  audit: { type: Object, required: true },
});

const dimension = ref('timing');

const summary = computed(() => buildFactorAttribution(props.audit.decisions || [], {
  from: journalDates.from,
  to: journalDates.to,
}));

const activeRows = computed(() => {
  if (dimension.value === 'alignment') return summary.value.byAlignment;
  if (dimension.value === 'weather') return summary.value.byWeather;
  return summary.value.byTiming;
});

function pnlTone(value) {
  if (!Number.isFinite(value) || value === 0) return '';
  return value > 0 ? 'attr-pos' : 'attr-neg';
}

function formatUsd(value) {
  return signedFormat.format(Number(value.toFixed(2))) + ' USD';
}

function formatR(value) {
  return signedFormat.format(Number(value.toFixed(2))) + 'R';
}
</script>

<style scoped>
.factor-attr-card {
  display: grid;
  gap: 12px;
  padding: 16px 18px;
  border-radius: 12px;
  background: var(--surface-soft, #f6faf8);
  border: 1px solid var(--line-soft, #dfeae6);
}
.factor-attr-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
}
.factor-attr-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.factor-attr-title h3 {
  margin: 0;
  font-size: 15.5px;
}
.factor-attr-headline {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink, #172e28);
}
.factor-attr-table {
  width: 100%;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--line-soft, #dfeae6);
  font-variant-numeric: tabular-nums;
}
.attr-sub {
  font-size: 11.5px;
  color: var(--muted, #57686b);
}
.attr-pos {
  color: var(--pos-ink, #14533c);
}
.attr-neg {
  color: var(--neg-ink, #b42318);
}
</style>
