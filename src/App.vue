<template>
  <main class="shell">
    <div class="eyebrow">
      投资心理学 · 个人交易日志
    </div>
    <header>
      <div class="hero">
        <h1>交易心理清单</h1>
        <p>
          想开仓、加仓或改止损时，先记下为什么想动、依据是什么。事后回来对照实际行动。
        </p>
      </div>
      <div class="top-actions backup-row">
        <button
          id="export-btn"
          class="secondary"
          type="button"
          title="下载交易日志 JSON，包含自检、复盘和已保存的执行记录"
        >
          导出日志备份
        </button>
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
      <div class="notice">
        未登录时记录保存在当前浏览器；登录后会同步到 CloudBase
        PostgreSQL，同一账号可在不同设备查看。注册账号需要邮箱验证码。页面代码公开，但交易记录保存在数据库，不会写入
        GitHub。
      </div>
    </section>

    <TradeHistory />
    <PsychologyAnalysis />
    <DecisionBackfill ref="backfillEditor" />
    <ExitAdjustments ref="adjustmentEditor" />
    <OrderHistory>
      <ExecutionHistory />
    </OrderHistory>
    <details class="quick-detail">
      <summary>账户与云端同步</summary>
      <CloudSyncPanel />
      <button
        id="clear-journal"
        class="danger"
        type="button"
      >
        清空交易日志与已导入的仓位记录
      </button>
    </details>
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
    <footer class="privacy">
      这是个人记录工具，不会判断市场方向，也不构成投资建议。定期导出 JSON
      备份，避免浏览器数据被清理后丢失。
    </footer>
  </main>
</template>

<script>
import { ref } from "vue";
import DecisionBackfill from "./components/DecisionBackfill.vue";
import ExitAdjustments from "./components/ExitAdjustments.vue";
import TradeEntryForm from "./components/TradeEntryForm.vue";
import CloudSyncPanel from "./components/CloudSyncPanel.vue";
import ExecutionHistory from "./components/ExecutionHistory.vue";
import TradeHistory from "./components/TradeHistory.vue";
import useJournal from "./composables/useJournal.js";
import PsychologyAnalysis from "./components/PsychologyAnalysis.vue";
import OrderHistory from "./components/OrderHistory.vue";

export default {
  name: "App",
  components: { DecisionBackfill, ExitAdjustments, TradeEntryForm, CloudSyncPanel, ExecutionHistory, TradeHistory, PsychologyAnalysis, OrderHistory },
  setup() {
    const backfillEditor = ref(null);
    const adjustmentEditor = ref(null);
    useJournal(backfillEditor, adjustmentEditor);
    return { backfillEditor, adjustmentEditor };
  },
};
</script>
