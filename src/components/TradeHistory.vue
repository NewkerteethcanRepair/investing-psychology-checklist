<template>
  <section
    id="history-view"
    class="view"
  >
    <p class="privacy">
      回看开单前的判断，记下实际动作和下次想改的一件事。需要对照盈亏时，可直接导入 OKX 导出的仓位历史 CSV。
    </p>
    <div class="history-head">
      <h2>决策复盘</h2>
      <label class="secondary position-import">导入 OKX 仓位 CSV <input
        id="position-csv"
        type="file"
        accept=".csv,text/csv"
        multiple
      ></label>
      <button
        id="clear-journal"
        class="danger"
        type="button"
      >
        清空浏览器和云端复盘记录
      </button>
      <div class="filters">
        <select
          id="record-type-filter"
          aria-label="记录类型"
        >
          <option value="all">
            全部记录
          </option>
          <option
            value="decision"
            selected
          >
            心理判断与复盘
          </option>
          <option value="execution">
            OKX 仓位与执行记录
          </option>
          <option value="position">
            OKX 仓位历史
          </option>
          <option value="order">
            按 OKX 委托整理的交易
          </option>
        </select>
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
    <p class="privacy">
      OKX 仓位按平仓或最近更新日期筛选，委托整理的交易按最后一次委托日期筛选。
    </p>
    <p
      id="position-import-status"
      role="status"
    />
    <slot />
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
