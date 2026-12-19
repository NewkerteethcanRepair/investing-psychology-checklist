<template>
  <main class="shell">
    <div class="journal-title-bar">
      <div
        class="eyebrow"
        :lang="headerLanguage"
      >
        <img
          :src="'./journal.svg'"
          alt=""
          width="28"
          height="28"
        >
        {{ headerCopy.eyebrow }}
      </div>
      <el-select
        class="journal-language"
        :model-value="headerLanguage"
        :lang="headerLanguage"
        :aria-label="headerCopy.pickerLabel"
        fit-input-width
        @update:model-value="setHeaderLanguage"
      >
        <template #prefix>
          <span
            class="journal-language-globe"
            aria-hidden="true"
          />
        </template>
        <el-option
          v-for="(copy, language) in headerMessages"
          :key="language"
          :label="copy.languageName"
          :value="language"
        >
          <span class="journal-language-option">
            <span :lang="language">{{ copy.languageName }}</span>
            <span
              v-if="language === headerLanguage"
              aria-hidden="true"
            >✓</span>
          </span>
        </el-option>
      </el-select>
    </div>
    <header>
      <div
        class="hero"
        :lang="headerLanguage"
      >
        <h1>
          {{ headerCopy.title }}
        </h1>
        <p>
          {{ headerCopy.intro }}
        </p>
      </div>
      <div class="top-actions backup-row">
        <el-button id="import-btn">
          导入 OKX / 日志备份
        </el-button>
        <el-button
          id="export-journal"
          type="primary"
          plain
        >
          导出完整备份
        </el-button>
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
      <summary>本机与云端</summary>
      <CloudSyncPanel ref="accountPanel" />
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
        记录决策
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
        data-tab="psych-view"
        type="button"
      >
        心理分析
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
      <details
        id="local-drafts"
        class="panel"
      >
        <summary>本机草稿 <span id="draft-count">0</span></summary>
        <div id="draft-list" />
      </details>
      <section
        id="decision-check"
        class="panel quick-entry"
        aria-label="记录决策与计划检查"
      />
    </section>

    <dialog
      id="decision-dialog"
      aria-labelledby="decision-title"
    >
      <header class="draft-bar">
        <h2 id="decision-title" />
        <button
          type="button"
          class="quiet"
          data-close
        >
          关闭
        </button>
      </header>
      <section class="quick-entry" />
    </dialog>
    <TradeHistory :portfolio="portfolio" />
    <DecisionReconciliation :audit="audit" />
    <PsychologyAnalysis :audit="audit" />
    <DecisionBackfill ref="backfillEditor" />
    <DecisionArchive ref="archiveEditor" />
    <ExitAdjustments ref="adjustmentEditor" />
    <section
      id="orders-view"
      class="view"
    >
      <ExecutionHistory
        :records="executionRecords"
        :audit="audit"
      />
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
import { computed, ref } from "vue";
import DecisionBackfill from "./components/DecisionBackfill.vue";
import DecisionArchive from "./components/DecisionArchive.vue";
import ExitAdjustments from "./components/ExitAdjustments.vue";
import TradeEntryForm from "./components/TradeEntryForm.vue";
import CloudSyncPanel from "./components/CloudSyncPanel.vue";
import ExecutionHistory from "./components/ExecutionHistory.vue";
import TradeHistory from "./components/TradeHistory.vue";
import useJournal from "./composables/useJournal.js";
import DecisionReconciliation from "./components/DecisionReconciliation.vue";
import PsychologyAnalysis from "./components/PsychologyAnalysis.vue";

const headerLanguageKey = "trading-journal-header-language";
const headerMessages = {
  en: {
    languageName: "English",
    pickerLabel: "Title language",
    eyebrow: "Investment psychology · Personal trading journal",
    title: "Trading Psychology Journal",
    intro: "Start with the symbol and add your reasoning later. For past trades, select the original entry time.",
  },
  "zh-CN": {
    languageName: "简体中文",
    pickerLabel: "标题语言",
    eyebrow: "投资心理学 · 个人交易日志",
    title: "交易心理清单",
    intro: "先记标的，稍后补充判断。过去的交易可选择实际开仓时间。",
  },
};

function preferredHeaderLanguage() {
  try {
    const saved = localStorage.getItem(headerLanguageKey);
    return Object.hasOwn(headerMessages, saved) ? saved : "en";
  } catch {
    return "en";
  }
}

export default {
  name: "App",
  components: { DecisionBackfill, DecisionArchive, ExitAdjustments, TradeEntryForm, CloudSyncPanel, ExecutionHistory, TradeHistory, DecisionReconciliation, PsychologyAnalysis },
  setup() {
    const accountPanel = ref(null);
    const backfillEditor = ref(null);
    const archiveEditor = ref(null);
    const adjustmentEditor = ref(null);
    const headerLanguage = ref(preferredHeaderLanguage());
    const headerCopy = computed(() => headerMessages[headerLanguage.value]);

    function setHeaderLanguage(language) {
      if (!Object.hasOwn(headerMessages, language)) return;
      headerLanguage.value = language;
      try {
        localStorage.setItem(headerLanguageKey, language);
      } catch {
        // The switch still works when browser storage is unavailable.
      }
    }

    const { executionRecords, portfolio, audit } = useJournal(backfillEditor, adjustmentEditor, archiveEditor, accountPanel);
    return { audit, portfolio, executionRecords, accountPanel, backfillEditor, adjustmentEditor, archiveEditor, headerLanguage, headerCopy, headerMessages, setHeaderLanguage };
  },
};
</script>

<style scoped>
.journal-title-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.journal-language {
  flex: none;
  width: 126px;
}
.journal-language-globe {
  position: relative;
  display: block;
  width: 15px;
  height: 15px;
  border: 1px solid currentColor;
  border-radius: 50%;
  color: var(--muted);
}
.journal-language-globe::before,
.journal-language-globe::after {
  position: absolute;
  content: "";
}
.journal-language-globe::before {
  inset: 0 3px;
  border-inline: 1px solid currentColor;
  border-radius: 50%;
}
.journal-language-globe::after {
  inset: 50% 0 auto;
  border-top: 1px solid currentColor;
  transform: translateY(-50%);
}
.journal-language-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 7px;
}
</style>
