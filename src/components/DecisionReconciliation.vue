<template>
  <section
    id="analysis-view"
    class="view"
  >
    <div class="panel analysis-panel">
      <div class="section-head">
        <div>
          <h2>决策对账</h2>
          <p>对照计划执行情况、实际净盈亏与已归档复盘。</p>
        </div>
        <el-button
          id="open-decision-backfill"
          type="primary"
          plain
        >
          补录决策
        </el-button>
      </div>
      <div class="analysis-filters">
        <TradeDateFilter
          v-model:from="journalDates.from"
          v-model:to="journalDates.to"
          label="决策日期"
        />
      </div>
      <ReviewReport
        :audit="audit"
        section="money"
      />
      <FactorReviewAttribution :audit="audit" />
      <PlanDeviation :audit="audit" />
      <div id="review-reconciliation" />
    </div>
  </section>
</template>

<script setup>
import ReviewReport from './ReviewReport.vue';
import FactorReviewAttribution from './FactorReviewAttribution.vue';
import PlanDeviation from './PlanDeviation.vue';
import TradeDateFilter from './TradeDateFilter.vue';
import { journalDates } from '../composables/journalDates';

defineProps({ audit: { type: Object, required: true } });
</script>
