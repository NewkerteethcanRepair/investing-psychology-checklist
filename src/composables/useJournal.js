import {readMindset, recentTags} from './mindset.mjs';
import { holdingRows } from './portfolio.mjs';
import { shallowRef, shallowReactive, onMounted, reactive } from 'vue';
import { cloudMode, accountRequest } from './account.mjs';
import { $, esc, id, stamp, isExecutionRecord, today, tradeLabel, $$ } from './journalFormat';
import { validateOrderHistory, orderHistoryFromTrades } from './orderHistory.mjs';
import { overlappingExecutions } from './orderExecutions.mjs';
import { journalClient } from './cloudJournal.mjs';
import { localJournal } from './localJournal.mjs';
import { initDecisionCards } from './decisionCards.mjs';
import { parentTradeId, canAttachPositionReview, changesPosition } from './positionReviews.mjs';
import { mountQuickRecord } from './quickRecord';
import { journalDrafts } from './journalDrafts.mjs';
import { mountDecisionCheck } from './decisionCheck';
import { confirmDeletion, notifySaved, notifyWarning } from './journalDialogs';
import { mountTradeList } from './tradeList';
import { mountJournalViews } from './journalViews';
import { mountDecisionEditors } from './decisionEditors';
import { mountTradeEditor } from './tradeEditor';
import { mountTradeEvents } from './tradeEvents';
import { mountJournalTransfer } from './journalTransfer';
import { journalDates } from './journalDates';

export default function useJournal(backfillEditor, adjustmentEditor, archiveEditor, accountPanel) {
  const portfolio = shallowReactive({
    rows: [],
    equity: '',
    floating: '',
    limit: '',
    singleRiskPct: '',
    riskMode: 'principal',
    equityUpdatedAt: '',
    ready: false,
    updateSetting: null,
  });
  const executionRecords = shallowRef([]);
  const audit = shallowReactive({decisions: []});
  onMounted(() => {
    // Keep a single session per mount. Reloads replace arrays, so handlers read through state.
    const state = {
      trades: [],
      orderHistory: null,
      storedOrders: false,
      repairNeeded: false,
      ruleTemplates: [],
      editingId: null,
      archivedEditingId: null,
      journalReady: false,
      writingJournal: false,
      journalUser: null,
      journal: null,
    };

    // 切换模式时整页导航，避免把上一个账号的内存数据带入另一份日志。
    const requested = new URLSearchParams(location.search).get("cloud");
    const preview = process.env.NODE_ENV === "development" && new URLSearchParams(location.search).get("demo") === "1";
    const demo = process.env.NODE_ENV === "development" && preview ? require("./previewJournal.mjs") : null;
    const cloud = !preview && (requested === null ? cloudMode() : requested === "1");
    const destination = preview ? "示例预览" : !cloud ? "本机" : process.env.NODE_ENV === "development" ? "本地 D1" : "云端";
    function notifyJournalSaved(message) {
      notifySaved(message.includes(destination) ? message : `${message}（${destination}）`);
    }
    function setStatus(message) {
      $("#cloud-status").textContent = message;
    }
    function reportError(error) {
      setStatus(destination + "操作失败：" + (error?.message || error));
      if (cloud) $("#cloud-login").classList.remove("hidden");
    }
    async function loadJournal() {
      const data = await state.journal.load();
      const history = data.orders ? validateOrderHistory(data.orders) : orderHistoryFromTrades(data.trades);
      state.journalUser = data.user;
      if (!state.journalReady && !preview) {
        try {
          preferences.favorites = readMindset(JSON.parse(localStorage.getItem(favoriteKey())));
        } catch { preferences.failed = true; }
        try {
          const savedRisk = JSON.parse(localStorage.getItem(riskSettingsKey()) || '{}');
          if (savedRisk && typeof savedRisk === 'object') {
            if (savedRisk.equity != null) portfolio.equity = String(savedRisk.equity);
            if (savedRisk.limit != null) portfolio.limit = String(savedRisk.limit);
            if (savedRisk.singleRiskPct != null) portfolio.singleRiskPct = String(savedRisk.singleRiskPct);
            if (savedRisk.riskMode === 'equity' || savedRisk.riskMode === 'principal') portfolio.riskMode = savedRisk.riskMode;
            if (savedRisk.equityUpdatedAt) portfolio.equityUpdatedAt = String(savedRisk.equityUpdatedAt);
          }
        } catch { /* Ignore unreadable local risk settings */ }
      }
      if (cloud) cloudMode(true);
      state.trades = data.trades;
      state.orderHistory = history;
      state.storedOrders = Boolean(data.orders);
      state.repairNeeded = Boolean(history) && overlappingExecutions(state.trades);
      state.ruleTemplates = data.templates;
      if (!state.journalReady) decisionCheck.restore();
      state.journalReady = true;
      render();
      if (preview) {
        $("#sync-title").textContent = "示例预览";
        setStatus("虚拟数据，仅在本页生效。刷新后重置，不会修改游客或云端日志。");
        return;
      }
      $("#sync-title").textContent = cloud ? destination + "同步" : "游客模式";
      setStatus(cloud
        ? "已登录 " + state.journalUser.email + " · 记录保存到" + destination + "，草稿仅保存在本机。"
        : "记录仅保存在此浏览器。清除网站数据会丢失记录，登录后不会自动上传。");
      $("#cloud-login").classList.toggle("hidden", cloud);
      $("#cloud-user-controls").classList.toggle("hidden", !cloud);
      $("#guest-mode").classList.toggle("hidden", !cloud);
      $("#journal-data-actions").classList.remove("hidden");
    }
    async function runJournalWrite(task) {
      if (!state.journalReady || !state.journalUser) throw new Error("日志尚未就绪，请检查上方存储状态。");
      if (state.writingJournal) throw new Error("另一项保存操作正在进行，请稍后重试。");
      state.writingJournal = true;
      try {
        return await task();
      } finally {
        state.writingJournal = false;
      }
    }
    async function openJournal() {
      try {
        state.journal = preview ? await demo.previewJournal() : cloud ? journalClient() : localJournal();
        await loadJournal();
        if (preview) {
          const initialTab = location.hash === "#orders"
            ? "orders-view"
            : location.hash === "#factors"
              ? "factors-view"
              : "history-view";
          setTab(initialTab);
        }
      } catch (error) {
        if (cloud && error.status === 401) {
          cloudMode(false);
          return window.location.replace("/?cloud=0");
        }
        reportError(error);
        $("#guest-mode").classList.toggle("hidden", !cloud);
        $("#cloud-login").classList.remove("hidden");
      }
    }
    const decisionCards = initDecisionCards({
      $, esc, id, stamp,
      getTrades: () => state.trades.filter(t => !isExecutionRecord(t)),
      getTemplates: () => state.ruleTemplates,
      async saveTemplate(template) {
        await runJournalWrite(async () => {
          const next = [...state.ruleTemplates, template];
          await state.journal.save({templates: next});
          state.ruleTemplates = next;
        });
        notifyJournalSaved("规则模板已保存 · " + template.name);
      },
    });
    async function saveQuickTrade(trade, previous, delta, refresh = render) {
      try {
        await runJournalWrite(async () => {
          const index = previous ? state.trades.indexOf(previous) : 0;
          if (index < 0) throw new Error("记录已更新，请重新打开。");
          const parent = parentTradeId(trade);
          if (parent && (!previous || parentTradeId(previous) !== parent) &&
            !state.trades.some(t => t.id === parent && canAttachPositionReview(t, trade.id))) {
            throw new Error("这笔原交易已不可关联，请重新选择。");
          }
          if (parent && state.trades.some(t => parentTradeId(t) === trade.id)) {
            throw new Error("这笔交易已有加减仓记录，请从卡片内补录新的操作。");
          }
          await state.journal.save({trades: [trade]});
          state.trades.splice(index, previous ? 1 : 0, trade);
        });
        refresh();
        return true;
      } catch (error) {
        reportError(error);
        alert(error.message);
        return false;
      }
    }
    const quickRecord = mountQuickRecord($("#quick-record"), {getTrades: () => state.trades, id, today, stamp, save: saveQuickTrade, notifySaved: notifyJournalSaved});
    async function saveBatch(entries) {
      try {
        await runJournalWrite(async () => {
          await state.journal.save({trades: entries});
          state.trades.unshift(...entries);
        });
      } catch (error) {
        reportError(error);
        alert(error.message);
        return false;
      }
      render();
      return true;
    }
    const draftBox = $("#local-drafts");
    const draftList = $("#draft-list");
    const draftLabels = {backfill: "补录决策", entry: "记录决策", edit: "修改或补充", reentry: "重新开仓", add: "加仓", reduce: "减仓", adjustment: "止盈止损", review: "决策复盘"};
    let draftTimer;
    const drafts = journalDrafts(() => state.journalUser?.id, () => {
      clearTimeout(draftTimer);
      draftTimer = setTimeout(renderDrafts, 180);
    }, demo?.previewStorage());
    function renderDrafts() {
      const entries = drafts.list();
      $("#draft-count").textContent = entries.length;
      draftBox.hidden = entries.length === 0;
      if (!entries.length) {
        draftBox.open = false;
        draftList.replaceChildren();
        return;
      }
      if (!draftBox.open) {
        draftList.replaceChildren();
        return;
      }
      const hint = state.journalUser ? "仅保存在当前浏览器，正式保存后自动移除。" : "正在加载草稿…";
      draftList.innerHTML = `<small>${hint}</small>` + entries.map(({key, draft}) => {
        const [mode, sourceId] = key.split(":");
        const source = state.trades.find(t => t.id === (sourceId || draft.recordId || draft.values?.parentTradeId));
        const assets = [...(draft.queued || []).map(t => t.asset), draft.values?.asset || source?.asset].filter(Boolean);
        const title = assets.join("、") || "未填标的";
        const time = draft.savedAt ? new Date(draft.savedAt).toLocaleString("zh-CN", {hour12:false}) : "";
        const available = mode === "backfill" || mode === "entry" ? !draft.recordId || (source && !source.psychology?.processReview?.archivedAt)
          : source && (mode === "reentry" || !source.psychology?.processReview?.archivedAt);
        return `<div class="draft-row"><div><strong>${esc(title)}</strong> · ${esc(draftLabels[mode] || "其他")}<small>${esc(time)}</small></div>
          ${available ? `<button class="secondary" type="button" data-continue="${esc(key)}">继续填写</button>` : '<small>原记录已归档或不存在</small>'}</div>`;
      }).join("");
    }
    draftBox.addEventListener("toggle", renderDrafts);
    draftList.addEventListener("click", event => {
      const key = event.target.closest("[data-continue]")?.dataset.continue;
      if (!key || !drafts.read(key)) return;
      const [mode, sourceId] = key.split(":");
      if (mode === "backfill") {
        cardEditor.openBackfill();
        return;
      }
      if (mode === "entry") {
        draftBox.open = false;
        decisionCheck.restore();
        $("#decision-check").scrollIntoView({block: "start"});
        return;
      }
      const source = state.trades.find(t => t.id === sourceId);
      if (!source) return;
      if (mode === "review") {
        $("#search").value = "";
        $("#review-filter").checked = false;
        setTab("history-view");
        views.renderHistory();
        editors.openArchive(source);
      } else if (mode === "adjustment") editors.openAdjustments(source);
      else if (mode === "edit" || mode === "reentry") cardEditor.open(source, mode);
      else if (changesPosition(mode)) {
        const parent = parentTradeId(source) ? state.trades.find(t => t.id === parentTradeId(source)) : source;
        if (parent && canAttachPositionReview(parent) && !parent.psychology?.processReview?.archivedAt) cardEditor.open(parent, mode, source);
        else notifyWarning("这笔原交易已不可关联。");
      }
    });
    const favoriteKey = () => 'journal:mindset-favorites:' + state.journalUser.id;
    const riskSettingsKey = () => 'journal:risk-settings:' + state.journalUser.id;
    portfolio.updateSetting = (key, value) => {
      portfolio[key] = value;
      if (key === 'equity') {
        portfolio.equityUpdatedAt = String(value ?? '').trim() ? new Date().toISOString() : '';
      }
      if (key === 'equity' || key === 'singleRiskPct') {
        decisionCheck.refreshSizing();
        cardEditor.refreshSizing();
      }
      if (preview || !state.journalUser || !['equity', 'limit', 'singleRiskPct', 'riskMode'].includes(key)) return;
      try {
        localStorage.setItem(riskSettingsKey(), JSON.stringify({
          equity: portfolio.equity,
          limit: portfolio.limit,
          singleRiskPct: portfolio.singleRiskPct,
          riskMode: portfolio.riskMode,
          equityUpdatedAt: portfolio.equityUpdatedAt,
        }));
      } catch { /* Storage unavailable */ }
    };
    const preferences = reactive({
      favorites: readMindset(), recent: readMindset(), failed: false,
      save(key, values) {
        preferences.favorites[key] = values;
        if (preview || !state.journalUser) return;
        try {
          localStorage.setItem(favoriteKey(), JSON.stringify(preferences.favorites));
          preferences.failed = false;
        } catch { preferences.failed = true; }
      },
    });
    const options = {portfolio, preferences, getTrades: () => state.trades, tradeLabel, esc, id, today, stamp, save: saveQuickTrade, saveBatch, drafts, notifySaved: notifyJournalSaved};
    const decisionCheck = mountDecisionCheck($("#decision-check"), {...options, reopen: trade => cardEditor.open(trade, "reentry")});
    const dialog = $("#decision-dialog");
    const cardEditor = mountDecisionCheck($(".quick-entry", dialog), {...options, dialog, save: async (...args) => {
      const saved = await saveQuickTrade(...args);
      if (saved) decisionCheck.refreshRecord(args[0]);
      return saved;
    }});
    for (const buttonId of ["open-decision-backfill", "create-decision-backfill"]) {
      $("#" + buttonId).addEventListener("click", cardEditor.openBackfill);
    }
    function render() {
      audit.decisions = state.trades.filter(t => !isExecutionRecord(t));
      portfolio.rows = holdingRows(audit.decisions);
      portfolio.ready = state.journalReady;
      preferences.recent = recentTags(state.trades);
      renderDrafts();
      quickRecord.refreshAssets();
      decisionCheck.refreshParents();
      views.renderHistory();
      views.renderExecutions();
      views.renderAnalysis();
    }
    function setTab(tabId) {
      $$(".tab").forEach((b) =>
        b.classList.toggle("active", b.dataset.tab === tabId),
      );
      $$(".view").forEach((v) => v.classList.toggle("active", v.id === tabId));
    }
    async function confirmTradeDeletion(button, message, confirmText) {
      if (button.disabled) return false;
      button.disabled = true;
      const account = state.journalUser?.id;
      try {
        return await confirmDeletion(message, confirmText) && state.journalUser?.id === account;
      } finally {
        button.disabled = false;
      }
    }

    const list = mountTradeList({state, decisionCards});
    const views = mountJournalViews({state, executionRecords, decisionCards, drafts, list});
    const editors = mountDecisionEditors({
      state, saveQuickTrade, render, quickRecord, drafts,
      backfillEditor, archiveEditor, adjustmentEditor,
    });
    audit.backfill = record => {
      if (state.trades.includes(record)) editors.openBackfill(null, record);
    };
    audit.inspect = trade => {
      if (!state.trades.includes(trade)) return;
      if (trade.psychology.processReview?.archivedAt) {
        editors.openArchive(trade, {correctAmounts:true});
        return;
      }
      setTab('history-view');
      $('#search').value = '';
      $('#review-filter').checked = false;
      views.renderHistory();
      const card = $('#trade-list [data-id="' + CSS.escape(trade.id) + '"]');
      card?.scrollIntoView({block:'center'});
      card?.animate([{outline:'3px solid #148678'}, {outline:'3px solid transparent'}], 2200);
    };
    const tradeEditor = mountTradeEditor({
      state, decisionCards, quickRecord, runJournalWrite, render, confirmTradeDeletion,
    });
    mountTradeEvents({
      state, drafts, views, editors, tradeEditor, list, decisionCheck, cardEditor, quickRecord, decisionCards,
      render, setTab, confirmTradeDeletion, saveQuickTrade, runJournalWrite, reportError,
    });
    mountJournalTransfer({
      state, drafts, decisionCheck, runJournalWrite, loadJournal, render, setTab,
      renderExecutions: views.renderExecutions, reportError, setStatus, destination, preview, cloud,
    });

    $("#cloud-login").addEventListener("click", () => {
      if (!state.writingJournal) accountPanel.value.open();
    });
    $("#guest-mode").addEventListener("click", () => {
      if (state.writingJournal) return;
      cloudMode(false);
      window.location.replace("/?cloud=0");
    });
    // 注销后从浏览器的往返缓存返回时，重新验证身份再展示记录。
    window.addEventListener("pageshow", event => {
      if (cloud && event.persisted) window.location.reload();
    });
    $("#cloud-logout").addEventListener("click", async () => {
      if (state.writingJournal) return setStatus("云端保存正在进行，请完成后退出。");
      try {
        await accountRequest("logout");
        cloudMode(false);
        window.location.replace("/");
      } catch {
        setStatus("退出失败，请检查网络后重试。");
      }
    });
    journalDates.trade = today();
    tradeEditor.addPosition();
    render();
    openJournal();
  });
  return {executionRecords, portfolio, audit};
}
