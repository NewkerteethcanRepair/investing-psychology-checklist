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
            <h2>AF_1118+ · OKX 7 因子实时排名</h2>
            <el-tag
              v-if="report.coinCount"
              type="success"
              effect="light"
              round
            >
              已覆盖 {{ report.coinCount }} 个标的
            </el-tag>
            <el-tag
              v-if="meta.bar && meta.bar !== '1Dutc'"
              type="warning"
              effect="light"
              round
            >
              当前 {{ barLabel(meta.bar) }}（研究周期为 1D）
            </el-tag>
          </div>
          <p class="alpha-subtitle">
            你的 AF_1118 原 5 因子（BRK20 · RM12 · SEQ10 · CMF20 · DTI 20/60）+ 加密扩展 2 因子（相对 BTC 残差动量 RESMOM20 · 3 日资金费率反向 CARRY3D）。
          </p>
        </div>
        <div class="alpha-head-actions">
          <el-tag
            v-if="meta.source === 'demo'"
            type="warning"
            effect="light"
            round
          >
            本地演示数据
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
            @click="fetchData(true)"
          >
            {{ loading ? '拉取 OKX K 线中…' : '刷新 OKX 实时数据' }}
          </el-button>
        </div>
      </div>

      <div class="alpha-controls">
        <div class="control-item">
          <label>市场</label>
          <el-select
            v-model="query.instType"
            size="small"
            @change="fetchData(false)"
          >
            <el-option
              label="永续合约 (USDT-SWAP)"
              value="SWAP"
            />
            <el-option
              label="现货 (USDT-SPOT)"
              value="SPOT"
            />
          </el-select>
        </div>

        <div class="control-item">
          <label>K 线周期</label>
          <el-select
            v-model="query.bar"
            size="small"
            @change="fetchData(false)"
          >
            <el-option
              label="1D 日线（研究口径）"
              value="1Dutc"
            />
            <el-option
              label="4H"
              value="4H"
            />
          </el-select>
        </div>

        <div class="control-item">
          <label>流动性币池</label>
          <el-select
            v-model="query.limit"
            size="small"
            @change="fetchData(false)"
          >
            <el-option
              label="成交额前 20"
              :value="20"
            />
            <el-option
              label="成交额前 30"
              :value="30"
            />
            <el-option
              label="成交额前 36"
              :value="36"
            />
          </el-select>
        </div>

        <div class="control-item">
          <label>效果评估窗口</label>
          <el-select
            v-model="evalOpts.lookback"
            size="small"
          >
            <el-option
              label="近 30 期"
              :value="30"
            />
            <el-option
              label="近 60 期"
              :value="60"
            />
            <el-option
              label="近 120 期"
              :value="120"
            />
            <el-option
              label="近 180 期"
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
              label="T+1（下一根）"
              :value="1"
            />
            <el-option
              label="T+5"
              :value="5"
            />
            <el-option
              label="T+7"
              :value="7"
            />
          </el-select>
        </div>

        <div class="control-item control-item--wide">
          <label>自定义币池（留空默认按 24h 成交额自动取）</label>
          <div class="custom-symbols-row">
            <el-input
              v-model="query.symbols"
              size="small"
              clearable
              placeholder="如 BTC, ETH, SOL, DOGE, SUI"
              @keyup.enter="fetchData(false)"
            />
            <el-button
              size="small"
              plain
              :loading="loading"
              @click="fetchData(false)"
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
          active-text="仅已收盘 K 线"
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
          <span>半衰期（根）</span>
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
          最新样本 K 线：{{ latestBarLabel }}
        </span>
      </div>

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
            先加载内置 20 币演示 Demo 看看效果 →
          </el-button>
        </template>
      </el-alert>

      <div
        v-if="!rawCoins.length && !loading && !error"
        class="alpha-empty"
      >
        <p>拉取 OKX 公开 K 线实时计算，或先点击「查看演示 Demo」立即预览 5 因子排行榜与单币面板。</p>
        <div class="alpha-empty-actions">
          <el-button
            plain
            @click="loadDemo()"
          >
            查看演示 Demo
          </el-button>
          <el-button
            type="primary"
            @click="fetchData(false)"
          >
            拉取 OKX 实时数据
          </el-button>
        </div>
      </div>

      <template v-if="report.coinCount">
        <!-- 1. Factor Effectiveness Leaderboard -->
        <section class="alpha-block">
          <div class="block-head">
            <div>
              <h3>1. 7 因子实时效果排行榜（近 {{ evalOpts.lookback }} 期 · T+{{ evalOpts.horizon }} 收益）</h3>
              <small>
                已按 Newey-West 修正重叠自相关（lag={{ Math.max(0, evalOpts.horizon - 1) }}），仅 p &lt; 0.05 且 t ≥ 1.96 标「显著有效」；点击因子行可按该因子排序下方标的。
              </small>
            </div>
            <el-radio-group
              v-model="evalOpts.sortBy"
              size="small"
            >
              <el-radio-button value="tstat">
                按 NW t 值
              </el-radio-button>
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
              min-width="180"
            >
              <template #default="{ row }">
                <div class="factor-name-cell">
                  <strong>{{ row.name }}</strong>
                  <el-tag
                    size="small"
                    :type="row.extension ? 'warning' : 'info'"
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
              label="状态"
              width="112"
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
              width="124"
              align="right"
            >
              <template #default="{ row }">
                <b :class="numTone(row.meanIC)">{{ formatFixed(row.meanIC, 4, true) }}</b>
                <div class="cell-sub">
                  近14期 {{ formatFixed(row.recent14IC, 3, true) }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="NW t 值 / p 值"
              width="128"
              align="right"
            >
              <template #default="{ row }">
                <b :class="row.pValue !== null && row.pValue < 0.05 ? numTone(row.tStat) : ''">
                  {{ formatFixed(row.tStat, 2, true) }}
                </b>
                <div class="cell-sub">
                  {{ formatPValue(row.pValue) }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="ICIR / 正IC占比"
              width="130"
              align="right"
            >
              <template #default="{ row }">
                <span>{{ formatFixed(row.icir, 2, true) }}</span>
                <div class="cell-sub">
                  胜率 {{ formatPct(row.icWinRate, 0) }}（{{ row.periods }}期）
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="多空每期收益"
              width="136"
              align="right"
            >
              <template #default="{ row }">
                <b :class="numTone(row.avgLsReturn)">{{ formatPct(row.avgLsReturn, 2, true) }}</b>
                <div class="cell-sub">
                  累计 {{ formatPct(row.cumLsReturn, 1, true) }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="Top 5 每期收益"
              width="126"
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
              label="当前最强 Top 3"
              min-width="150"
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

        <!-- 2. Single-Coin AF_1118 Detail Card -->
        <section
          v-if="selectedCoin"
          class="alpha-block"
        >
          <div class="block-head">
            <div>
              <h3>2. 单币 AF_1118+ 7 因子透视面板</h3>
              <small>原 5 因子与 Pine Script 一致，叠加相对 BTC 残差动量与 3 日资金费率反向，附全池横截面排名。</small>
            </div>
            <div class="coin-panel-actions">
              <el-select
                v-model="selectedInstId"
                size="small"
                filterable
                style="width: 170px"
              >
                <el-option
                  v-for="coin in sortedCoins"
                  :key="coin.instId"
                  :label="`${coin.symbol} (${coin.instId})`"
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
                <span class="af-inst-id">{{ selectedCoin.instId }}</span>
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
                <small v-else-if="factor.swapOnly">仅永续合约提供资金费率</small>
                <small v-else>K 线不足（需 {{ factor.key === 'dti' ? 81 : 21 }} 根）</small>
              </div>
            </div>

            <div class="af-card-foot">
              <span>前 20 根低点：<b>{{ formatPrice(selectedCoin.prevLow) }}</b></span>
              <span>前 20 根高点：<b>{{ formatPrice(selectedCoin.prevHigh) }}</b></span>
              <span v-if="Number.isFinite(selectedCoin.latestFundingRate)">
                最新 8h 费率：<b :class="numTone(-selectedCoin.latestFundingRate)">{{ formatPct(selectedCoin.latestFundingRate, 4, true) }}</b>
              </span>
              <span>计算周期 / 研究周期：<b>{{ barLabel(meta.bar) }} / 1D</b></span>
              <span>7 因子综合分：<b>{{ selectedCoin.compositeScore !== null ? selectedCoin.compositeScore.toFixed(1) : '—' }}</b></span>
            </div>
          </div>
        </section>

        <!-- 3. Universe Cross-Sectional Coin Ranking Table -->
        <section class="alpha-block">
          <div class="block-head">
            <div>
              <h3>3. 全池标的横截面排名（点击行查看单币详情）</h3>
              <small>支持按 5 因子综合分或单个因子排序，快速筛选当前高分标的。</small>
            </div>
            <div class="coin-table-tools">
              <el-select
                v-model="activeCoinSort"
                size="small"
                style="width: 195px"
              >
                <el-option
                  label="按 7 因子综合分"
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
              min-width="110"
              fixed
            >
              <template #default="{ row }">
                <strong>{{ row.symbol }}</strong>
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
              width="95"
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
              width="96"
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
              width="96"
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
              width="96"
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
              width="96"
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
              label="RESMOM20"
              width="102"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.resmom)">{{ formatFactorValue(row.resmom, 'percent') }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.resmom || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="CARRY3D"
              width="100"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.carry)">{{ formatFactorValue(row.carry, 'percent3') }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.carry || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="价格位置"
              width="120"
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
import { loadOkxUniverse } from './okxMarket.mjs';
import { buildDemoUniverse } from './demoUniverse.mjs';

const factorMeta = FACTOR_META;
const sectionEl = ref(null);
const loading = ref(false);
const error = ref('');
const hasLoadedOnce = ref(false);
const rawCoins = ref([]);
const meta = reactive({
  source: '',
  bar: '1Dutc',
  fetchedAt: '',
  fromLocalCache: false,
});

const query = reactive({
  instType: 'SWAP',
  bar: '1Dutc',
  limit: 30,
  bars: 300,
  symbols: '',
});

const evalOpts = reactive({
  closedOnly: true,
  weightRecent: false,
  halfLifeBars: 5.0,
  horizon: 7,
  lookback: 120,
  sortBy: 'tstat',
});

const activeCoinSort = ref('composite');
const symbolFilter = ref('');
const selectedInstId = ref('');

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
  return meta.bar === '1Dutc'
    ? d.toISOString().slice(0, 10) + ' (UTC 日线)'
    : d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
});

const sourceLabel = computed(() => {
  if (meta.source === 'demo') return '内置演示（20币模拟K线）';
  if (meta.fromLocalCache) return '本机缓存';
  if (meta.source === 'okx-worker') return 'OKX · Worker';
  if (meta.source === 'okx-direct') return 'OKX · 直连';
  return 'OKX';
});

function loadDemo() {
  error.value = '';
  const result = buildDemoUniverse({
    instType: query.instType,
    bar: query.bar,
    bars: query.bars,
  });
  rawCoins.value = result.coins;
  meta.source = 'demo';
  meta.bar = result.bar;
  meta.fetchedAt = result.fetchedAt;
  meta.fromLocalCache = false;
  hasLoadedOnce.value = true;
}

async function fetchData(forceRefresh = false) {
  if (loading.value) return;
  if (!forceRefresh && meta.source === 'demo') {
    loadDemo();
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const result = await loadOkxUniverse({ ...query, refresh: forceRefresh });
    rawCoins.value = result.coins;
    meta.source = result.source || '';
    meta.bar = result.bar || query.bar;
    meta.fetchedAt = result.fetchedAt || new Date().toISOString();
    meta.fromLocalCache = Boolean(result.fromLocalCache);
    hasLoadedOnce.value = true;
  } catch (err) {
    error.value = err?.message || 'OKX 因子数据拉取失败。';
  } finally {
    loading.value = false;
  }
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

function barLabel(bar) {
  return bar === '1Dutc' ? '1D' : bar || '1D';
}

function statusTagType(status) {
  if (status === 'strong') return 'success';
  if (status === 'positive') return 'primary';
  if (status === 'weak_neg') return 'warning';
  if (status === 'reversed') return 'danger';
  return 'info';
}

function formatPValue(p) {
  if (!Number.isFinite(p)) return 'p —';
  if (p < 0.001) return 'p < 0.001';
  return 'p = ' + p.toFixed(3);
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
  if (pos === 'above') return '高于前20根高点';
  if (pos === 'below') return '低于前20根低点';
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
  if (format === 'percent3') {
    const pct = value * 100;
    return (pct > 0 ? '+' : '') + pct.toFixed(3) + '%';
  }
  return value.toFixed(6);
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
      if (isPreviewDemo) loadDemo();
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
.factor-name-cell {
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
.af-inst-id {
  font-size: 12.5px;
  color: var(--muted, #57686b);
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
