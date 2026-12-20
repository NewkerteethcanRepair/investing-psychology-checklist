<template>
  <section
    id="factors-view"
    ref="sectionEl"
    class="view"
  >
    <div class="panel alpha-panel">
      <div class="alpha-head">
        <div class="alpha-head-title">
          <div class="alpha-title-row">
            <h2>AF_1118 · 5 因子日线风格监控</h2>
            <el-tag
              type="info"
              effect="plain"
              round
            >
              1D 日线（UTC 研究口径）
            </el-tag>
            <el-tag
              v-if="report.coinCount"
              type="success"
              effect="light"
              round
            >
              {{ report.coinCount }} 标的{{ report.dualExchangeCount ? `（双所融合 ${report.dualExchangeCount}）` : '' }}
            </el-tag>
          </div>
          <p class="alpha-subtitle">
            严格保持你已验证的 AF_1118 原 5 因子（BRK20 · RM12 · SEQ10 · CMF20 · DTI 20/60），按市值选池并融合 OKX + 币安日线均值消除单所插针偏差。
          </p>
        </div>
        <div class="alpha-head-actions">
          <el-tag
            v-if="meta.source === 'demo'"
            type="warning"
            effect="light"
            round
          >
            {{ guestDemoOnly ? '访客演示模式（登录后解锁实时双所）' : '本地演示 Demo' }}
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
            {{ loading ? '拉取双所日线中…' : (guestDemoOnly ? '登录解锁实时数据' : '刷新实时数据') }}
          </el-button>
        </div>
      </div>

      <div class="alpha-controls">
        <div class="control-item">
          <label>数据源融合</label>
          <el-select
            v-model="query.exchangeMode"
            size="small"
            @change="onQueryChange()"
          >
            <el-option
              label="OKX + 币安融合均值"
              value="fused"
            />
            <el-option
              label="仅 OKX"
              value="okx"
            />
            <el-option
              label="仅币安 (Binance)"
              value="binance"
            />
          </el-select>
        </div>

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
          <label>市值币池</label>
          <el-select
            v-model="query.limit"
            size="small"
            @change="onQueryChange()"
          >
            <el-option
              label="市值前 30"
              :value="30"
            />
            <el-option
              label="市值前 50"
              :value="50"
            />
            <el-option
              label="市值前 20"
              :value="20"
            />
          </el-select>
        </div>

        <div class="control-item">
          <label>风格监控窗口</label>
          <el-select
            v-model="evalOpts.lookback"
            size="small"
          >
            <el-option
              label="近 30 日"
              :value="30"
            />
            <el-option
              label="近 60 日"
              :value="60"
            />
            <el-option
              label="近 120 日"
              :value="120"
            />
            <el-option
              label="近 180 日"
              :value="180"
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
              label="T+1（次日）"
              :value="1"
            />
            <el-option
              label="T+5"
              :value="5"
            />
            <el-option
              label="T+7（周频）"
              :value="7"
            />
          </el-select>
        </div>

        <div class="control-item control-item--wide">
          <label>自定义币池（留空默认按市值 Top 30 / 50）</label>
          <div class="custom-symbols-row">
            <el-input
              v-model="query.symbols"
              size="small"
              clearable
              placeholder="如 BTC, ETH, SOL, DOGE, SUI"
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
            先加载内置双所融合演示 Demo 看看效果 →
          </el-button>
        </template>
      </el-alert>

      <div
        v-if="!rawCoins.length && !loading && !error"
        class="alpha-empty"
      >
        <p>拉取 OKX + 币安日线实时计算，或点击「查看演示 Demo」立即预览 5 因子风格监控与单币透视。</p>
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
            拉取双所实时数据
          </el-button>
        </div>
      </div>

      <template v-if="report.coinCount">
        <!-- 1. Factor Regime & Health Monitor -->
        <section class="alpha-block">
          <div class="block-head">
            <div>
              <h3>1. AF_1118 当期风格与回撤监控（近 {{ evalOpts.lookback }} 日 · T+{{ evalOpts.horizon }}）</h3>
              <small>
                长期统计显著性由多年回测确立；本面板聚焦近期风格顺逆风、近 30 日动量变化与多空回撤，不以短窗口 p 值否定长期有效因子。
              </small>
            </div>
            <el-radio-group
              v-model="evalOpts.sortBy"
              size="small"
            >
              <el-radio-button value="ic">
                按 Rank IC
              </el-radio-button>
              <el-radio-button value="ls">
                按多空收益
              </el-radio-button>
              <el-radio-button value="top5">
                按 Top 5 收益
              </el-radio-button>
              <el-radio-button value="icir">
                按 ICIR
              </el-radio-button>
            </el-radio-group>
          </div>

          <el-table
            :data="report.leaderboard"
            size="small"
            stripe
            highlight-current-row
            class="alpha-table"
            @row-click="onSelectFactor"
          >
            <el-table-column
              label="排名"
              width="62"
              align="center"
            >
              <template #default="{ row }">
                <el-tag
                  :type="row.rank === 1 ? 'success' : row.rank <= 2 ? 'primary' : 'info'"
                  size="small"
                  effect="dark"
                  round
                >
                  #{{ row.rank }}
                </el-tag>
              </template>
            </el-table-column>

            <el-table-column
              label="因子"
              min-width="185"
            >
              <template #default="{ row }">
                <div class="factor-name-cell">
                  <strong>{{ row.name }}</strong>
                  <el-tag
                    size="small"
                    type="info"
                    effect="plain"
                  >
                    {{ row.category }}
                  </el-tag>
                  <el-tag
                    v-if="activeCoinSort === row.key"
                    size="small"
                    type="success"
                    effect="light"
                  >
                    当前排序
                  </el-tag>
                </div>
                <small class="cell-sub">{{ row.description }}</small>
              </template>
            </el-table-column>

            <el-table-column
              label="当期风格"
              width="98"
              align="center"
            >
              <template #default="{ row }">
                <el-tag
                  :type="statusTagType(row.status)"
                  size="small"
                  effect="light"
                >
                  {{ row.statusLabel }}
                </el-tag>
              </template>
            </el-table-column>

            <el-table-column
              label="滚动 Rank IC"
              width="134"
              align="right"
            >
              <template #default="{ row }">
                <b :class="numTone(row.meanIC)">{{ formatFixed(row.meanIC, 4, true) }}</b>
                <div class="cell-sub">
                  近30日 {{ formatFixed(row.recent30IC, 3, true) }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="多空每期 / 回撤"
              width="142"
              align="right"
            >
              <template #default="{ row }">
                <b :class="numTone(row.avgLsReturn)">{{ formatPct(row.avgLsReturn, 2, true) }}</b>
                <div class="cell-sub">
                  累计 {{ formatPct(row.cumLsReturn, 1, true) }} · 回撤 {{ formatPct(row.currentDrawdown, 1) }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="Top 5 / 后 20%"
              width="130"
              align="right"
            >
              <template #default="{ row }">
                <b :class="numTone(row.avgTop5Return)">{{ formatPct(row.avgTop5Return, 2, true) }}</b>
                <div class="cell-sub">
                  后20% {{ formatPct(row.avgBottomReturn, 2, true) }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="ICIR / NW t（参考）"
              width="140"
              align="right"
            >
              <template #default="{ row }">
                <span>{{ formatFixed(row.icir, 2, true) }} · t {{ formatFixed(row.tStat, 2, true) }}</span>
                <div class="cell-sub">
                  正IC {{ formatPct(row.icWinRate, 0) }}（{{ row.periods }}日）
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="当前最强 Top 3"
              min-width="146"
            >
              <template #default="{ row }">
                <div class="top-symbols">
                  <el-tag
                    v-for="sym in row.topSymbols"
                    :key="sym"
                    size="small"
                    effect="plain"
                    class="symbol-pill"
                    @click.stop="selectCoinBySymbol(sym)"
                  >
                    {{ sym }}
                  </el-tag>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </section>

        <!-- 2. Single-Coin AF_1118 Detail Card with OKX vs Binance Breakdown -->
        <section
          v-if="selectedCoin"
          class="alpha-block"
        >
          <div class="block-head">
            <div>
              <h3>2. 单币 AF_1118 5 因子透视面板</h3>
              <small>双所融合标的展示 OKX 与币安独立计算后的均值，并在下方列出两所各自原始值便于核对插针差异。</small>
            </div>
            <div class="coin-panel-actions">
              <el-select
                v-model="selectedInstId"
                size="small"
                filterable
                style="width: 175px"
              >
                <el-option
                  v-for="coin in sortedCoins"
                  :key="coin.instId"
                  :label="`${coin.symbol} (${exchangeBadge(coin.exchanges)})`"
                  :value="coin.instId"
                />
              </el-select>
              <el-button
                size="small"
                type="primary"
                plain
                @click="sendToRecord(selectedCoin.symbol)"
              >
                带入「记录决策」
              </el-button>
            </div>
          </div>

          <div class="af-card">
            <div class="af-card-head">
              <div class="af-card-identity">
                <strong>{{ selectedCoin.symbol }}</strong>
                <el-tag
                  size="small"
                  :type="selectedCoin.dualExchange ? 'success' : 'info'"
                  effect="plain"
                >
                  {{ exchangeBadge(selectedCoin.exchanges) }}
                </el-tag>
                <el-tag
                  :type="rangeTagType(selectedCoin.rangePosition)"
                  size="small"
                  effect="light"
                >
                  {{ rangeText(selectedCoin.rangePosition) }}
                </el-tag>
              </div>
              <div class="af-card-price">
                <b>{{ formatPrice(selectedCoin.close) }}</b>
                <span :class="numTone(selectedCoin.change24h)">
                  {{ formatPct(selectedCoin.change24h, 2, true) }}
                </span>
              </div>
            </div>

            <div class="af-factor-grid">
              <div
                v-for="factor in factorMeta"
                :key="factor.key"
                class="af-factor-item"
              >
                <div class="af-factor-top">
                  <span>{{ factor.category }} · {{ factor.name }}</span>
                  <el-tag
                    v-if="selectedCoin.ranks[factor.key]"
                    size="small"
                    :type="rankTagType(selectedCoin.percentiles[factor.key])"
                    effect="light"
                  >
                    #{{ selectedCoin.ranks[factor.key] }} / {{ selectedCoin.totals[factor.key] }}
                  </el-tag>
                </div>
                <b class="af-factor-val">
                  {{ formatFactorValue(selectedCoin[factor.key], factor.format) }}
                </b>
                <small v-if="Number.isFinite(selectedCoin.percentiles[factor.key])">
                  横截面分位 {{ selectedCoin.percentiles[factor.key].toFixed(0) }}%
                </small>
                <small v-else>K 线不足（需 {{ factor.key === 'dti' ? 81 : 21 }} 根）</small>
                <small
                  v-if="selectedCoin.byExchange.okx && selectedCoin.byExchange.binance"
                  class="exchange-split"
                >
                  OKX {{ formatFactorCompact(selectedCoin.byExchange.okx[factor.key], factor.format) }} · BN {{ formatFactorCompact(selectedCoin.byExchange.binance[factor.key], factor.format) }}
                </small>
              </div>
            </div>

            <div class="af-card-foot">
              <span>前 20 日低点：<b>{{ formatPrice(selectedCoin.prevLow) }}</b></span>
              <span>前 20 日高点：<b>{{ formatPrice(selectedCoin.prevHigh) }}</b></span>
              <span>计算周期：<b>1D（UTC 日线）</b></span>
              <span>加权口径：<b>{{ evalOpts.weightRecent ? `半衰期 ${evalOpts.halfLifeBars} 日` : '等权研究口径' }}</b></span>
              <span>5 因子综合分：<b>{{ selectedCoin.compositeScore !== null ? selectedCoin.compositeScore.toFixed(1) : '—' }}</b></span>
            </div>
          </div>
        </section>

        <!-- 3. Universe Cross-Sectional Coin Ranking Table -->
        <section class="alpha-block">
          <div class="block-head">
            <div>
              <h3>3. 市值币池横截面排名（点击行查看双所明细）</h3>
              <small>支持按 5 因子综合分或单个因子排序，快速定位高分标的。</small>
            </div>
            <div class="coin-table-tools">
              <el-select
                v-model="activeCoinSort"
                size="small"
                style="width: 185px"
              >
                <el-option
                  label="按 5 因子综合分"
                  value="composite"
                />
                <el-option
                  v-for="factor in factorMeta"
                  :key="factor.key"
                  :label="'按 ' + factor.name"
                  :value="factor.key"
                />
              </el-select>
              <el-input
                v-model="symbolFilter"
                size="small"
                clearable
                placeholder="筛选币种，如 SOL"
                style="width: 150px"
              />
            </div>
          </div>

          <el-table
            :data="filteredCoins"
            size="small"
            stripe
            highlight-current-row
            class="alpha-table"
            @row-click="row => (selectedInstId = row.instId)"
          >
            <el-table-column
              label="#"
              width="48"
              align="center"
            >
              <template #default="{ $index }">
                {{ $index + 1 }}
              </template>
            </el-table-column>

            <el-table-column
              label="标的"
              min-width="126"
              fixed
            >
              <template #default="{ row }">
                <div class="symbol-cell">
                  <strong>{{ row.symbol }}</strong>
                  <el-tag
                    size="small"
                    :type="row.dualExchange ? 'success' : 'info'"
                    effect="plain"
                  >
                    {{ exchangeBadge(row.exchanges) }}
                  </el-tag>
                </div>
                <div class="cell-sub">
                  {{ formatVolume(row.volCcy24h) }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="收盘价 / 24h"
              min-width="115"
              align="right"
            >
              <template #default="{ row }">
                <div>{{ formatPrice(row.close) }}</div>
                <small :class="numTone(row.change24h)">{{ formatPct(row.change24h, 2, true) }}</small>
              </template>
            </el-table-column>

            <el-table-column
              label="综合分"
              width="78"
              align="right"
            >
              <template #default="{ row }">
                <b>{{ row.compositeScore !== null ? row.compositeScore.toFixed(1) : '—' }}</b>
              </template>
            </el-table-column>

            <el-table-column
              label="BRK20"
              width="98"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.brk)">{{ formatFactorValue(row.brk, 'percent') }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.brk || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="RM12"
              width="98"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.rm12)">{{ formatFixed(row.rm12, 4) }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.rm12 || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="SEQ10"
              width="98"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.seq)">{{ formatFixed(row.seq, 4) }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.seq || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="CMF20"
              width="98"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.cmf)">{{ formatFixed(row.cmf, 4) }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.cmf || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="DTI 20/60"
              width="98"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.dti)">{{ formatFixed(row.dti, 4) }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.dti || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="价格位置"
              width="124"
              align="center"
            >
              <template #default="{ row }">
                <el-tag
                  :type="rangeTagType(row.rangePosition)"
                  size="small"
                  effect="plain"
                >
                  {{ rangeText(row.rangePosition) }}
                </el-tag>
              </template>
            </el-table-column>
          </el-table>
        </section>
      </template>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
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
  ElTable,
  ElTableColumn,
  ElTag,
} from 'element-plus';
import { FACTOR_META } from './factors.mjs';
import { evaluateFactorUniverse } from './evaluation.mjs';
import { loadMarketUniverse } from './okxMarket.mjs';
import { buildDemoUniverse } from './demoUniverse.mjs';

const factorMeta = FACTOR_META;
const sectionEl = ref(null);
const loading = ref(false);
const error = ref('');
const hasLoadedOnce = ref(false);
const rawCoins = ref([]);
const meta = reactive({
  source: '',
  activeExchanges: [],
  mcapSource: '',
  warning: '',
  fetchedAt: '',
  fromLocalCache: false,
});

const query = reactive({
  exchangeMode: 'fused',
  instType: 'SWAP',
  limit: 30,
  bars: 300,
  symbols: '',
});

const evalOpts = reactive({
  closedOnly: true,
  weightRecent: true,
  halfLifeBars: 5.0,
  horizon: 7,
  lookback: 120,
  sortBy: 'ic',
});

const activeCoinSort = ref('composite');
const symbolFilter = ref('');
const selectedInstId = ref('');

function isLiveAllowed() {
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return true;
  if (new URLSearchParams(window.location.search).get('demo') === '1') return false;
  try {
    if (localStorage.getItem('journal:cloudMode') === '1') return true;
  } catch { /* ignore */ }
  const userControls = document.querySelector('#cloud-user-controls');
  return Boolean(userControls && !userControls.classList.contains('hidden'));
}

const guestDemoOnly = ref(!isLiveAllowed());

const report = computed(() => evaluateFactorUniverse(rawCoins.value, evalOpts));

const sortedCoins = computed(() => {
  const key = activeCoinSort.value;
  return [...report.value.coins].sort((a, b) => {
    const va = key === 'composite' ? a.compositeScore : a[key];
    const vb = key === 'composite' ? b.compositeScore : b[key];
    const na = Number.isFinite(va) ? va : -Infinity;
    const nb = Number.isFinite(vb) ? vb : -Infinity;
    return nb - na;
  });
});

const filteredCoins = computed(() => {
  const kw = symbolFilter.value.trim().toUpperCase();
  if (!kw) return sortedCoins.value;
  return sortedCoins.value.filter(c => c.symbol.includes(kw) || c.instId.includes(kw));
});

const selectedCoin = computed(() => {
  if (!sortedCoins.value.length) return null;
  return sortedCoins.value.find(c => c.instId === selectedInstId.value) || sortedCoins.value[0];
});

watch(sortedCoins, list => {
  if (list.length && !list.some(c => c.instId === selectedInstId.value)) {
    selectedInstId.value = list[0].instId;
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
  return d.toISOString().slice(0, 10) + ' (UTC 1D)';
});

const sourceLabel = computed(() => {
  if (meta.source === 'demo') return '演示 Demo（OKX+币安模拟日线）';
  const ex = meta.activeExchanges.map(x => (x === 'okx' ? 'OKX' : '币安')).join(' + ') || '实时行情';
  const mcapTag = meta.mcapSource === 'coingecko' || meta.mcapSource === 'coingecko-cache'
    ? '市值榜'
    : meta.mcapSource === 'custom'
      ? '自定义池'
      : '主流市值池';
  return `${ex} · ${mcapTag}${meta.fromLocalCache ? '（本机缓存）' : ''}`;
});

function loadDemo() {
  error.value = '';
  const result = buildDemoUniverse({
    exchangeMode: query.exchangeMode,
    instType: query.instType,
    bars: query.bars,
  });
  rawCoins.value = result.coins;
  meta.source = 'demo';
  meta.activeExchanges = result.activeExchanges;
  meta.mcapSource = 'demo';
  meta.warning = '';
  meta.fetchedAt = result.fetchedAt;
  meta.fromLocalCache = false;
  hasLoadedOnce.value = true;
}

async function fetchData(forceRefresh = false) {
  if (loading.value) return;
  guestDemoOnly.value = !isLiveAllowed();
  if (guestDemoOnly.value) {
    loadDemo();
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const result = await loadMarketUniverse({ ...query, refresh: forceRefresh });
    rawCoins.value = result.coins;
    meta.source = (result.sources || []).join(',');
    meta.activeExchanges = result.activeExchanges || [];
    meta.mcapSource = result.mcapSource || '';
    meta.warning = result.warning || '';
    meta.fetchedAt = result.fetchedAt || new Date().toISOString();
    meta.fromLocalCache = Boolean(result.fromLocalCache);
    hasLoadedOnce.value = true;
  } catch (err) {
    error.value = err?.message || '双所日线数据拉取失败。';
  } finally {
    loading.value = false;
  }
}

function onQueryChange() {
  if (meta.source === 'demo' || guestDemoOnly.value) {
    loadDemo();
    return;
  }
  fetchData(false);
}

function onRefreshLive() {
  guestDemoOnly.value = !isLiveAllowed();
  if (guestDemoOnly.value) {
    const accountDetails = document.querySelector('#cloud-account');
    if (accountDetails) accountDetails.open = true;
    document.querySelector('#cloud-login')?.click();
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
  const tab = document.querySelector('[data-tab="new-view"]');
  tab?.click();
  const assetInput = document.querySelector('#decision-check [name="asset"]');
  if (assetInput) {
    assetInput.value = symbol;
    assetInput.dispatchEvent(new Event('input', { bubbles: true }));
    assetInput.focus();
  }
}

function exchangeBadge(exchanges = []) {
  const hasOkx = exchanges.includes('okx');
  const hasBn = exchanges.includes('binance');
  if (hasOkx && hasBn) return 'OKX+BN';
  if (hasOkx) return 'OKX';
  if (hasBn) return 'BN';
  return '—';
}

function statusTagType(status) {
  if (status === 'strong') return 'success';
  if (status === 'positive') return 'primary';
  if (status === 'headwind') return 'warning';
  return 'info';
}

function rankTagType(pct) {
  if (!Number.isFinite(pct)) return 'info';
  if (pct >= 80) return 'success';
  if (pct <= 20) return 'danger';
  return 'info';
}

function rangeTagType(pos) {
  if (pos === 'above') return 'success';
  if (pos === 'below') return 'danger';
  return 'info';
}

function rangeText(pos) {
  if (pos === 'above') return '高于前20日高点';
  if (pos === 'below') return '低于前20日低点';
  if (pos === 'inside') return '区间内';
  return '—';
}

function numTone(value) {
  if (!Number.isFinite(value) || value === 0) return '';
  return value > 0 ? 'val-pos' : 'val-neg';
}

function formatFixed(value, digits = 4, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return sign + value.toFixed(digits);
}

function formatPct(value, digits = 2, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const pct = value * 100;
  const sign = signed && pct > 0 ? '+' : '';
  return sign + pct.toFixed(digits) + '%';
}

function formatFactorValue(value, format) {
  if (!Number.isFinite(value)) return 'N/A';
  if (format === 'percent') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(2) + '%';
  }
  return value.toFixed(6);
}

function formatFactorCompact(value, format) {
  if (!Number.isFinite(value)) return '—';
  if (format === 'percent') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(1) + '%';
  }
  return value.toFixed(3);
}

function formatPrice(value) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1000) return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  if (value >= 1) return value.toLocaleString('zh-CN', { maximumFractionDigits: 4 });
  return value.toPrecision(5);
}

function formatVolume(value) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e9) return (value / 1e9).toFixed(2) + 'B USDT';
  if (value >= 1e6) return (value / 1e6).toFixed(1) + 'M USDT';
  if (value >= 1e3) return (value / 1e3).toFixed(0) + 'K USDT';
  return value.toFixed(0) + ' USDT';
}

let observer = null;
onMounted(() => {
  const el = sectionEl.value;
  if (!el) return;
  const isPreviewDemo = new URLSearchParams(window.location.search).get('demo') === '1';
  const maybeAutoLoad = () => {
    if (el.classList.contains('active') && !hasLoadedOnce.value && !loading.value) {
      guestDemoOnly.value = !isLiveAllowed();
      if (isPreviewDemo || guestDemoOnly.value) loadDemo();
      else fetchData(false);
    }
  };
  maybeAutoLoad();
  observer = new MutationObserver(maybeAutoLoad);
  observer.observe(el, { attributes: true, attributeFilter: ['class'] });
});

onBeforeUnmount(() => {
  observer?.disconnect();
});
</script>

<style scoped>
.alpha-panel {
  display: grid;
  gap: 22px;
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
.alpha-controls {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 155px), 1fr));
  gap: 12px 14px;
  padding: 16px 18px;
  border-radius: 12px;
  background: #f5f9f8;
  border: 1px solid #dfeae6;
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
  background: #f7fbf9;
  border: 1px dashed #b9d4c9;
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
.alpha-block {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.block-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 10px 16px;
}
.block-head h3 {
  margin: 0 0 3px;
  font-size: 16px;
}
.block-head small {
  color: var(--muted, #57686b);
  font-size: 12.5px;
}
.alpha-table {
  width: 100%;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid #e1ebe8;
}
.alpha-table :deep(.el-table__cell) {
  padding: 10px 6px;
}
.alpha-table :deep(.el-table__row) {
  cursor: pointer;
}
.factor-name-cell,
.symbol-cell {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.cell-sub {
  font-size: 11.5px;
  color: var(--muted, #57686b);
  line-height: 1.35;
}
.top-symbols {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.symbol-pill {
  cursor: pointer;
}
.val-pos {
  color: var(--green-dark, #14533c);
}
.val-neg {
  color: var(--red, #b42318);
}
.coin-panel-actions,
.coin-table-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.af-card {
  display: grid;
  gap: 14px;
  padding: 16px 18px;
  border-radius: 14px;
  background: #f4faf7;
  border: 1px solid #c6e0d5;
}
.af-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.af-card-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.af-card-identity strong {
  font-size: 20px;
}
.af-card-price {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}
.af-card-price b {
  font-size: 19px;
}
.af-factor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 195px), 1fr));
  gap: 10px;
}
.af-factor-item {
  display: grid;
  gap: 4px;
  padding: 11px 13px;
  border-radius: 10px;
  background: #fff;
  border: 1px solid #dbe9e3;
}
.af-factor-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  color: var(--muted, #57686b);
}
.af-factor-val {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  color: var(--ink, #172e28);
}
.af-factor-item small {
  font-size: 11.5px;
  color: var(--muted, #57686b);
}
.exchange-split {
  padding-top: 3px;
  border-top: 1px dashed #e1ebe8;
  font-variant-numeric: tabular-nums;
}
.af-card-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  padding-top: 8px;
  border-top: 1px dashed #c6e0d5;
  font-size: 12.5px;
  color: var(--muted, #57686b);
}
.af-card-foot b {
  color: var(--ink, #172e28);
  font-variant-numeric: tabular-nums;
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
