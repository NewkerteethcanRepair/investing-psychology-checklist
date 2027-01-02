import { reactive } from 'vue';
import { journalNav } from './journalNavigation';

async function okxRequest(path, options = {}) {
  const { method = 'GET', body } = options;
  const response = await fetch(`/api/okx${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'error',
    cache: 'no-store',
  }).catch(() => {
    throw new Error('网络连接失败，请稍后重试。');
  });
  const data = await response.json().catch(() => {
    throw new Error(process.env.NODE_ENV === 'development'
      ? '未连接本地 Worker，请运行 npm run worker。'
      : '无法连接 OKX 同步服务，请检查登录状态。');
  });
  if (!response.ok) {
    throw Object.assign(new Error(data.error || 'OKX 同步请求失败。'), { status: response.status });
  }
  return data;
}

let journalRefreshHandler = null;
let journalVersionProvider = null;

async function reconcileRemoteVersion(remoteVersion) {
  if (!remoteVersion || !journalRefreshHandler || !journalVersionProvider) return;
  const localVersion = journalVersionProvider();
  if (localVersion && localVersion !== remoteVersion) {
    await journalRefreshHandler().catch(() => {});
  }
}

export const okxLive = reactive({
  ready: false,
  configured: false,
  source: 'none',
  canStoreInDb: false,
  apiKeyMask: '',
  simulated: false,
  autoSync: true,
  algoDegraded: false,
  livePositions: [],
  accountEquity: null,
  lastSyncAt: '',
  lastStatus: '',
  lastError: '',
  lastAdded: 0,
  lastUpdated: 0,
  loading: false,
  syncing: false,
  refreshingLive: false,
  savingCredentials: false,
  configDialogVisible: false,

  setJournalRefreshHandler(fn) {
    journalRefreshHandler = typeof fn === 'function' ? fn : null;
  },

  setJournalVersionProvider(fn) {
    journalVersionProvider = typeof fn === 'function' ? fn : null;
  },

  applySyncState(syncState) {
    if (!syncState || typeof syncState !== 'object') return;
    if ('lastSyncAt' in syncState) this.lastSyncAt = syncState.lastSyncAt || '';
    if ('lastStatus' in syncState) this.lastStatus = syncState.lastStatus || '';
    if ('lastError' in syncState) this.lastError = syncState.lastError || '';
    if ('lastAdded' in syncState) this.lastAdded = Number(syncState.lastAdded || 0);
    if ('lastUpdated' in syncState) this.lastUpdated = Number(syncState.lastUpdated || 0);
    if (Array.isArray(syncState.livePositions)) this.livePositions = syncState.livePositions;
    if ('accountEquity' in syncState) this.accountEquity = syncState.accountEquity || null;
  },

  reset() {
    this.ready = false;
    this.configured = false;
    this.source = 'none';
    this.canStoreInDb = false;
    this.apiKeyMask = '';
    this.simulated = false;
    this.autoSync = true;
    this.livePositions = [];
    this.accountEquity = null;
    this.lastSyncAt = '';
    this.lastStatus = '';
    this.lastError = '';
    this.lastAdded = 0;
    this.lastUpdated = 0;
  },

  openConfig() {
    if (!journalNav.cloudSignedIn) {
      journalNav.requestLogin();
      return;
    }
    this.configDialogVisible = true;
    if (!this.ready && !this.loading) this.loadStatus().catch(() => {});
  },

  async loadStatus({ refreshLiveIfConfigured = false } = {}) {
    if (!journalNav.cloudSignedIn || journalNav.previewDemo) {
      this.reset();
      return null;
    }
    this.loading = true;
    try {
      const data = await okxRequest('/status');
      this.configured = Boolean(data.configured);
      this.source = data.source || 'none';
      this.canStoreInDb = Boolean(data.canStoreInDb);
      this.apiKeyMask = data.apiKeyMask || '';
      this.simulated = Boolean(data.simulated);
      this.autoSync = data.autoSync !== false;
      this.applySyncState(data.syncState);
      this.algoDegraded = Boolean(this.livePositions.some(p => p?.algoDegraded));
      this.ready = true;
      await reconcileRemoteVersion(data.journalVersion);
      if (refreshLiveIfConfigured && this.configured) {
        this.refreshLive().catch(() => {});
      }
      return data;
    } catch (err) {
      if (err.status === 401) this.reset();
      throw err;
    } finally {
      this.loading = false;
    }
  },

  async refreshLive() {
    if (!this.configured || this.refreshingLive) return null;
    this.refreshingLive = true;
    try {
      const data = await okxRequest('/live');
      this.livePositions = Array.isArray(data.livePositions) ? data.livePositions : [];
      this.accountEquity = data.accountEquity || null;
      this.lastSyncAt = data.syncedAt || this.accountEquity?.fetchedAt || new Date().toISOString();
      this.algoDegraded = Boolean(data.algoDegraded);
      this.lastStatus = 'ok';
      this.lastError = data.algoDegraded ? 'OKX 止盈止损挂单拉取临时受限，已保留上次缓存值。' : '';
      await reconcileRemoteVersion(data.journalVersion);
      return data;
    } catch (err) {
      this.lastStatus = 'error';
      this.lastError = err.message;
      throw err;
    } finally {
      this.refreshingLive = false;
    }
  },

  async syncNow({ pages = 2 } = {}) {
    if (!journalNav.cloudSignedIn) {
      journalNav.requestLogin();
      return null;
    }
    if (!this.configured) {
      this.configDialogVisible = true;
      return null;
    }
    if (this.syncing) return null;
    this.syncing = true;
    try {
      const data = await okxRequest('/sync', { method: 'POST', body: { pages } });
      this.livePositions = Array.isArray(data.livePositions) ? data.livePositions : [];
      this.accountEquity = data.accountEquity || null;
      this.lastSyncAt = data.syncedAt || new Date().toISOString();
      this.algoDegraded = Boolean(data.algoDegraded);
      this.lastStatus = 'ok';
      this.lastError = data.algoDegraded ? 'OKX 止盈止损挂单拉取临时受限，已保留上次缓存值。' : '';
      this.lastAdded = Number(data.added || 0);
      this.lastUpdated = Number(data.updated || 0);
      if (data.journalChanged && journalRefreshHandler) {
        await journalRefreshHandler();
      } else {
        await reconcileRemoteVersion(data.journalVersion);
      }
      return data;
    } catch (err) {
      this.lastStatus = 'error';
      this.lastError = err.message;
      throw err;
    } finally {
      this.syncing = false;
    }
  },

  async saveCredentials(payload) {
    this.savingCredentials = true;
    try {
      const data = await okxRequest('/credentials', { method: 'POST', body: payload });
      this.configured = true;
      this.source = 'db';
      this.apiKeyMask = data.apiKeyMask || '';
      this.simulated = Boolean(data.simulated);
      this.autoSync = data.autoSync !== false;
      this.ready = true;
      if (data.sync) {
        this.livePositions = Array.isArray(data.sync.livePositions) ? data.sync.livePositions : [];
        this.accountEquity = data.sync.accountEquity || null;
        this.lastSyncAt = data.sync.syncedAt || new Date().toISOString();
        this.lastStatus = 'ok';
        this.lastError = '';
        this.lastAdded = Number(data.sync.added || 0);
        this.lastUpdated = Number(data.sync.updated || 0);
        if (data.sync.journalChanged && journalRefreshHandler) {
          await journalRefreshHandler();
        }
      }
      return data;
    } finally {
      this.savingCredentials = false;
    }
  },

  async updateSettings(payload) {
    const data = await okxRequest('/settings', { method: 'POST', body: payload });
    this.autoSync = data.autoSync !== false;
    return data;
  },

  async disconnect() {
    await okxRequest('/credentials', { method: 'DELETE' });
    this.configured = false;
    this.source = 'none';
    this.apiKeyMask = '';
    this.livePositions = [];
    this.accountEquity = null;
    this.lastSyncAt = '';
    this.lastStatus = '';
    this.lastError = '';
    this.lastAdded = 0;
    this.lastUpdated = 0;
  },
});
