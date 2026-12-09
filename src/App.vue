<template>
  <main class="shell">
    <div class="eyebrow">
      投资心理学 · 个人交易日志
    </div>
    <header>
      <div class="hero">
        <h1>交易心理清单</h1>
        <p>
          想开仓、重新开仓或加仓时，先记下当时的判断。持仓中的调整可以在决策复盘里补记。
        </p>
      </div>
      <div class="top-actions backup-row">
        <button
          id="import-btn"
          class="secondary"
          type="button"
        >
          导入 OKX / 日志备份
        </button>
        <input
          id="import-file"
          class="file-input"
          type="file"
          accept="application/json,.json,text/csv,.csv"
        >
      </div>
    </header>

    <details
      id="cloud-account"
      class="quick-detail"
      open
    >
      <summary>CloudBase 账号</summary>
      <CloudSyncPanel />
    </details>
    <nav
      class="tabs"
      aria-label="交易日志导航"
    >
      <button
        class="tab active"
        data-tab="new-view"
        type="button"
      >
        看单自检
      </button>
      <button
        class="tab"
        data-tab="history-view"
        type="button"
      >
        决策复盘 <span id="history-count">0</span>
      </button>
      <button
        class="tab"
        data-tab="analysis-view"
        type="button"
      >
        决策对账
      </button>
      <button
        class="tab"
        data-tab="orders-view"
        type="button"
      >
        OKX 统计
      </button>
    </nav>

    <section
      id="new-view"
      class="view active"
    >
      <section
        id="decision-check"
        class="panel quick-entry"
        aria-label="看单自检与计划检查"
      />
    </section>

    <TradeHistory />
    <PsychologyAnalysis />
    <DecisionBackfill ref="backfillEditor" />
    <ExitAdjustments ref="adjustmentEditor" />
    <ExitReview ref="exitReviewEditor" />
    <section
      id="orders-view"
      class="view"
    >
      <ExecutionHistory />
    </section>
    <div hidden>
      <div id="quick-record" />
      <div id="trade-form-home">
        <TradeEntryForm />
      </div>
    </div>
    <div
      id="edit-modal"
      class="edit-modal hidden"
      aria-hidden="true"
    >
      <section
        class="edit-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-modal-title"
      >
        <header class="edit-modal-head">
          <h2 id="edit-modal-title">
            编辑当时状态
          </h2>
          <button
            id="close-edit-modal"
            class="quiet"
            type="button"
            aria-label="放弃修改并关闭编辑弹框"
          >
            关闭弹框
          </button>
        </header>
        <div id="edit-modal-content" />
      </section>
    </div>
    <footer
      id="journal-data-actions"
      class="journal-data-actions hidden"
    >
      <details>
        <summary>数据管理</summary>
        <button
          id="clear-journal"
          class="danger"
          type="button"
        >
          清空交易日志与已导入的仓位记录
        </button>
        <p
          id="clear-journal-status"
          role="status"
        />
      </details>
    </footer>
  </main>
</template>

<script>
import { ref } from "vue";
import DecisionBackfill from "./components/DecisionBackfill.vue";
import ExitAdjustments from "./components/ExitAdjustments.vue";
import ExitReview from "./components/ExitReview.vue";
import TradeEntryForm from "./components/TradeEntryForm.vue";
import CloudSyncPanel from "./components/CloudSyncPanel.vue";
import ExecutionHistory from "./components/ExecutionHistory.vue";
import TradeHistory from "./components/TradeHistory.vue";
import useJournal from "./composables/useJournal.js";
import PsychologyAnalysis from "./components/PsychologyAnalysis.vue";

export default {
  name: "App",
  components: { DecisionBackfill, ExitAdjustments, ExitReview, TradeEntryForm, CloudSyncPanel, ExecutionHistory, TradeHistory, PsychologyAnalysis },
  setup() {
    const backfillEditor = ref(null);
    const adjustmentEditor = ref(null);
    const exitReviewEditor = ref(null);
    useJournal(backfillEditor, adjustmentEditor, exitReviewEditor);
    return { backfillEditor, adjustmentEditor, exitReviewEditor };
  },
};
</script>
