<template>
  <main class="shell">
    <header class="journal-header">
      <div
        class="journal-brand"
        :lang="headerLanguage"
      >
        <img
          :src="'./journal.svg'"
          alt=""
          width="30"
          height="30"
        >
        <div class="hero">
          <div class="eyebrow">
            {{ headerCopy.eyebrow }}
          </div>
          <h1>{{ headerCopy.title }}</h1>
          <p>{{ headerCopy.intro }}</p>
        </div>
      </div>
      <div class="journal-header-tools">
        <el-button
          class="journal-theme-toggle"
          size="small"
          plain
          :aria-label="themeMode === 'dark' ? headerCopy.switchToLight : headerCopy.switchToDark"
          @click="toggleThemeMode"
        >
          <span
            class="theme-icon"
            aria-hidden="true"
          >{{ themeMode === 'dark' ? '☀' : '☾' }}</span>
          <span class="theme-label">{{ themeMode === 'dark' ? headerCopy.lightLabel : headerCopy.darkLabel }}</span>
        </el-button>
        <el-select
          class="journal-language"
          size="small"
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
    </header>

    <details
      id="cloud-account"
      class="account-bar"
    >
      <summary class="account-bar-summary">
        <span class="account-bar-info">
          <strong
            id="sync-title"
            class="account-pill"
          >日志存储</strong>
          <span
            id="cloud-status"
            class="account-status"
            aria-live="polite"
          >正在读取日志…</span>
        </span>
        <span class="account-toggle">账户与备份 ▾</span>
      </summary>
      <div class="account-bar-body">
        <CloudSyncPanel ref="accountPanel" />
        <div class="account-backup-actions">
          <el-button
            type="success"
            plain
            size="small"
            @click="okxLive.openConfig()"
          >
            {{ okxLive.configured ? 'OKX 实时接入（已连）' : 'OKX 实时接入' }}
          </el-button>
          <el-button
            id="import-btn"
            size="small"
          >
            导入 OKX / 日志备份
          </el-button>
          <el-button
            id="export-journal"
            type="primary"
            plain
            size="small"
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
      </div>
    </details>

    <nav
      class="tabs"
      aria-label="交易日志导航"
    >
      <button
        class="tab active"
        data-tab="history-view"
        type="button"
      >
        交易与复盘 <span id="history-count">0</span>
      </button>
      <button
        class="tab"
        data-tab="factors-view"
        type="button"
      >
        因子排名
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

    <div id="decision-dialog" />
    <TradeHistory
      :portfolio="portfolio"
      :audit="audit"
      :records="executionRecords"
    />
    <DecisionReconciliation :audit="audit" />
    <PsychologyAnalysis :audit="audit" />
    <DecisionBackfill ref="backfillEditor" />
    <DecisionArchive ref="archiveEditor" />
    <ExitAdjustments ref="adjustmentEditor" />
    <OkxConfigDialog />
    <section
      id="orders-view"
      class="view"
    >
      <ExecutionHistory
        :records="executionRecords"
        :audit="audit"
      />
    </section>
    <AlphaFactorPanel />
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
import { computed, ref, watchEffect } from "vue";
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
import AlphaFactorPanel from "./modules/alpha-factors/AlphaFactorPanel.vue";
import OkxConfigDialog from "./components/OkxConfigDialog.vue";
import { okxLive } from "./composables/okxLive.mjs";

const headerLanguageKey = "trading-journal-header-language";
const themeModeKey = "trading-journal-theme";
const headerMessages = {
  en: {
    languageName: "English",
    pickerLabel: "Title language",
    darkLabel: "Dark",
    lightLabel: "Light",
    switchToDark: "Switch to dark mode",
    switchToLight: "Switch to light mode",
    eyebrow: "Investment psychology · Personal trading journal",
    title: "Trading Psychology Journal",
    intro: "Log the decision, review the close, and separate planned results from emotional cost.",
  },
  "zh-CN": {
    languageName: "简体中文",
    pickerLabel: "标题语言",
    darkLabel: "暗黑",
    lightLabel: "浅色",
    switchToDark: "切换暗黑模式",
    switchToLight: "切换浅色模式",
    eyebrow: "投资心理学 · 个人交易日志",
    title: "交易心理清单",
    intro: "先记当下，平仓复盘，看清计划内盈亏与情绪成本。",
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

function preferredThemeMode() {
  try {
    const saved = localStorage.getItem(themeModeKey);
    if (saved === "dark" || saved === "light") return saved;
  } catch { /* ignore */ }
  return "light";
}

export default {
  name: "App",
  components: {
    DecisionBackfill,
    DecisionArchive,
    ExitAdjustments,
    TradeEntryForm,
    CloudSyncPanel,
    ExecutionHistory,
    TradeHistory,
    DecisionReconciliation,
    PsychologyAnalysis,
    AlphaFactorPanel,
    OkxConfigDialog,
  },
  setup() {
    const accountPanel = ref(null);
    const backfillEditor = ref(null);
    const archiveEditor = ref(null);
    const adjustmentEditor = ref(null);
    const headerLanguage = ref(preferredHeaderLanguage());
    const headerCopy = computed(() => headerMessages[headerLanguage.value]);
    const themeMode = ref(preferredThemeMode());

    watchEffect(() => {
      document.title = headerCopy.value.title;
    });

    watchEffect(() => {
      const isDark = themeMode.value === "dark";
      document.documentElement.classList.toggle("dark", isDark);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) themeMeta.setAttribute("content", isDark ? "#0c0f14" : "#f5f7fa");
    });

    function toggleThemeMode() {
      const next = themeMode.value === "dark" ? "light" : "dark";
      themeMode.value = next;
      try {
        localStorage.setItem(themeModeKey, next);
      } catch {
        // The switch still works when browser storage is unavailable.
      }
    }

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
    return {
      audit,
      portfolio,
      executionRecords,
      okxLive,
      accountPanel,
      backfillEditor,
      adjustmentEditor,
      archiveEditor,
      headerLanguage,
      headerCopy,
      headerMessages,
      themeMode,
      toggleThemeMode,
      setHeaderLanguage,
    };
  },
};
</script>

<style scoped>
.journal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.journal-brand {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
}
.journal-brand img {
  flex: none;
  margin-top: 2px;
}
.journal-brand .eyebrow {
  font-size: 12px;
  margin-bottom: 2px;
}
.journal-brand .hero h1 {
  margin: 0;
  font-size: 24px;
  line-height: 1.25;
}
.journal-brand .hero p {
  margin: 3px 0 0;
  font-size: 13.5px;
  color: var(--muted);
}
.journal-header-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  flex: none;
}
.journal-theme-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.theme-icon {
  font-size: 13px;
  line-height: 1;
}
.journal-language {
  flex: none;
  width: 118px;
}
.journal-language-globe {
  position: relative;
  display: block;
  width: 14px;
  height: 14px;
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
.account-bar {
  margin: 0 0 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--card);
  padding: 0 14px;
}
.account-bar-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 0;
  cursor: pointer;
  list-style: none;
  font-size: 13px;
}
.account-bar-summary::-webkit-details-marker {
  display: none;
}
.account-bar-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  min-width: 0;
}
.account-pill {
  flex: none;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--mint);
  color: var(--green-dark);
  font-size: 12px;
  font-weight: 700;
}
.account-status {
  color: var(--muted);
  overflow-wrap: anywhere;
}
.account-toggle {
  flex: none;
  color: var(--green);
  font-weight: 600;
  white-space: nowrap;
}
.account-bar-body {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 0 12px;
  border-top: 1px solid var(--line);
}
.account-backup-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.account-backup-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
@media (max-width: 640px) {
  .journal-header {
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .journal-brand {
    align-items: center;
    gap: 8px;
    flex: 1 1 auto;
    min-width: 0;
  }
  .journal-brand img {
    width: 24px;
    height: 24px;
    margin-top: 0;
  }
  .journal-brand .hero {
    min-width: 0;
  }
  .journal-brand .eyebrow,
  .journal-brand .hero p {
    display: none;
  }
  .journal-brand .hero h1 {
    font-size: 17px;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .journal-header-tools {
    flex-wrap: nowrap;
    gap: 6px;
  }
  .theme-label {
    display: none;
  }
  .journal-language {
    width: 92px;
  }
}
</style>
