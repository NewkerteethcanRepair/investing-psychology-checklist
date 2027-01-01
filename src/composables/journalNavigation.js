// Reactive navigation & cross-module session bridge so Vue modules never poke global DOM selectors.
import { reactive } from 'vue';

export const journalNav = reactive({
  activeTab: 'history-view',
  entryComposerOpen: false,
  cloudSignedIn: false,
  previewDemo: false,
  entryPrefill: null,
  focusTrade: null,
  openLoginSeq: 0,
  inspectHandler: null,

  setTab(tabId) {
    if (!tabId) return;
    if (tabId === 'new-view') {
      this.activeTab = 'history-view';
      this.entryComposerOpen = true;
      return;
    }
    this.activeTab = tabId;
  },

  openEntryComposer() {
    this.activeTab = 'history-view';
    this.entryComposerOpen = true;
  },

  closeEntryComposer() {
    this.entryComposerOpen = false;
  },

  toggleEntryComposer() {
    this.activeTab = 'history-view';
    this.entryComposerOpen = !this.entryComposerOpen;
  },

  setSessionFlags({ cloudSignedIn, previewDemo } = {}) {
    if (typeof cloudSignedIn === 'boolean') this.cloudSignedIn = cloudSignedIn;
    if (typeof previewDemo === 'boolean') this.previewDemo = previewDemo;
  },

  requestLogin() {
    this.openLoginSeq++;
  },

  prefillEntry(symbol, direction = '', details = null) {
    const clean = String(symbol || '').trim();
    if (!clean) return;
    const dir = direction === '做多' || direction === '做空' ? direction : '';
    this.activeTab = 'history-view';
    this.entryComposerOpen = true;
    this.entryPrefill = {
      symbol: clean,
      direction: dir,
      details: details && typeof details === 'object' ? { ...details } : null,
      seq: Date.now(),
    };
  },

  locateTrade(tradeId, { view = 'history-view' } = {}) {
    if (!tradeId) return;
    if (typeof this.inspectHandler === 'function') {
      this.inspectHandler(tradeId, { view });
      return;
    }
    this.activeTab = view;
    this.focusTrade = { id: tradeId, view, seq: Date.now() };
  },
});
