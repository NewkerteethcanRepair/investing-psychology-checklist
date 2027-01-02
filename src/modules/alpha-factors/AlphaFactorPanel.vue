<template>
  <section
    id="factors-view"
    class="view"
  >
    <div class="panel alpha-panel">
      <div class="alpha-head">
        <div class="alpha-head-title">
          <div class="alpha-title-row">
            <h2>{{ query.assetClass === 'stock' ? `AF_1118 · OKX 股票 ${activeFactorMeta.length} 因子日线监控` : `AF_1118+ · OKX 加密 ${activeFactorMeta.length} 因子日线监控` }}</h2>
            <el-tag
              type="info"
              effect="plain"
              round
            >
              OKX 1D 日线（UTC 口径）
            </el-tag>
            <el-tag
              v-if="report.coinCount"
              type="success"
              effect="light"
              round
            >
              {{ query.assetClass === 'stock' ? '股票池' : '加密蓝筹池' }} {{ report.coinCount }} 标的
            </el-tag>
          </div>
          <p class="alpha-subtitle">
            {{ query.assetClass === 'stock'
              ? `股票合约池仅使用 AF_1118 已启用因子（${activeFactorCodes}），基于 OKX 日线实时计算，绝不混入加密因子。`
              : `加密货币池默认市值前 15（≥ $30亿且过滤 Meme/空气币），基于 OKX 日线、持仓量 (OI)、大户多空比与资金费率实时计算（当前启用 ${activeFactorMeta.length} 因子：${activeFactorCodes}；暂未启用：BRK20 · TAKERIMB45）。` }}
          </p>
        </div>
        <div class="alpha-head-actions">
          <el-tag
            v-if="meta.source === 'demo'"
            type="warning"
            effect="light"
            round
          >
            {{ guestDemoOnly ? '访客演示模式（登录后解锁 OKX 实时行情）' : '本地演示 Demo' }}
          </el-tag>
          <span
            v-if="updatedLabel"
            class="alpha-meta-time"
          >
            {{ sourceLabel }} · 更新于 {{ updatedLabel }}
          </span>
          <el-button
            plain
            :disabled="loading"
            @click="loadDemo()"
          >
            查看演示 Demo
          </el-button>
          <el-button
            type="primary"
            :loading="loading"
            @click="onRefreshLive()"
          >
            {{ loading ? '拉取 OKX 日线中…' : (guestDemoOnly ? '登录解锁实时数据' : '刷新实时数据') }}
          </el-button>
        </div>
      </div>

      <div class="asset-class-bar">
        <el-radio-group
          v-model="query.assetClass"
          size="default"
          @change="onAssetClassChange()"
        >
          <el-radio-button value="crypto">
            加密货币蓝筹池（{{ cryptoFactorCount }} 因子）
          </el-radio-button>
          <el-radio-button value="stock">
            股票合约池（纯 {{ stockFactorCount }} 因子）
          </el-radio-button>
        </el-radio-group>
        <small class="asset-class-note">
          {{ query.assetClass === 'stock'
            ? `股票合约仅使用 AF_1118 启用因子（${stockFactorCount} 因子），剔除加密专属衍生品与残差动量因子，与加密货币完全隔离。`
            : '已剔除美股合约、大宗商品、稳定币及 Meme 垃圾币（SHIB/PEPE/WIF 等，保留 DOGE），默认按全球市值门槛筛选主流蓝筹。' }}
        </small>
      </div>

      <div class="alpha-controls">
        <div class="control-item">
          <label>合约 / 现货</label>
          <el-select
            v-model="query.instType"
            size="small"
            @change="onQueryChange()"
          >
            <el-option
              label="永续合约 (SWAP)"
              value="SWAP"
            />
            <el-option
              label="现货 (SPOT)"
              value="SPOT"
            />
          </el-select>
        </div>

        <div class="control-item">
          <label>{{ query.assetClass === 'stock' ? '股票池数量' : '加密蓝筹池' }}</label>
          <el-select
            v-model="query.limit"
            size="small"
            @change="onQueryChange()"
          >
            <el-option
              v-if="query.assetClass === 'crypto'"
              label="市值前 15（主流蓝筹）"
              :value="15"
            />
            <el-option
              :label="query.assetClass === 'stock' ? '股票前 20' : '市值前 20'"
              :value="20"
            />
            <el-option
              v-if="query.assetClass === 'crypto'"
              label="市值前 30"
              :value="30"
            />
          </el-select>
        </div>

        <div
          v-if="query.assetClass === 'crypto'"
          class="control-item"
        >
          <label>最低市值门槛</label>
          <el-select
            v-model="query.minMarketCapUsd"
            size="small"
            @change="onQueryChange()"
          >
            <el-option
              label="≥ $30 亿（蓝筹）"
              :value="3000000000"
            />
            <el-option
              label="≥ $10 亿"
              :value="1000000000"
            />
            <el-option
              label="不限市值"
              :value="0"
            />
          </el-select>
        </div>

        <div class="control-item">
          <label>主评估窗口（辅近30日）</label>
          <el-select
            v-model="evalOpts.lookback"
            size="small"
          >
            <el-option
              label="近 180 日（推荐）"
              :value="180"
            />
            <el-option
              label="近 120 日"
              :value="120"
            />
            <el-option
              label="近 60 日"
              :value="60"
            />
            <el-option
              label="近 30 日"
              :value="30"
            />
          </el-select>
        </div>

        <div class="control-item">
          <label>收益检验周期</label>
          <el-select
            v-model="evalOpts.horizon"
            size="small"
          >
            <el-option
              label="T+5（5日波段 · 推荐）"
              :value="5"
            />
            <el-option
              label="T+3（短波段）"
              :value="3"
            />
            <el-option
              label="T+7（周频）"
              :value="7"
            />
            <el-option
              label="T+1（次日）"
              :value="1"
            />
          </el-select>
        </div>

        <div class="control-item">
          <label>综合分权重模式</label>
          <el-select
            v-model="evalOpts.scoreMode"
            size="small"
          >
            <el-option
              label="实盘有效加权（推荐 · 按 NW t 值）"
              value="adaptive"
            />
            <el-option
              label="大盘天气自适应"
              value="regime"
            />
            <el-option
              label="核心聚焦（CMF/DTI 仅观察）"
              value="core"
            />
            <el-option
              label="核心加权（CMF/DTI 降权 0.25×）"
              value="damped"
            />
            <el-option
              label="原版等权（全因子均权）"
              value="equal"
            />
          </el-select>
        </div>

        <div class="control-item control-item--wide">
          <label>自定义标的（留空按当前品类默认池）</label>
          <div class="custom-symbols-row">
            <el-input
              v-model="query.symbols"
              size="small"
              clearable
              :placeholder="query.assetClass === 'stock' ? '如 NVDA, TSLA, AAPL, MSFT, COIN' : '如 BTC, ETH, SOL, DOGE, SUI'"
              @keyup.enter="onQueryChange()"
            />
            <el-button
              size="small"
              plain
              :loading="loading"
              @click="onQueryChange()"
            >
              应用
            </el-button>
          </div>
        </div>
      </div>

      <div class="alpha-switches">
        <el-switch
          v-if="query.assetClass === 'crypto'"
          v-model="query.excludeMeme"
          size="small"
          active-text="过滤 Meme / 空气币（SHIB/PEPE 等，保留 DOGE）"
          @change="onQueryChange()"
        />
        <el-switch
          v-model="evalOpts.closedOnly"
          size="small"
          active-text="仅已收盘日线"
        />
        <el-switch
          v-model="evalOpts.weightRecent"
          size="small"
          active-text="近期 K 线加权（CMF20·SEQ10）"
        />
        <div
          v-if="evalOpts.weightRecent"
          class="halflife-control"
        >
          <span>半衰期（日）</span>
          <el-input-number
            v-model="evalOpts.halfLifeBars"
            size="small"
            :min="0.5"
            :max="20"
            :step="0.5"
          />
        </div>
        <span
          v-if="latestBarLabel"
          class="latest-bar-label"
        >
          最新日线：{{ latestBarLabel }}
        </span>
      </div>

      <el-alert
        v-if="meta.warning"
        type="warning"
        :closable="false"
        show-icon
        :title="meta.warning"
      />

      <el-alert
        v-if="error"
        type="error"
        :closable="false"
        show-icon
        :title="error"
      >
        <template #default>
          <el-button
            link
            type="primary"
            size="small"
            @click="loadDemo()"
          >
            先加载内置{{ query.assetClass === 'stock' ? '股票合约' : '加密货币' }}演示 Demo 看看效果 →
          </el-button>
        </template>
      </el-alert>

      <div
        v-if="!rawCoins.length && !loading && !error"
        class="alpha-empty"
      >
        <p>拉取 OKX 日线与衍生品数据实时计算，或点击「查看演示 Demo」立即预览 {{ activeFactorMeta.length }} 因子统计检验与单币透视。</p>
        <div class="alpha-empty-actions">
          <el-button
            plain
            @click="loadDemo()"
          >
            查看演示 Demo
          </el-button>
          <el-button
            type="primary"
            @click="onRefreshLive()"
          >
            拉取 OKX 实时数据
          </el-button>
        </div>
      </div>

      <template v-if="report.coinCount">
        <div
          v-if="report.marketWeather"
          class="weather-bar"
          :class="`weather-bar--${report.marketWeather.state}`"
        >
          <div class="weather-bar-main">
            <el-tag
              :type="report.marketWeather.tagType"
              size="small"
              effect="dark"
              round
            >
              实时天气 · {{ report.marketWeather.label }}
            </el-tag>
            <span class="weather-bar-text">{{ report.marketWeather.summary }}</span>
          </div>
          <el-tooltip
            :content="weatherRuleTooltip"
            placement="top"
            :show-after="120"
          >
            <span class="weather-bar-rule">
              {{ evalOpts.scoreMode === 'regime'
                ? '已按天气切换配比 · 查看判定规则'
                : evalOpts.scoreMode === 'adaptive'
                  ? (report.adaptiveFallback ? '无正 t 值因子 · 已回退天气配比' : '当前按实盘 NW t 值配权 · 天气作仓位参考')
                  : '当前非天气模式 · 仅作参考' }}
            </span>
          </el-tooltip>
        </div>

        <AlphaFactorLeaderboard
          v-model:sort-by="leaderboardSortBy"
          :leaderboard="sortedLeaderboard"
          :asset-class="query.assetClass"
          :factor-count="activeFactorMeta.length"
          :lookback="evalOpts.lookback"
          :horizon="evalOpts.horizon"
          :score-mode-meta="activeScoreModeMeta"
          :active-coin-sort="activeCoinSort"
          @select-factor="onSelectFactor"
          @select-symbol="selectCoinBySymbol"
        />

        <AlphaFactorDetailCard
          v-if="selectedCoin"
          v-model:selected-inst-id="selectedInstId"
          v-model:trade-side="tradeSide"
          :coin="selectedCoin"
          :sorted-coins="sortedCoins"
          :active-direction="activeDirection"
          :asset-class="query.assetClass"
          :active-factor-meta="activeFactorMeta"
          :score-mode="evalOpts.scoreMode"
          :score-mode-meta="activeScoreModeMeta"
          :factor-weights="report.factorWeights"
          :timing-eval="selectedTimingEval"
          :timing-hint="selectedTimingHint"
          :timing-loading="selectedTimingLoading"
          @send-to-record="sendToRecord"
          @refresh-timing="refreshSelectedTiming"
        />

        <AlphaFactorRankingTable
          v-model:trade-side="tradeSide"
          v-model:active-coin-sort="activeCoinSort"
          v-model:symbol-filter="symbolFilter"
          :coins="filteredCoins"
          :asset-class="query.assetClass"
          :active-factor-meta="activeFactorMeta"
          :active-factor-key-set="activeFactorKeySet"
          :score-mode="evalOpts.scoreMode"
          :score-mode-meta="activeScoreModeMeta"
          :core-focused-count="coreFocusedCount"
          :core-active-count="coreActiveCount"
          :active-direction="activeDirection"
          :batch-timing-loading="batchTimingLoading"
          :batch-timing-progress="batchTimingProgress"
          :timing-by-symbol="factorState.timingBySymbol"
          :timing-loading-map="factorState.timingLoading"
          @select-coin="instId => (selectedInstId = instId)"
          @load-batch-timing="loadBatchTiming(true)"
          @refresh-coin-timing="refreshCoinTiming"
        />
      </template>
    </div>
  </section>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import {
  ElAlert,
  ElButton,
  ElInput,
  ElInputNumber,
  ElOption,
  ElRadioButton,
  ElRadioGroup,
  ElSelect,
  ElSwitch,
  ElTag,
  ElTooltip,
} from 'element-plus';
import AlphaFactorLeaderboard from './AlphaFactorLeaderboard.vue';
import AlphaFactorDetailCard from './AlphaFactorDetailCard.vue';
import AlphaFactorRankingTable from './AlphaFactorRankingTable.vue';
import { OBSERVATION_FACTOR_KEYS, SCORE_WEIGHT_MODES, sortLeaderboard } from './evaluation.mjs';
import {
  connectFactorNavigation,
  defaultFactorWorkspace,
  ensureEntryTiming,
  ensureEntryTimingsBatch,
  factorMetaForClass,
  factorState,
  readPreferredScoreMode,
  sortAndFilterCoins,
  writePreferredScoreMode,
} from './factorStore.mjs';
import { evaluateEntryTiming, summarizeTimingHint } from './entryTiming.mjs';
import { journalNav } from '../../composables/journalNavigation';

connectFactorNavigation(journalNav);

const panel = factorState.panel;
const loading = computed(() => panel.loading);
const error = computed(() => panel.error);
const rawCoins = computed(() => panel.rawCoins);
const meta = panel.meta;
const guestDemoOnly = computed(() => panel.guestDemoOnly);

const query = reactive({
  assetClass: 'crypto',
  exchangeMode: 'okx',
  instType: 'SWAP',
  limit: 15,
  bars: 300,
  symbols: '',
  excludeMeme: true,
  minMarketCapUsd: 3000000000,
});

const cryptoFactorCount = factorMetaForClass('crypto').length;
const stockFactorCount = factorMetaForClass('stock').length;
const coreActiveCount = stockFactorCount;
const coreFocusedCount = factorMetaForClass('stock').filter(m => !OBSERVATION_FACTOR_KEYS.includes(m.key)).length;
const activeFactorMeta = computed(() => factorMetaForClass(query.assetClass));
const activeFactorKeySet = computed(() => new Set(activeFactorMeta.value.map(m => m.key)));
const activeFactorCodes = computed(() => activeFactorMeta.value.map(m => m.code).join(' · '));

const evalOpts = reactive({
  closedOnly: false,
  weightRecent: true,
  halfLifeBars: 5.0,
  horizon: 5,
  lookback: 180,
  scoreMode: readPreferredScoreMode(),
});
const leaderboardSortBy = ref('tstat');

const activeScoreModeMeta = computed(() => SCORE_WEIGHT_MODES[evalOpts.scoreMode] || SCORE_WEIGHT_MODES.adaptive);

const weatherRuleTooltip = computed(() => {
  const absCut = query.assetClass === 'stock' ? '4.5%' : '6.5%';
  return `判定口径（无 180 日滞后）：① 弱势/高波防御 = 基准跌破 20/50日线，或池内 ≤35% 标的站上 20日线，或 1D 均波幅较 60日常态放大 ≥1.25×（或 ≥${absCut}）；② 趋势顺风 = 基准站上 20/50日线、池内 ≥55% 站上 20日线且波动正常；③ 其余为常规震荡。`;
});

watch(() => evalOpts.scoreMode, mode => {
  writePreferredScoreMode(mode);
});

const report = computed(() => defaultFactorWorkspace.evaluatePanel(query.assetClass, evalOpts));
const sortedLeaderboard = computed(() => sortLeaderboard(report.value.leaderboard, leaderboardSortBy.value));

const tradeSide = ref('long');
const activeDirection = computed(() => (tradeSide.value === 'short' ? '做空' : '做多'));
const activeCoinSort = ref('composite');
const symbolFilter = ref('');
const selectedInstId = ref('');
const pendingFocusSymbol = ref('');
const batchTimingLoading = ref(false);
const batchTimingProgress = reactive({ done: 0, total: 0 });
let lastAutoTimingKey = '';

function refreshCoinTiming(symbol) {
  if (!symbol) return;
  void ensureEntryTiming(symbol, {
    instType: query.instType,
    refresh: true,
    allowDemo: meta.source === 'demo',
  });
}

async function loadBatchTiming(scanAll = false, forceRefresh = false) {
  const targetList = (scanAll ? filteredCoins.value : sortedCoins.value.slice(0, 5))
    .map(c => c.symbol)
    .filter(Boolean);
  if (!targetList.length) return;
  if (scanAll) {
    if (batchTimingLoading.value) return;
    batchTimingLoading.value = true;
    batchTimingProgress.done = 0;
    batchTimingProgress.total = targetList.length;
  }
  const shouldForce = forceRefresh || (scanAll && targetList.every(sym => Boolean(factorState.timingBySymbol[sym])));
  try {
    await ensureEntryTimingsBatch(targetList, {
      instType: query.instType,
      refresh: shouldForce,
      allowDemo: meta.source === 'demo',
      concurrency: 3,
      delayMs: 120,
      onProgress: scanAll ? ({ done, total }) => {
        batchTimingProgress.done = done;
        batchTimingProgress.total = total;
      } : null,
    });
  } finally {
    if (scanAll) batchTimingLoading.value = false;
  }
}

const selectedTiming = computed(() => {
  const sym = selectedCoin.value?.symbol;
  return sym ? (factorState.timingBySymbol[sym] || null) : null;
});

const selectedTimingLoading = computed(() => {
  const sym = selectedCoin.value?.symbol;
  return Boolean(sym && factorState.timingLoading[sym]);
});

const selectedTimingEval = computed(() => {
  const coin = selectedCoin.value;
  if (!coin || !selectedTiming.value) return null;
  return evaluateEntryTiming(selectedTiming.value, {
    direction: activeDirection.value,
    atr1dPct: coin.atr14Pct ?? null,
    score1d: coin.compositeScore ?? null,
  });
});

const selectedTimingHint = computed(() => {
  const coin = selectedCoin.value;
  if (!coin || !selectedTiming.value) return null;
  return summarizeTimingHint(selectedTiming.value, {
    direction: activeDirection.value,
    atr1dPct: coin.atr14Pct ?? null,
    score1d: coin.compositeScore ?? null,
  });
});

function refreshSelectedTiming() {
  refreshCoinTiming(selectedCoin.value?.symbol);
}

watch(
  () => factorState.focusRequest,
  req => {
    if (!req?.symbol) return;
    pendingFocusSymbol.value = req.symbol;
    const targetClass = req.assetClass === 'stock' ? 'stock' : 'crypto';
    if (query.assetClass !== targetClass) {
      query.assetClass = targetClass;
      query.symbols = '';
      symbolFilter.value = '';
      query.limit = targetClass === 'stock' ? 20 : 15;
      if (targetClass === 'stock' && ['resmom', 'oidiv', 'smartls', 'volc', 'takerimb', 'carry', 'af1118'].includes(activeCoinSort.value)) {
        activeCoinSort.value = 'composite';
      }
      if (panel.hasLoadedOnce) onQueryChange();
      return;
    }
    const found = report.value.coins.find(c => c.symbol === req.symbol);
    if (found) {
      selectedInstId.value = found.instId;
      pendingFocusSymbol.value = '';
    }
  },
  { flush: 'sync' },
);

const sortedCoins = computed(() => sortAndFilterCoins(report.value.coins, {
  sortBy: activeCoinSort.value,
  tradeSide: tradeSide.value,
}));

const filteredCoins = computed(() => sortAndFilterCoins(report.value.coins, {
  sortBy: activeCoinSort.value,
  tradeSide: tradeSide.value,
  keyword: symbolFilter.value,
}));

const selectedCoin = computed(() => {
  if (!sortedCoins.value.length) return null;
  return sortedCoins.value.find(c => c.instId === selectedInstId.value) || sortedCoins.value[0];
});

watch(sortedCoins, list => {
  if (!list.length) return;
  if (pendingFocusSymbol.value) {
    const target = list.find(c => c.symbol === pendingFocusSymbol.value);
    if (target) {
      selectedInstId.value = target.instId;
      pendingFocusSymbol.value = '';
    }
  }
  if (!list.some(c => c.instId === selectedInstId.value)) {
    selectedInstId.value = list[0].instId;
  }
  const topKey = `${query.assetClass}:${query.instType}:${meta.source}:${tradeSide.value}:${list.slice(0, 5).map(c => c.symbol).join(',')}`;
  if (topKey !== lastAutoTimingKey) {
    lastAutoTimingKey = topKey;
    void loadBatchTiming(false, false);
  }
});

const updatedLabel = computed(() => {
  if (!meta.fetchedAt) return '';
  const d = new Date(meta.fetchedAt);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
});

const latestBarLabel = computed(() => {
  if (!report.value.latestTs) return '';
  const d = new Date(report.value.latestTs);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toISOString().slice(0, 10) + (evalOpts.closedOnly ? ' (UTC 1D · 仅已收盘)' : ' (UTC 1D · 含今日实时)');
});

const sourceLabel = computed(() => {
  if (meta.source === 'demo') {
    return query.assetClass === 'stock' ? '演示 Demo（OKX 美股合约日线）' : '演示 Demo（OKX 加密日线）';
  }
  const ex = meta.activeExchanges.map(x => (x === 'okx' ? 'OKX' : '币安')).join(' + ') || 'OKX';
  const poolTag = query.assetClass === 'stock'
    ? '股票合约池'
    : (meta.mcapSource === 'coingecko' || meta.mcapSource === 'coingecko-cache')
      ? '全球市值榜'
      : meta.mcapSource === 'custom'
        ? '自定义池'
        : '主流市值池';
  const cacheTag = meta.fromLocalCache
    ? '（本机缓存）'
    : meta.incrementalCount > 0
      ? '（增量刷新）'
      : '';
  return `${ex} · ${poolTag}${cacheTag}`;
});

function loadDemo() {
  defaultFactorWorkspace.loadPanelDemo(query, evalOpts);
}

async function fetchData(forceRefresh = false) {
  await defaultFactorWorkspace.loadPanelUniverse(query, evalOpts, { forceRefresh });
}

function onAssetClassChange() {
  query.symbols = '';
  symbolFilter.value = '';
  query.limit = query.assetClass === 'stock' ? 20 : 15;
  if (query.assetClass === 'stock' && ['resmom', 'oidiv', 'smartls', 'volc', 'takerimb', 'carry', 'af1118'].includes(activeCoinSort.value)) {
    activeCoinSort.value = 'composite';
  }
  onQueryChange();
}

function onQueryChange() {
  if (meta.source === 'demo' || guestDemoOnly.value) {
    loadDemo();
    return;
  }
  fetchData(false);
}

function onRefreshLive() {
  const { guestDemoOnly: isGuest } = defaultFactorWorkspace.refreshLiveGate();
  if (isGuest) {
    journalNav.requestLogin();
    return;
  }
  fetchData(true);
}

function onSelectFactor(row) {
  if (row?.key) activeCoinSort.value = row.key;
}

function selectCoinBySymbol(symbol) {
  const found = report.value.coins.find(c => c.symbol === symbol);
  if (found) selectedInstId.value = found.instId;
}

function sendToRecord(symbol) {
  journalNav.prefillEntry(symbol, activeDirection.value);
}

watch(
  [() => journalNav.activeTab, () => journalNav.cloudSignedIn],
  ([tab]) => {
    const { guestDemoOnly: isGuest, previewDemo } = defaultFactorWorkspace.refreshLiveGate();
    if (tab === 'factors-view' && !panel.hasLoadedOnce && !panel.loading) {
      if (previewDemo || isGuest) loadDemo();
      else fetchData(false);
    }
  },
  { immediate: true },
);
</script>

<style scoped>
.alpha-panel {
  display: grid;
  gap: 20px;
  padding: 24px 26px;
}
.alpha-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px 18px;
}
.alpha-head-title {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.alpha-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
}
.alpha-title-row h2 {
  margin: 0;
  font-size: 20px;
}
.alpha-subtitle {
  margin: 0;
  font-size: 13.5px;
  color: var(--muted, #57686b);
  line-height: 1.5;
}
.alpha-head-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.alpha-meta-time {
  font-size: 12.5px;
  color: var(--muted, #57686b);
}
.asset-class-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 16px;
  padding: 12px 16px;
  border-radius: 12px;
  background: var(--surface-tint, #eff7f4);
  border: 1px solid var(--surface-tint-border, #cce2d9);
}
.asset-class-note {
  font-size: 12.5px;
  color: var(--muted, #57686b);
  line-height: 1.45;
  flex: 1 1 280px;
}
.alpha-controls {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 155px), 1fr));
  gap: 12px 14px;
  padding: 16px 18px;
  border-radius: 12px;
  background: var(--surface-soft, #f5f9f8);
  border: 1px solid var(--line-soft, #dfeae6);
}
.control-item {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.control-item--wide {
  grid-column: span 2;
}
.control-item label {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted, #57686b);
}
.custom-symbols-row {
  display: flex;
  gap: 8px;
}
.alpha-switches {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 20px;
  padding: 2px 4px;
  font-size: 13px;
}
.halflife-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--muted, #57686b);
}
.latest-bar-label {
  margin-left: auto;
  font-size: 12.5px;
  color: var(--muted, #57686b);
}
.alpha-empty {
  padding: 32px 20px;
  text-align: center;
  border-radius: 12px;
  background: var(--surface-soft, #f7fbf9);
  border: 1px dashed var(--surface-tint-border, #b9d4c9);
  display: grid;
  justify-items: center;
  gap: 12px;
}
.alpha-empty p {
  margin: 0;
  color: var(--muted, #57686b);
}
.alpha-empty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.weather-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid var(--line-soft, #d7e7e1);
  background: var(--surface-soft, #f5faf8);
  font-size: 12.5px;
}
.weather-bar--trend {
  border-color: #b7dfc9;
  background: #f3fbf7;
}
.weather-bar--defensive {
  border-color: #f0d8a8;
  background: #fffaf0;
}
.weather-bar-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  min-width: 0;
}
.weather-bar-text {
  color: var(--ink, #172e28);
  line-height: 1.45;
}
.weather-bar-rule {
  font-size: 11.5px;
  color: var(--muted, #57686b);
  border-bottom: 1px dashed var(--muted, #57686b);
  cursor: help;
  white-space: nowrap;
}
@media (max-width: 640px) {
  .alpha-panel {
    padding: 16px;
    gap: 16px;
  }
  .control-item--wide {
    grid-column: span 1;
  }
  .latest-bar-label {
    margin-left: 0;
  }
}
</style>
