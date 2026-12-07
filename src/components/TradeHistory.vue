<template>
  <section
    id="history-view"
    class="view"
  >
    <p class="privacy">
      回看当时的判断和计划，记下实际动作与当时预期的盈亏。
    </p>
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
          class="search"
          placeholder="搜索标的或内容"
        ><select id="status-filter">
          <option value="all">
            全部状态
          </option>
          <option value="skipped">
            已跳过机会
          </option>
          <option value="planned">
            计划中
          </option>
          <option value="open">
            持仓中
          </option>
          <option value="closed">
            已结束
          </option>
          <option value="cancelled">
            已取消
          </option>
        </select><select
          id="review-filter"
          aria-label="复盘状态"
        >
          <option value="all">
            全部复盘状态
          </option><option value="pending">
            待复盘
          </option>
        </select><select id="sort-filter">
          <option value="newest">
            最新优先
          </option>
          <option value="oldest">
            最早优先
          </option>
        </select>
      </div>
    </div>
    <div class="analysis-filters">
      <TradeDateFilter
        v-model:from="journalDates.historyFrom"
        v-model:to="journalDates.historyTo"
        label="复盘日期"
      />
    </div>
    <div
      id="trade-list"
      class="trade-list"
    />
  </section>
</template>

<script setup>
import TradeDateFilter from './TradeDateFilter.vue';
import { journalDates } from '../composables/journalDates';
</script>

<style scoped>
.backfill-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
}
</style>
