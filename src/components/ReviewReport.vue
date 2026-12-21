<template>
  <section
    class="review-report"
    aria-label="复盘核心结论"
  >
    <div
      class="report-grid"
      :class="{ 'report-grid--single': section !== 'all' }"
    >
      <!-- Card 1: Planned vs Wasted Money -->
      <article
        v-if="section === 'all' || section === 'money'"
        class="report-card"
      >
        <div class="report-card-head">
          <h3>冤枉钱 vs 计划内盈亏</h3>
          <el-tag
            size="small"
            type="info"
            effect="plain"
            round
          >
            已结案 {{ report.settledCount }} 笔
          </el-tag>
        </div>

        <div
          v-if="report.settledCount"
          class="bar-list"
        >
          <div class="bar-row">
            <div class="bar-meta">
              <span>按计划执行（{{ report.planned.count }} 笔）</span>
              <strong :class="pnlTone(report.planned.net)">{{ formatUsd(report.planned.net) }}</strong>
            </div>
            <div class="bar-track">
              <div
                class="bar-fill"
                :class="report.planned.net >= 0 ? 'bar-fill--gain' : 'bar-fill--loss'"
                :style="{ width: report.planned.barPct + '%' }"
              />
            </div>
          </div>

          <div class="bar-row">
            <div class="bar-meta">
              <span>执行偏离 / 情绪单（{{ report.deviated.count }} 笔）</span>
              <strong :class="pnlTone(report.deviated.net)">{{ formatUsd(report.deviated.net) }}</strong>
            </div>
            <div class="bar-track">
              <div
                class="bar-fill"
                :class="report.deviated.net >= 0 ? 'bar-fill--warn' : 'bar-fill--loss'"
                :style="{ width: report.deviated.barPct + '%' }"
              />
            </div>
          </div>

          <div
            v-if="report.unplanned.count"
            class="bar-row"
          >
            <div class="bar-meta">
              <span>无计划临时开仓（{{ report.unplanned.count }} 笔）</span>
              <strong :class="pnlTone(report.unplanned.net)">{{ formatUsd(report.unplanned.net) }}</strong>
            </div>
            <div class="bar-track">
              <div
                class="bar-fill"
                :class="report.unplanned.net >= 0 ? 'bar-fill--gain' : 'bar-fill--warn'"
                :style="{ width: report.unplanned.barPct + '%' }"
              />
            </div>
          </div>

          <div
            v-if="report.deviation.excess > 0 || report.deviation.widened > 0"
            class="excess-pills"
          >
            <el-tag
              v-if="report.deviation.excess > 0"
              type="danger"
              effect="light"
              size="small"
            >
              超止损预算多亏 {{ report.deviation.excess.toFixed(2) }} USD（{{ report.deviation.over }} 笔）
            </el-tag>
            <el-tag
              v-if="report.deviation.widened > 0"
              type="warning"
              effect="light"
              size="small"
            >
              放宽过止损 {{ report.deviation.widened }} 笔
            </el-tag>
          </div>
        </div>

        <p class="report-headline">
          <strong>结论：</strong>{{ report.headline }}
        </p>
      </article>

      <!-- Card 2: Top 3 Costliest Habits -->
      <article
        v-if="section === 'all' || section === 'habits'"
        class="report-card"
      >
        <div class="report-card-head">
          <h3>最费钱的 Top 3 心理 / 行为毛病</h3>
          <el-tag
            size="small"
            :type="report.topHabits.length ? 'danger' : 'success'"
            effect="plain"
            round
          >
            {{ report.topHabits.length ? '按累计净亏排序' : '暂无明显亏损毛病' }}
          </el-tag>
        </div>

        <div
          v-if="report.topHabits.length"
          class="bar-list"
        >
          <div
            v-for="item in report.topHabits"
            :key="item.id"
            class="bar-row"
          >
            <div class="bar-meta">
              <span class="habit-label">
                <b>#{{ item.rank }}</b>
                <el-tooltip
                  v-if="item.hint"
                  :content="item.hint"
                  placement="top"
                  :show-after="120"
                >
                  <span class="habit-name habit-name--tip">{{ item.label }}</span>
                </el-tooltip>
                <span
                  v-else
                  class="habit-name"
                >{{ item.label }}</span>
                <el-tag
                  size="small"
                  type="info"
                  effect="plain"
                >
                  {{ item.source }}
                </el-tag>
                <small>{{ item.count }} 笔 · 胜率 {{ item.winRate }}%{{ item.meanR !== null ? ' · ' + formatR(item.meanR) : '' }}</small>
              </span>
              <strong class="negative">{{ formatUsd(item.net) }}</strong>
            </div>
            <div class="bar-track">
              <div
                class="bar-fill"
                :class="item.rank === 1 ? 'bar-fill--loss' : 'bar-fill--warn'"
                :style="{ width: item.barPct + '%' }"
              />
            </div>
          </div>
        </div>

        <p
          v-else
          class="report-empty"
        >
          {{ report.settledCount
            ? '当前筛选内暂未出现累计净亏损的心理或行为标签，继续保持纪律。'
            : '在开仓记录心理状态、平仓勾选心理行为标签并归档盈亏后，这里会自动排出最亏钱的前 3 个毛病。' }}
        </p>
      </article>
    </div>
  </section>
</template>

<script setup>
import { computed } from 'vue';
import { ElTag, ElTooltip } from 'element-plus';
import { journalDates } from '../composables/journalDates';
import { buildReviewReport } from '../composables/reviewReport.mjs';
import { signedFormat } from '../composables/decisionFields.mjs';

const props = defineProps({
  audit: { type: Object, required: true },
  section: { type: String, default: 'all' },
});

const report = computed(() => buildReviewReport(props.audit.decisions, {
  from: journalDates.from,
  to: journalDates.to,
}));

function formatUsd(value) {
  return signedFormat.format(Number(value.toFixed(2))) + ' USD';
}

function formatR(value) {
  return signedFormat.format(Number(value.toFixed(2))) + 'R';
}

function pnlTone(value) {
  return value > 0 ? 'positive' : value < 0 ? 'negative' : '';
}
</script>

<style scoped>
.review-report {
  margin: 14px 0 18px;
}
.report-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
  gap: 14px;
}
.report-grid--single {
  grid-template-columns: minmax(0, 1fr);
}
.report-card {
  background: var(--surface-soft, #f8fbfa);
  border: 1px solid var(--line, #d5e4de);
  border-radius: 14px;
  padding: 16px 18px;
  display: grid;
  gap: 12px;
  align-content: start;
}
.report-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.report-card-head h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ink, #172e28);
}
.bar-list {
  display: grid;
  gap: 11px;
}
.bar-row {
  display: grid;
  gap: 5px;
}
.bar-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 13.5px;
}
.bar-meta strong {
  font-variant-numeric: tabular-nums;
  font-size: 14.5px;
}
.habit-label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.habit-name {
  font-weight: 700;
  color: var(--ink, #172e28);
}
.habit-name--tip {
  text-decoration: underline dashed #7e9b92;
  text-underline-offset: 3px;
  cursor: help;
}
.habit-label small {
  color: var(--muted, #57686b);
  font-size: 12.5px;
}
.bar-track {
  height: 9px;
  border-radius: 999px;
  background: var(--surface-subtle, #e4eeea);
  overflow: hidden;
}
.bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.25s ease;
}
.bar-fill--gain {
  background: #1b7f5a;
}
.bar-fill--loss {
  background: #c83e2b;
}
.bar-fill--warn {
  background: #d97706;
}
.excess-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 2px;
}
.report-headline {
  margin: 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--surface-elevated, #fff);
  border: 1px solid var(--line-soft, #dfeae5);
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--ink, #172e28);
}
.report-empty {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--muted, #57686b);
}
</style>
