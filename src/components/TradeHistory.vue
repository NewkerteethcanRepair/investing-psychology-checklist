<template>
  <section
    id="history-view"
    class="view active"
  >
    <div class="workspace-head">
      <div class="workspace-title">
        <h2>交易与复盘</h2>
        <span class="workspace-sub">OKX 实时持仓、开仓计划与平仓复盘一站完成</span>
      </div>
      <div class="workspace-actions">
        <el-button
          type="primary"
          :plain="journalNav.entryComposerOpen"
          @click="journalNav.toggleEntryComposer()"
        >
          {{ journalNav.entryComposerOpen ? '收起开仓表单' : '+ 写开仓计划' }}
        </el-button>
        <el-button
          id="create-decision-backfill"
          type="primary"
          plain
        >
          补录决策
        </el-button>
      </div>
    </div>

    <details
      id="local-drafts"
      class="panel workspace-drafts"
      hidden
    >
      <summary>本机草稿 <span id="draft-count">0</span></summary>
      <div id="draft-list" />
    </details>

    <div
      v-show="journalNav.entryComposerOpen"
      class="composer-shell"
    >
      <div class="composer-bar">
        <strong>记录开仓决策与计划检查</strong>
        <el-button
          link
          type="info"
          size="small"
          @click="journalNav.closeEntryComposer()"
        >
          收起
        </el-button>
      </div>
      <section
        id="decision-check"
        class="panel quick-entry composer-panel"
        aria-label="记录决策与计划检查"
      />
    </div>

    <OkxLivePanel
      :audit="audit"
      :portfolio="portfolio"
      :records="records"
    />

    <PortfolioRisk :portfolio="portfolio" />

    <div class="history-head">
      <div class="backfill-toolbar">
        <h3>{{ okxLive.configured ? '待复盘决策手记' : '进行中与待复盘决策' }}</h3>
        <span
          v-if="okxLive.configured"
          class="history-sub"
        >
          仓位与止盈止损由 OKX 同步，这里仅维护入场依据、心理与平仓复盘
        </span>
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
import OkxLivePanel from './OkxLivePanel.vue';
import PortfolioRisk from './PortfolioRisk.vue';
import { journalNav } from '../composables/journalNavigation';
import { okxLive } from '../composables/okxLive.mjs';

defineProps({
  portfolio: { type: Object, required: true },
  audit: { type: Object, required: true },
  records: { type: Array, default: () => [] },
});
</script>

<style scoped>
.workspace-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.workspace-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.workspace-title h2 {
  margin: 0;
}
.workspace-sub {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.workspace-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.workspace-drafts {
  margin-bottom: 12px;
}
.composer-shell {
  margin-bottom: 14px;
  border: 1px solid var(--el-color-primary-light-5);
  border-radius: 12px;
  overflow: hidden;
  background: var(--el-bg-color);
}
.composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 14px;
  background: var(--el-color-primary-light-9);
  border-bottom: 1px solid var(--el-border-color-lighter);
  font-size: 13.5px;
}
.composer-panel {
  margin: 0;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}
.backfill-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
}
.backfill-toolbar h3 {
  margin: 0;
  font-size: 16px;
}
.history-sub {
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
}
.filters { flex-wrap: nowrap; }
.review-search { min-width: 0; }
.review-filter { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; cursor: pointer; }
@media (max-width: 640px) {
  .workspace-sub {
    display: none;
  }
}
</style>
