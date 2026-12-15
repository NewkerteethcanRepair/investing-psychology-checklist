<template>
  <section id="execution-history">
    <div class="history-head">
      <h2>OKX 仓位与最终盈亏</h2>
      <div class="filters">
        <label class="secondary position-import">导入 OKX 仓位 CSV <input
          id="position-csv"
          type="file"
          accept=".csv,text/csv"
          multiple
        ></label>
        <label class="secondary position-import">导入 OKX 明细 <input
          id="order-import-file"
          type="file"
          accept=".csv,text/csv,.json,application/json"
        ></label>
      </div>
    </div>
    <p
      id="position-import-status"
      role="status"
    />
    <p
      id="order-import-status"
      role="status"
    />
    <div
      id="repair-orders"
      class="notice"
      hidden
    >
      <span id="repair-note" />
      <el-button
        id="repair-save"
        type="primary"
        link
      >
        保存修正
      </el-button>
    </div>
    <div class="analysis-filters">
      <TradeDateFilter
        v-model:from="journalDates.executionFrom"
        v-model:to="journalDates.executionTo"
        label="执行日期"
      />
    </div>
    <p class="privacy">
      仓位按平仓或最近更新日期筛选，委托整理的交易按最后一次委托日期筛选。
    </p>
    <div class="filters">
      <select
        id="execution-type-filter"
        aria-label="执行记录来源"
      >
        <option value="execution">
          全部来源
        </option>
        <option value="position">
          OKX 仓位历史
        </option>
        <option value="order">
          按委托整理的交易
        </option>
      </select>
      <input
        id="execution-search"
        class="search"
        placeholder="搜索标的或内容"
        aria-label="搜索执行记录"
      >
      <select
        id="execution-status-filter"
        aria-label="执行记录状态"
      >
        <option value="all">
          全部状态
        </option>
        <option value="open">
          持仓中
        </option>
        <option value="closed">
          已结束
        </option>
      </select>
      <select
        id="execution-sort-filter"
        aria-label="执行记录排序"
      >
        <option value="newest">
          最新优先
        </option>
        <option value="oldest">
          最早优先
        </option>
      </select>
    </div>
    <TradeSummary />
    <PositionAudit
      :records="records"
      :audit="audit"
    />
    <ProfitChart :records="records" />
    <details
      id="execution-details"
      class="quick-detail"
    >
      <summary>仓位与执行明细</summary>
      <div
        id="execution-list"
        class="trade-list"
      />
    </details>
  </section>
</template>

<script setup>
import PositionAudit from './PositionAudit.vue';
import TradeDateFilter from './TradeDateFilter.vue';
import ProfitChart from './ProfitChart.vue';
import TradeSummary from './TradeSummary.vue';
import { journalDates } from '../composables/journalDates';
defineProps({audit: {type: Object, required: true}, records: {type: Array, required: true}});
</script>
