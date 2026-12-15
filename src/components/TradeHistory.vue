<template>
  <section
    id="history-view"
    class="view"
  >
    <PortfolioRisk :portfolio="portfolio" />
    <div class="history-head">
      <div class="backfill-toolbar">
        <h2>决策复盘</h2>
        <el-button
          id="create-decision-backfill"
          type="primary"
          plain
        >
          补录决策
        </el-button>
      </div>
      <div class="filters">
        <input
          id="search"
          class="search review-search"
          type="search"
          aria-label="搜索标的或内容"
          placeholder="搜索标的或内容"
        >
        <label class="review-filter">
          <input
            id="review-filter"
            type="checkbox"
          >
          仅待复盘
        </label>
      </div>
    </div>
    <div
      id="trade-list"
      class="trade-list"
    />
  </section>
</template>

<script setup>
import PortfolioRisk from './PortfolioRisk.vue';
defineProps({portfolio: {type: Object, required: true}});
</script>

<style scoped>
.backfill-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
}
.filters { flex-wrap: nowrap; }
.review-search { min-width: 0; }
.review-filter { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; cursor: pointer; }
</style>
