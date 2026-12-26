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
            <h2>{{ query.assetClass === 'stock' ? 'AF_1118 · OKX 股票 5 因子日线监控' : 'AF_1118+ · OKX 加密 10 因子日线监控' }}</h2>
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
              ? '股票合约池严格仅使用 AF_1118 原 5 因子（BRK20 · RM12 · SEQ10 · CMF20 · DTI 20/60），基于 OKX 日线实时计算，绝不混入加密因子。'
              : '加密货币池默认市值前 15（≥ $30亿且过滤 Meme/空气币），基于 OKX 日线、资金费率、持仓量 (OI) 与大户多空比实时计算，展示 AF_1118 5 核心 + 残差动量 + 费率反向 + OI 价仓确认 + 聪明钱偏离 + 低波蓄势。' }}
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

      <!-- Asset Class Isolation Switch -->
      <div class="asset-class-bar">
        <el-radio-group
          v-model="query.assetClass"
          size="default"
          @change="onAssetClassChange()"
        >
          <el-radio-button value="crypto">
            加密货币蓝筹池（10 因子）
          </el-radio-button>
          <el-radio-button value="stock">
            股票合约池（纯 5 因子）
          </el-radio-button>
        </el-radio-group>
        <small class="asset-class-note">
          {{ query.assetClass === 'stock'
            ? '股票合约仅使用 AF_1118 原 5 因子，剔除加密专属的残差动量与资金费率，与加密货币完全隔离。'
            : '已剔除美股合约、大宗商品、稳定币及 Meme 垃圾币（SHIB/DOGE/PEPE 等），默认按全球市值门槛筛选主流蓝筹。' }}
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
          active-text="过滤 Meme / 空气币（SHIB 等）"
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
        <p>拉取 OKX 日线与衍生品数据实时计算，或点击「查看演示 Demo」立即预览 10 因子统计检验与单币透视。</p>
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
        <!-- Real-Time Market Weather Banner -->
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

        <!-- 1. 7-Factor Statistical & Regime Leaderboard -->
        <section class="alpha-block">
          <div class="block-head">
            <div>
              <h3>1. {{ activeFactorMeta.length }} 因子风格与统计检验榜（{{ query.assetClass === 'stock' ? '股票合约池 · 纯 AF_1118' : '加密货币蓝筹池' }} · 主近 {{ evalOpts.lookback }} 日 / 辅近 30 日 · T+{{ evalOpts.horizon }}）</h3>
              <small>
                主窗口近 {{ evalOpts.lookback }} 日（T+{{ evalOpts.horizon }}，Newey-West lag={{ Math.max(0, evalOpts.horizon - 1) }}）检验长期有效性（仅用已收盘日线），近 30 日 IC 作为当下风格顺逆风辅助参考；下方综合分当前采用「{{ activeScoreModeMeta.label }}」（{{ activeScoreModeMeta.description }}）。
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
                按 Top 5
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
              width="60"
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
              label="因子与维度"
              min-width="195"
            >
              <template #default="{ row }">
                <div class="factor-name-cell">
                  <strong>{{ row.name }}</strong>
                  <el-tag
                    size="small"
                    :type="row.extension ? 'warning' : 'info'"
                    effect="plain"
                  >
                    {{ row.extension ? '扩展 · ' + row.category : row.category }}
                  </el-tag>
                  <el-tag
                    size="small"
                    :type="factorWeightTagType(row)"
                    effect="plain"
                  >
                    {{ factorWeightLabel(row) }}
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
              label="当期状态"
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
              label="Rank IC（主 / 近30日辅）"
              width="148"
              align="right"
            >
              <template #default="{ row }">
                <b :class="numTone(row.meanIC)">{{ formatFixed(row.meanIC, 4, true) }}</b>
                <div class="cell-sub">
                  近30日 <span :class="numTone(row.recent30IC)">{{ formatFixed(row.recent30IC, 3, true) }}</span>
                  <template v-if="row.recent30Label && row.recent30Status !== 'insufficient'">
                    · {{ row.recent30Label }}
                  </template>
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="NW t 值 / p 值"
              width="126"
              align="right"
            >
              <template #default="{ row }">
                <b :class="row.pValue !== null && row.pValue < 0.05 ? numTone(row.tStat) : ''">
                  {{ formatFixed(row.tStat, 2, true) }}
                </b>
                <div class="cell-sub">
                  {{ formatPValue(row.pValue) }}（{{ row.periods }}日）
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
              width="122"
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
              label="Top 5 盘中回撤 (MAE)"
              width="148"
              align="right"
            >
              <template #default="{ row }">
                <b class="f-neg">{{ formatPct(row.avgTop5Mae, 2) }}</b>
                <div class="cell-sub">
                  跌超4%占 {{ formatPct(row.top5Hit4Rate, 0) }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="当前最强 Top 3"
              min-width="144"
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

        <!-- 1.5 Factor Correlation & Redundancy Diagnostic Card -->
        <section
          v-if="report.correlation"
          class="alpha-block corr-card"
        >
          <div class="block-head corr-head">
            <div>
              <h3>因子相关性与冗余体检（近 {{ report.correlation.lookback }} 日横截面 Spearman 秩相关均值）</h3>
              <small>
                每日在横截面上计算两两因子的 Spearman 秩相关再取均值（仅用已收盘日线），帮你识别重复计分的高相关对与实际独立因子数量。
              </small>
            </div>
            <div class="corr-kpis">
              <el-tooltip
                v-if="Number.isFinite(report.correlation.effectiveN)"
                content="基于相关性矩阵特征值（PCA 参与率）估算：越接近当前总因子数说明越独立，越接近 1 说明大部分因子在重复同一件事。"
                placement="top"
                :show-after="120"
              >
                <el-tag
                  :type="effectiveNTagType(report.correlation)"
                  size="small"
                  effect="light"
                  round
                >
                  有效独立因子 {{ report.correlation.effectiveN.toFixed(1) }} / {{ report.correlation.activeValidCount }}
                </el-tag>
              </el-tooltip>
              <el-tooltip
                v-if="Number.isFinite(report.correlation.pc1Share)"
                content="第一主成分解释的方差占比：占比越高，说明越多的因子受单一共同风格（如动量）主导。"
                placement="top"
                :show-after="120"
              >
                <el-tag
                  type="info"
                  size="small"
                  effect="plain"
                  round
                >
                  主成分1占比 {{ Math.round(report.correlation.pc1Share * 100) }}%
                </el-tag>
              </el-tooltip>
              <el-tag
                :type="report.correlation.severeCount > 0 ? 'danger' : report.correlation.highPairs.length > 0 ? 'warning' : 'success'"
                size="small"
                effect="light"
                round
              >
                高冗余 (≥0.70)：{{ report.correlation.severeCount }} 对
              </el-tag>
              <el-button
                link
                type="primary"
                size="small"
                @click="corrMatrixExpanded = !corrMatrixExpanded"
              >
                {{ corrMatrixExpanded ? '收起矩阵' : '展开矩阵' }}
              </el-button>
            </div>
          </div>

          <template v-if="report.correlation.activeValidCount >= 2">
            <el-alert
              v-if="report.correlation.highPairs.length"
              :type="report.correlation.severeCount > 0 ? 'error' : 'warning'"
              :closable="false"
              show-icon
              :title="corrAlertTitle"
            >
              <template #default>
                <div class="corr-alert-body">
                  <div class="corr-pair-chips">
                    <el-tag
                      v-for="pair in report.correlation.highPairs.slice(0, 8)"
                      :key="`${pair.keyA}-${pair.keyB}`"
                      :type="pair.severity === 'danger' ? 'danger' : 'warning'"
                      size="small"
                      effect="plain"
                    >
                      {{ pair.codeA }} ↔ {{ pair.codeB }} {{ formatFixed(pair.corr, 2, true) }}（{{ pair.days }}日）
                    </el-tag>
                  </div>
                  <ul
                    v-if="report.correlation.clusters.length"
                    class="corr-cluster-list"
                  >
                    <li
                      v-for="(cluster, idx) in report.correlation.clusters"
                      :key="idx"
                    >
                      <b>同源组（r ≥ 0.65）：</b>{{ cluster.members.map(m => m.code).join(' · ') }}
                      <template v-if="Number.isFinite(cluster.avgCorr)">
                        （组内均值 {{ formatFixed(cluster.avgCorr, 2, true) }}）
                      </template>
                      <template v-if="cluster.bestKeep && Number.isFinite(cluster.bestKeep.tStat)">
                        → 当前窗 NW t 值最高为 <b>{{ cluster.bestKeep.code }}</b>（{{ formatFixed(cluster.bestKeep.tStat, 2, true) }}），可考虑组内精简
                      </template>
                    </li>
                  </ul>
                </div>
              </template>
            </el-alert>

            <el-alert
              v-else
              type="success"
              :closable="false"
              show-icon
              title="当前窗口未发现 r ≥ 0.60 的高冗余因子对，各因子横截面区分度良好。"
            />

            <div
              v-if="report.correlation.negativePairs.length"
              class="corr-neg-strip"
            >
              <span class="corr-neg-label">强负相关 / 互斥对（r ≤ -0.50，线性加权可能互相抵消）：</span>
              <el-tag
                v-for="pair in report.correlation.negativePairs.slice(0, 6)"
                :key="`neg-${pair.keyA}-${pair.keyB}`"
                type="info"
                size="small"
                effect="plain"
              >
                {{ pair.codeA }} ↔ {{ pair.codeB }} {{ formatFixed(pair.corr, 2, true) }}
              </el-tag>
            </div>

            <div
              v-show="corrMatrixExpanded"
              class="corr-matrix-wrap"
              @mouseleave="corrHover = { r: -1, c: -1 }"
            >
              <table class="corr-matrix">
                <thead>
                  <tr>
                    <th class="corr-corner">
                      因子
                    </th>
                    <th
                      v-for="(f, cIdx) in report.correlation.factors"
                      :key="`ch-${f.key}`"
                      :class="{ 'is-axis-hover': corrHover.c === cIdx }"
                    >
                      <el-tooltip
                        :content="`${f.name}（${f.category} · 有效样本 ${f.validDays} 日）`"
                        placement="top"
                        :show-after="140"
                      >
                        <span>{{ f.code }}</span>
                      </el-tooltip>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(rowFactor, rIdx) in report.correlation.factors"
                    :key="`rh-${rowFactor.key}`"
                  >
                    <th :class="{ 'is-axis-hover': corrHover.r === rIdx }">
                      <el-tooltip
                        :content="`${rowFactor.name}（${rowFactor.category} · 有效样本 ${rowFactor.validDays} 日）`"
                        placement="left"
                        :show-after="140"
                      >
                        <span>{{ rowFactor.code }}</span>
                      </el-tooltip>
                    </th>
                    <td
                      v-for="(colFactor, cIdx) in report.correlation.factors"
                      :key="`cell-${rowFactor.key}-${colFactor.key}`"
                      :class="corrCellClass(rIdx, cIdx, report.correlation.matrix[rIdx][cIdx])"
                      @mouseenter="corrHover = { r: rIdx, c: cIdx }"
                    >
                      <el-tooltip
                        :content="corrCellTooltip(rowFactor, colFactor, rIdx === cIdx, report.correlation.matrix[rIdx][cIdx])"
                        placement="top"
                        :show-after="160"
                      >
                        <span class="corr-val">
                          {{ formatCorrCell(rIdx === cIdx, report.correlation.matrix[rIdx][cIdx]) }}
                        </span>
                      </el-tooltip>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div
              v-show="corrMatrixExpanded"
              class="corr-legend"
            >
              <span><i class="swatch swatch--severe" /> ≥ +0.70 高度冗余</span>
              <span><i class="swatch swatch--high" /> +0.50 ~ +0.70 偏高重叠</span>
              <span><i class="swatch swatch--mild" /> +0.30 ~ +0.50 中度正相关</span>
              <span><i class="swatch swatch--neutral" /> -0.30 ~ +0.30 低相关正交</span>
              <span><i class="swatch swatch--neg" /> ≤ -0.50 强负相关/互斥</span>
            </div>
          </template>

          <p
            v-else
            class="corr-empty-note"
          >
            当前池内有效标的不足（需 ≥ 5 标的且至少 3 个已收盘重叠日），暂无法计算横截面相关性矩阵。
          </p>
        </section>

        <!-- 2. Single-Asset 7-Factor Detail Card -->
        <section
          v-if="selectedCoin"
          class="alpha-block"
        >
          <div class="block-head">
            <div>
              <h3>2. 单标的 {{ query.assetClass === 'stock' ? 'AF_1118 5 因子' : 'AF_1118+ 10 因子' }}透视面板</h3>
              <small>展示 OKX 最新日线各因子读数、池内横截面分位，并支持按需查看 4H/1H 入场节奏。</small>
            </div>
            <div class="coin-panel-actions">
              <el-select
                v-model="selectedInstId"
                size="small"
                filterable
                style="width: 195px"
              >
                <el-option
                  v-for="coin in sortedCoins"
                  :key="coin.instId"
                  :label="`${coin.mcapRank ? '#' + coin.mcapRank + ' ' : ''}${coin.symbol} (${exchangeBadge(coin.exchanges)})`"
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
                  v-if="selectedCoin.mcapRank"
                  size="small"
                  type="info"
                  effect="plain"
                >
                  {{ query.assetClass === 'stock' ? '池序号' : '市值' }} #{{ selectedCoin.mcapRank }}
                </el-tag>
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
                v-for="factor in activeFactorMeta"
                :key="factor.key"
                class="af-factor-item"
                :class="{ 'is-observation': isObservationFactor(factor.key) }"
              >
                <div class="af-factor-top">
                  <span>
                    {{ factor.category }} · {{ factor.name }}
                    <em
                      v-if="isObservationFactor(factor.key)"
                      class="obs-badge"
                    >仅观察</em>
                    <em
                      v-else-if="isDampedFactor(factor.key)"
                      class="obs-badge obs-badge--warn"
                    >降权</em>
                    <em
                      v-else-if="Number.isFinite(report.factorWeights?.[factor.key])"
                      class="obs-badge"
                    >权 {{ Math.round(report.factorWeights[factor.key] * 100) }}%</em>
                  </span>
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
                <small
                  v-if="selectedCoin.byExchange.okx && selectedCoin.byExchange.binance && factor.key !== 'resmom'"
                  class="exchange-split"
                >
                  OKX {{ formatFactorCompact(selectedCoin.byExchange.okx[factor.key], factor.format) }} · BN {{ formatFactorCompact(selectedCoin.byExchange.binance[factor.key], factor.format) }}
                </small>
              </div>
            </div>

            <div
              v-if="selectedTimingEval"
              class="af-timing-bar"
              :class="`af-timing-bar--${selectedTimingEval.tagType}`"
            >
              <div class="af-timing-head">
                <div class="af-timing-title">
                  <strong>4H 位置 + 1H 入场节奏（防 1D 滞后追高）</strong>
                  <el-tag
                    size="small"
                    :type="selectedTimingEval.tagType"
                    effect="light"
                  >
                    {{ selectedTimingEval.verdictLabel }}
                  </el-tag>
                </div>
                <el-button
                  link
                  type="primary"
                  size="small"
                  :loading="selectedTimingLoading"
                  @click="refreshSelectedTiming()"
                >
                  刷新 4H/1H
                </el-button>
              </div>
              <ul class="af-timing-list">
                <li
                  v-for="sig in selectedTimingEval.items"
                  :key="sig.key"
                  :class="`is-${sig.level}`"
                >
                  <span
                    class="af-timing-dot"
                    aria-hidden="true"
                  />
                  <b>{{ sig.label }}：</b>{{ sig.text }}
                </li>
              </ul>
              <div
                v-if="selectedTimingHint"
                class="af-timing-summary"
              >
                <span v-if="selectedTimingHint.pullbackZone">
                  回踩参考区：<b>{{ selectedTimingHint.pullbackZone }}</b>
                </span>
                <span v-if="selectedTimingHint.swingStopPrice !== null && selectedTimingHint.swingStopPct !== null">
                  1H 结构止损：<b>{{ formatTimingPrice(selectedTimingHint.swingStopPrice) }}</b>（-{{ (selectedTimingHint.swingStopPct * 100).toFixed(1) }}%）
                </span>
                <span v-if="selectedTimingHint.normalDipPct !== null">
                  4H 正常洗盘：<b>约 {{ (selectedTimingHint.normalDipPct * 100).toFixed(1) }}%</b><template v-if="selectedTimingHint.safeLev"> · 防洗盘建议 ≤ <b>{{ selectedTimingHint.safeLev }}×</b></template>
                </span>
              </div>
            </div>

            <div class="af-card-foot">
              <span>前 20 日低点：<b>{{ formatPrice(selectedCoin.prevLow) }}</b></span>
              <span>前 20 日高点：<b>{{ formatPrice(selectedCoin.prevHigh) }}</b></span>
              <span v-if="Number.isFinite(selectedCoin.atr14Pct)">
                1D ATR 波动：<b>{{ formatPct(selectedCoin.atr14Pct, 1) }}</b>
              </span>
              <span v-if="Number.isFinite(selectedCoin.atr4dPct)">
                4D ATR 波动：<b>{{ formatPct(selectedCoin.atr4dPct, 1) }}</b>
              </span>
              <span v-if="query.assetClass === 'crypto' && Number.isFinite(selectedCoin.latestFundingRate)">
                最新 8h 均费率：<b :class="numTone(-selectedCoin.latestFundingRate)">{{ formatPct(selectedCoin.latestFundingRate, 4, true) }}</b>
              </span>
              <span v-if="query.assetClass === 'crypto' && Number.isFinite(selectedCoin.latestTopPosRatio)">
                大户持仓多空比：<b>{{ selectedCoin.latestTopPosRatio.toFixed(2) }}</b>
                <template v-if="Number.isFinite(selectedCoin.latestAllAcctRatio)">
                  （全市场人数 {{ selectedCoin.latestAllAcctRatio.toFixed(2) }}）
                </template>
              </span>
              <span>{{ evalOpts.scoreMode === 'core' ? 'AF 核心3因子分' : 'AF_1118 5因子分' }}：<b>{{ selectedCoin.af1118Score !== null ? selectedCoin.af1118Score.toFixed(1) : '—' }}</b></span>
              <span v-if="query.assetClass === 'crypto'">{{ activeScoreModeMeta.shortLabel }}综合分：<b>{{ selectedCoin.compositeScore !== null ? selectedCoin.compositeScore.toFixed(1) : '—' }}</b></span>
              <span v-if="evalOpts.scoreMode !== 'equal'">原版等权对照：<b>{{ selectedCoin.equalScore !== null ? selectedCoin.equalScore.toFixed(1) : '—' }}</b></span>
              <el-button
                v-if="!selectedTimingEval"
                link
                type="primary"
                size="small"
                :loading="selectedTimingLoading"
                @click="refreshSelectedTiming()"
              >
                按需查看 4H/1H
              </el-button>
            </div>
          </div>
        </section>

        <!-- 3. Universe Cross-Sectional Ranking Table -->
        <section class="alpha-block">
          <div class="block-head">
            <div>
              <h3>3. {{ query.assetClass === 'stock' ? '股票合约池 · 5 因子横截面排名' : '加密货币蓝筹池 · 10 因子横截面排名' }}</h3>
              <small>点击任意行查看单标的明细；前 5 候选自动检测 4H/1H 买点（防追高吃 5% 回踩），低排名但 SEQ10 + 反拥挤转强标的会标出「反转观察」。</small>
            </div>
            <div class="coin-table-tools">
              <el-button
                size="small"
                plain
                :loading="batchTimingLoading"
                @click="loadBatchTiming(true)"
              >
                {{ batchTimingLoading ? `扫描 4H/1H (${batchTimingProgress.done}/${batchTimingProgress.total})…` : '扫描全部 4H/1H 买点' }}
              </el-button>
              <el-select
                v-model="activeCoinSort"
                size="small"
                style="width: 195px"
              >
                <el-option
                  :label="`${activeScoreModeMeta.shortLabel}综合分`"
                  value="composite"
                />
                <el-option
                  v-if="query.assetClass === 'crypto'"
                  :label="evalOpts.scoreMode === 'core' ? '按 AF 核心 (3因子)' : '按 AF_1118 (5因子)'"
                  value="af1118"
                />
                <el-option
                  :label="query.assetClass === 'stock' ? '按股票池序号' : '按全球市值排名'"
                  value="mcap"
                />
                <el-option
                  v-for="factor in activeFactorMeta"
                  :key="factor.key"
                  :label="'按 ' + factor.name"
                  :value="factor.key"
                />
              </el-select>
              <el-input
                v-model="symbolFilter"
                size="small"
                clearable
                :placeholder="query.assetClass === 'stock' ? '筛选如 NVDA' : '筛选如 BTC / SOL'"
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
              label="排名"
              width="54"
              align="center"
            >
              <template #default="{ $index }">
                {{ $index + 1 }}
              </template>
            </el-table-column>

            <el-table-column
              :label="query.assetClass === 'stock' ? '标的 / 来源' : '标的（市值 / 来源）'"
              min-width="156"
              fixed
            >
              <template #default="{ row }">
                <div class="symbol-cell">
                  <strong>{{ row.symbol }}</strong>
                  <span
                    v-if="row.mcapRank"
                    class="mcap-badge"
                  >
                    {{ query.assetClass === 'stock' ? '#' : '市值#' }}{{ row.mcapRank }}
                  </span>
                  <el-tag
                    size="small"
                    :type="row.dualExchange ? 'success' : 'info'"
                    effect="plain"
                  >
                    {{ exchangeBadge(row.exchanges) }}
                  </el-tag>
                  <el-tooltip
                    v-if="row.reversalWatch"
                    content="综合分靠后，但 SEQ10 影线确认与反拥挤/防御分位已进入前 30%，可留意早期反转"
                    placement="top"
                    :show-after="120"
                  >
                    <el-tag
                      size="small"
                      type="warning"
                      effect="plain"
                    >
                      反转观察
                    </el-tag>
                  </el-tooltip>
                </div>
                <div class="cell-sub">
                  <template v-if="row.mcapUsd">
                    市值 {{ formatMcap(row.mcapUsd) }} ·
                  </template>
                  均额 {{ formatVolume(row.volCcy24h) }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="日线收盘 / 24h"
              min-width="116"
              align="right"
            >
              <template #default="{ row }">
                <div>{{ formatPrice(row.close) }}</div>
                <small :class="numTone(row.change24h)">{{ formatPct(row.change24h, 2, true) }}</small>
              </template>
            </el-table-column>

            <el-table-column
              :label="query.assetClass === 'stock' ? `${activeScoreModeMeta.shortLabel}分` : `${activeScoreModeMeta.shortLabel} / AF`"
              width="124"
              align="right"
            >
              <template #default="{ row }">
                <b>{{ row.compositeScore !== null ? row.compositeScore.toFixed(1) : '—' }}</b>
                <div
                  v-if="query.assetClass === 'crypto'"
                  class="cell-sub"
                >
                  {{ evalOpts.scoreMode === 'core' ? 'AF3' : 'AF5' }} {{ row.af1118Score !== null ? row.af1118Score.toFixed(1) : '—' }}
                </div>
                <div
                  v-else-if="evalOpts.scoreMode !== 'equal'"
                  class="cell-sub"
                >
                  等权 {{ row.equalScore !== null ? row.equalScore.toFixed(1) : '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="4H/1H 入场提示"
              min-width="156"
              align="left"
            >
              <template #default="{ row }">
                <el-tooltip
                  v-if="timingHintForRow(row)"
                  :content="timingTooltipForRow(row)"
                  placement="top"
                  :show-after="140"
                >
                  <div class="timing-cell">
                    <div class="timing-cell-top">
                      <el-tag
                        :type="timingHintForRow(row).tagType"
                        size="small"
                        effect="light"
                      >
                        {{ timingHintForRow(row).badge }}
                      </el-tag>
                      <span
                        v-if="timingHintForRow(row).safeLev"
                        class="timing-lev"
                      >
                        ≤{{ timingHintForRow(row).safeLev }}×
                      </span>
                    </div>
                    <div
                      v-if="timingHintForRow(row).subText"
                      class="cell-sub timing-cell-sub"
                    >
                      {{ timingHintForRow(row).subText }}
                    </div>
                  </div>
                </el-tooltip>
                <span
                  v-else-if="factorState.timingLoading[row.symbol]"
                  class="cell-sub"
                >
                  获取 4H/1H 中…
                </span>
                <el-button
                  v-else
                  link
                  type="primary"
                  size="small"
                  @click.stop="refreshCoinTiming(row.symbol)"
                >
                  查 4H/1H
                </el-button>
              </template>
            </el-table-column>

            <el-table-column
              label="1D / 4D ATR 波动"
              min-width="142"
              align="right"
            >
              <template #default="{ row }">
                <el-tooltip
                  v-if="Number.isFinite(row.atr14Pct) || Number.isFinite(row.atr4dPct)"
                  :content="atrTooltip(row)"
                  placement="top"
                  :show-after="150"
                >
                  <div class="atr-cell">
                    <div>
                      <span class="atr-tag">1D</span>
                      <b :class="atrTone(row.atr14Pct)">{{ formatPct(row.atr14Pct, 1) }}</b>
                    </div>
                    <div
                      v-if="Number.isFinite(row.atr4dPct)"
                      class="cell-sub timing-cell-sub"
                    >
                      4D {{ formatPct(row.atr4dPct, 1) }}
                    </div>
                  </div>
                </el-tooltip>
                <span
                  v-else
                  class="cell-sub"
                >
                  —
                </span>
              </template>
            </el-table-column>

            <el-table-column
              label="BRK20 距前高"
              width="110"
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
              label="RM12 区间迁移"
              width="112"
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
              label="SEQ10 影线确认"
              width="116"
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
              :label="evalOpts.scoreMode === 'core' ? 'CMF20 (观察)' : 'CMF20 资金流'"
              width="114"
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
              :label="evalOpts.scoreMode === 'core' ? 'DTI (观察)' : 'DTI 尾部改善'"
              width="110"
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
              v-if="query.assetClass === 'crypto'"
              label="RESMOM20 残差"
              width="118"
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
              v-if="query.assetClass === 'crypto'"
              label="CARRY3D 费率反向"
              width="126"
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
              v-if="query.assetClass === 'crypto'"
              label="OIDIV5 价仓确认"
              width="120"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.oidiv)">{{ formatFactorValue(row.oidiv, 'percent') }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.oidiv || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              v-if="query.assetClass === 'crypto'"
              label="SMARTLS 聪明钱"
              width="120"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.smartls)">{{ formatFixed(row.smartls, 2, true) }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.smartls || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              v-if="query.assetClass === 'crypto'"
              label="VOLC 低波蓄势"
              width="116"
              align="right"
            >
              <template #default="{ row }">
                <span :class="numTone(row.volc)">{{ formatFixed(row.volc, 3, true) }}</span>
                <div class="cell-sub">
                  #{{ row.ranks.volc || '—' }}
                </div>
              </template>
            </el-table-column>

            <el-table-column
              label="20日价格位置"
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
  ElTable,
  ElTableColumn,
  ElTag,
  ElTooltip,
} from 'element-plus';
import { OBSERVATION_FACTOR_KEYS, SCORE_WEIGHT_MODES, evaluateFactorUniverse } from './evaluation.mjs';
import { loadMarketUniverse } from './okxMarket.mjs';
import { buildDemoUniverse } from './demoUniverse.mjs';
import {
  atrStopPrice,
  ensureEntryTiming,
  ensureEntryTimingsBatch,
  factorMetaForClass,
  factorState,
  formatAssetPrice as formatPrice,
  formatFactorCompact,
  formatFactorDetailed as formatFactorValue,
  isAlphaLiveAllowed,
  rangeLabel as rangeText,
  rangeTagType,
  readPreferredScoreMode,
  setFactorPool,
  writePreferredScoreMode,
} from './factorStore.mjs';
import { evaluateEntryTiming, formatTimingPrice, summarizeTimingHint } from './entryTiming.mjs';
import { journalNav } from '../../composables/journalNavigation';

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
  assetClass: 'crypto',
  exchangeMode: 'okx',
  instType: 'SWAP',
  limit: 15,
  bars: 300,
  symbols: '',
  excludeMeme: true,
  minMarketCapUsd: 3000000000,
});

const activeFactorMeta = computed(() => factorMetaForClass(query.assetClass));

const evalOpts = reactive({
  closedOnly: false,
  weightRecent: true,
  halfLifeBars: 5.0,
  horizon: 5,
  lookback: 180,
  sortBy: 'tstat',
  scoreMode: readPreferredScoreMode(),
});

const activeScoreModeMeta = computed(() => SCORE_WEIGHT_MODES[evalOpts.scoreMode] || SCORE_WEIGHT_MODES.adaptive);
const observationSet = new Set(OBSERVATION_FACTOR_KEYS);

const weatherRuleTooltip = computed(() => {
  const absCut = query.assetClass === 'stock' ? '4.5%' : '6.5%';
  return `判定口径（无 180 日滞后）：① 弱势/高波防御 = 基准跌破 20/50日线，或池内 ≤35% 标的站上 20日线，或 1D 均波幅较 60日常态放大 ≥1.25×（或 ≥${absCut}）；② 趋势顺风 = 基准站上 20/50日线、池内 ≥55% 站上 20日线且波动正常；③ 其余为常规震荡。`;
});

watch(() => evalOpts.scoreMode, mode => {
  writePreferredScoreMode(mode);
});

function isObservationFactor(key) {
  if (evalOpts.scoreMode === 'adaptive') {
    return report.value?.factorWeights?.[key] === 0;
  }
  return evalOpts.scoreMode === 'core' && observationSet.has(key);
}

function isDampedFactor(key) {
  return evalOpts.scoreMode === 'damped' && observationSet.has(key);
}

function factorWeightTagType(row) {
  if (row?.observationOnly) return 'info';
  if (row?.rawWeight > 1.05) return 'success';
  if (row?.rawWeight < 0.95) return 'warning';
  return 'primary';
}

function factorWeightLabel(row) {
  const pct = Number.isFinite(row?.weight) ? Math.round(row.weight * 100) : 0;
  if (row?.observationOnly) return '仅观察 0%';
  if (row?.rawWeight > 1.05) return `提权 ${pct}%`;
  if (row?.rawWeight < 0.95) return `降权 ${pct}%`;
  return `权重 ${pct}%`;
}

const activeCoinSort = ref('composite');
const symbolFilter = ref('');
const selectedInstId = ref('');
const pendingFocusSymbol = ref('');
const corrMatrixExpanded = ref(true);
const corrHover = ref({ r: -1, c: -1 });
const batchTimingLoading = ref(false);
const batchTimingProgress = reactive({ done: 0, total: 0 });
let lastAutoTimingKey = '';

const corrAlertTitle = computed(() => {
  const corr = report.value?.correlation;
  if (!corr || !corr.highPairs?.length) return '';
  if (corr.severeCount > 0) {
    return `发现 ${corr.severeCount} 对高度冗余因子（r ≥ 0.70），共 ${corr.highPairs.length} 对相关 ≥ 0.60，存在重复计分风险`;
  }
  return `发现 ${corr.highPairs.length} 对偏高重叠因子（0.60 ≤ r < 0.70），可结合下方实盘 IC 评估是否合并`;
});

function effectiveNTagType(corr) {
  if (!corr || !Number.isFinite(corr.effectiveN) || !corr.activeValidCount) return 'info';
  const ratio = corr.effectiveN / corr.activeValidCount;
  if (ratio >= 0.65) return 'success';
  if (ratio >= 0.45) return 'warning';
  return 'danger';
}

function formatCorrCell(isDiag, cell) {
  if (isDiag) return cell?.corr === 1 ? '1.00' : '—';
  if (!cell || !Number.isFinite(cell.corr)) return '—';
  const sign = cell.corr > 0 ? '+' : '';
  return sign + cell.corr.toFixed(2);
}

function corrCellClass(rIdx, cIdx, cell) {
  const hovered = corrHover.value.r === rIdx || corrHover.value.c === cIdx;
  if (rIdx === cIdx) return ['corr-cell--diag', hovered && 'is-cross'];
  const val = cell?.corr;
  if (!Number.isFinite(val)) return ['corr-cell--empty', hovered && 'is-cross'];
  let tone = 'corr-cell--neutral';
  if (val >= 0.70) tone = 'corr-cell--severe';
  else if (val >= 0.50) tone = 'corr-cell--high';
  else if (val >= 0.30) tone = 'corr-cell--mild';
  else if (val <= -0.50) tone = 'corr-cell--neg';
  else if (val <= -0.30) tone = 'corr-cell--mild-neg';
  return [tone, hovered && 'is-cross'];
}

function corrCellTooltip(rowFactor, colFactor, isDiag, cell) {
  if (isDiag) {
    return `${rowFactor.name}（有效样本 ${cell?.days ?? 0} 日）`;
  }
  if (!cell || !Number.isFinite(cell.corr)) {
    return `${rowFactor.code} ↔ ${colFactor.code}：有效重叠日不足（仅 ${cell?.days ?? 0} 日）`;
  }
  const v = cell.corr;
  let verdict = '低相关正交';
  if (v >= 0.70) verdict = '高度冗余（建议同簇只留 1 个）';
  else if (v >= 0.50) verdict = '偏高重叠';
  else if (v >= 0.30) verdict = '中度正相关';
  else if (v <= -0.50) verdict = '强负相关 / 互斥';
  else if (v <= -0.30) verdict = '中度负相关';
  const sign = v > 0 ? '+' : '';
  return `${rowFactor.code} ↔ ${colFactor.code}：横截面秩相关 ${sign}${v.toFixed(3)}（重叠 ${cell.days} 日）· ${verdict}`;
}

function timingHintForRow(row) {
  if (!row?.symbol) return null;
  const timing = factorState.timingBySymbol[row.symbol];
  if (!timing) return null;
  return summarizeTimingHint(timing, {
    direction: '做多',
    atr1dPct: row.atr14Pct ?? null,
    score1d: row.compositeScore ?? null,
  });
}

function timingTooltipForRow(row) {
  const hint = timingHintForRow(row);
  if (!hint) return '';
  const extra = [];
  if (hint.pullbackZone) extra.push(`回踩参考区：${hint.pullbackZone}`);
  if (hint.safeLev) extra.push(`防洗盘杠杆建议 ≤ ${hint.safeLev}×`);
  return [hint.tooltip, ...extra].filter(Boolean).join('；');
}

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
    direction: '做多',
    atr1dPct: coin.atr14Pct ?? null,
    score1d: coin.compositeScore ?? null,
  });
});

const selectedTimingHint = computed(() => {
  const coin = selectedCoin.value;
  if (!coin || !selectedTiming.value) return null;
  return summarizeTimingHint(selectedTiming.value, {
    direction: '做多',
    atr1dPct: coin.atr14Pct ?? null,
    score1d: coin.compositeScore ?? null,
  });
});

function atrTooltip(coin) {
  const parts = [];
  if (Number.isFinite(coin.atr14Pct)) {
    const stop1d = atrStopPrice(coin, coin.atr14Pct);
    parts.push(`1日 ATR(14) ${formatPct(coin.atr14Pct, 1)}${stop1d !== null ? `（1×ATR 参考损 ${formatPrice(stop1d)}）` : ''}`);
  }
  if (Number.isFinite(coin.atr4dPct)) {
    const stop4d = atrStopPrice(coin, coin.atr4dPct);
    parts.push(`4日 ATR ${formatPct(coin.atr4dPct, 1)}${stop4d !== null ? `（4日波幅参考损 ${formatPrice(stop4d)}）` : ''}`);
  }
  return parts.join('；');
}

function atrTone(atrPct) {
  if (!Number.isFinite(atrPct)) return '';
  if (atrPct >= 0.08) return 'val-neg';
  if (atrPct >= 0.05) return 'val-warn';
  return '';
}

function refreshSelectedTiming() {
  const sym = selectedCoin.value?.symbol;
  if (!sym) return;
  void ensureEntryTiming(sym, {
    instType: query.instType,
    refresh: true,
    allowDemo: meta.source === 'demo',
  });
}

function isLiveAllowed() {
  return isAlphaLiveAllowed();
}

const guestDemoOnly = ref(!isLiveAllowed());

const report = computed(() => evaluateFactorUniverse(rawCoins.value, {
  ...evalOpts,
  assetClass: query.assetClass,
}));

watch(
  [report, () => meta.source, () => meta.fetchedAt, () => query.assetClass],
  ([rep, source, fetchedAt, assetClass]) => {
    if (!rep?.coins?.length) return;
    setFactorPool(assetClass, {
      coins: rep.coins,
      leaderboard: rep.leaderboard,
      latestTs: rep.latestTs,
      source,
      fetchedAt,
      horizon: rep.horizon,
      lookback: rep.lookback,
      scoreMode: rep.scoreMode,
      marketWeather: rep.marketWeather,
      factorWeights: rep.factorWeights,
    });
  },
  { immediate: true },
);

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
      if (targetClass === 'stock' && ['resmom', 'carry', 'oidiv', 'smartls', 'volc', 'af1118'].includes(activeCoinSort.value)) {
        activeCoinSort.value = 'composite';
      }
      if (hasLoadedOnce.value) onQueryChange();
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

const sortedCoins = computed(() => {
  const key = activeCoinSort.value;
  return [...report.value.coins].sort((a, b) => {
    if (key === 'mcap') {
      const ra = a.mcapRank ?? 9999;
      const rb = b.mcapRank ?? 9999;
      return ra - rb;
    }
    const va = key === 'composite' ? a.compositeScore : key === 'af1118' ? a.af1118Score : a[key];
    const vb = key === 'composite' ? b.compositeScore : key === 'af1118' ? b.af1118Score : b[key];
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
  const topKey = `${query.assetClass}:${query.instType}:${meta.source}:${list.slice(0, 5).map(c => c.symbol).join(',')}`;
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
  return `${ex} · ${poolTag}${meta.fromLocalCache ? '（本机缓存）' : ''}`;
});

function loadDemo() {
  error.value = '';
  const result = buildDemoUniverse({
    assetClass: query.assetClass,
    exchangeMode: query.exchangeMode,
    instType: query.instType,
    limit: query.limit,
    bars: query.bars,
  });
  rawCoins.value = result.coins;
  meta.source = 'demo';
  meta.activeExchanges = result.activeExchanges;
  meta.mcapSource = result.mcapSource;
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
    error.value = err?.message || 'OKX 日线数据拉取失败。';
  } finally {
    loading.value = false;
  }
}

function onAssetClassChange() {
  query.symbols = '';
  symbolFilter.value = '';
  query.limit = query.assetClass === 'stock' ? 20 : 15;
  if (query.assetClass === 'stock' && ['resmom', 'carry', 'oidiv', 'smartls', 'volc', 'af1118'].includes(activeCoinSort.value)) {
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
  guestDemoOnly.value = !isLiveAllowed();
  if (guestDemoOnly.value) {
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
  journalNav.prefillEntry(symbol);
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
  if (status === 'reversed') return 'danger';
  return 'info';
}

function rankTagType(pct) {
  if (!Number.isFinite(pct)) return 'info';
  if (pct >= 80) return 'success';
  if (pct <= 20) return 'danger';
  return 'info';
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

function formatPValue(p) {
  if (!Number.isFinite(p)) return 'p —';
  if (p < 0.001) return 'p < 0.001';
  return 'p = ' + p.toFixed(3);
}

function formatPct(value, digits = 2, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const pct = value * 100;
  const sign = signed && pct > 0 ? '+' : '';
  return sign + pct.toFixed(digits) + '%';
}

function formatVolume(value) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e9) return (value / 1e9).toFixed(2) + 'B';
  if (value >= 1e6) return (value / 1e6).toFixed(1) + 'M';
  if (value >= 1e3) return (value / 1e3).toFixed(0) + 'K';
  return value.toFixed(0);
}

function formatMcap(value) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e12) return '$' + (value / 1e12).toFixed(2) + 'T';
  if (value >= 1e9) return '$' + (value / 1e9).toFixed(1) + 'B';
  if (value >= 1e6) return '$' + (value / 1e6).toFixed(0) + 'M';
  return '$' + value.toFixed(0);
}

watch(
  [() => journalNav.activeTab, () => journalNav.cloudSignedIn],
  ([tab]) => {
    guestDemoOnly.value = !isLiveAllowed();
    if (tab === 'factors-view' && !hasLoadedOnce.value && !loading.value) {
      const isPreviewDemo = journalNav.previewDemo || new URLSearchParams(window.location.search).get('demo') === '1';
      if (isPreviewDemo || guestDemoOnly.value) loadDemo();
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
  border: 1px solid var(--line-soft, #e1ebe8);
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
  gap: 5px;
}
.mcap-badge {
  font-size: 11px;
  color: var(--muted, #57686b);
  background: var(--surface-subtle, #eef4f2);
  padding: 1px 5px;
  border-radius: 4px;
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
  color: var(--pos-ink, #14533c);
}
.val-neg {
  color: var(--neg-ink, #b42318);
}
.val-warn {
  color: var(--surface-warn-ink, #b45309);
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
  background: var(--surface-tint, #f4faf7);
  border: 1px solid var(--surface-tint-border, #c6e0d5);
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
  background: var(--surface-elevated, #fff);
  border: 1px solid var(--line-soft, #dbe9e3);
}
.af-factor-item.is-observation {
  border-style: dashed;
  opacity: 0.78;
}
.obs-badge {
  display: inline-block;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: 4px;
  font-style: normal;
  font-size: 10.5px;
  background: var(--surface-subtle, #eef5f2);
  color: var(--muted, #57686b);
}
.obs-badge--warn {
  background: var(--surface-warn, #fff8eb);
  color: var(--surface-warn-ink, #9a5b08);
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
  border-top: 1px dashed var(--line-soft, #e1ebe8);
  font-variant-numeric: tabular-nums;
}
.af-card-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  padding-top: 8px;
  border-top: 1px dashed var(--surface-tint-border, #c6e0d5);
  font-size: 12.5px;
  color: var(--muted, #57686b);
}
.af-card-foot b {
  color: var(--ink, #172e28);
  font-variant-numeric: tabular-nums;
}
.af-timing-bar {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--line-soft, #dbe9e3);
  background: var(--surface-elevated, #fff);
  font-size: 12.5px;
}
.af-timing-bar--success {
  border-color: #b7dfc9;
  background: #f4fbf7;
}
.af-timing-bar--warning {
  border-color: #f0d8a8;
  background: #fffaf0;
}
.af-timing-bar--danger {
  border-color: #f3c1bc;
  background: #fff5f4;
}
.af-timing-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
}
.af-timing-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.af-timing-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
  line-height: 1.45;
  color: var(--ink, #172e28);
}
.af-timing-list li {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 4px;
}
.af-timing-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  margin-right: 3px;
  background: #1a8a56;
}
.af-timing-list li.is-warn .af-timing-dot {
  background: #c88a12;
}
.af-timing-list li.is-danger .af-timing-dot {
  background: #c5362e;
}
.af-timing-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  padding-top: 6px;
  border-top: 1px dashed var(--line-soft, #dbe9e3);
  font-size: 12px;
  color: var(--muted, #57686b);
}
.af-timing-summary b {
  color: var(--ink, #172e28);
  font-variant-numeric: tabular-nums;
}
.atr-cell {
  display: inline-grid;
  justify-items: end;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}
.atr-tag {
  margin-right: 4px;
  font-size: 11px;
  color: var(--muted, #57686b);
}
.timing-cell {
  display: grid;
  gap: 2px;
}
.timing-cell-top {
  display: flex;
  align-items: center;
  gap: 6px;
}
.timing-lev {
  font-size: 11px;
  font-weight: 600;
  color: var(--muted, #57686b);
  font-variant-numeric: tabular-nums;
}
.timing-cell-sub {
  font-variant-numeric: tabular-nums;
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
.corr-card {
  padding: 16px 18px;
  border-radius: 12px;
  background: var(--surface-soft, #f7fbf9);
  border: 1px solid var(--line-soft, #dfeae6);
}
.corr-head {
  align-items: center;
}
.corr-kpis {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.corr-alert-body {
  display: grid;
  gap: 8px;
  margin-top: 4px;
}
.corr-pair-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.corr-cluster-list {
  margin: 0;
  padding-left: 18px;
  display: grid;
  gap: 3px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ink, #172e28);
}
.corr-neg-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--surface-elevated, #fff);
  border: 1px dashed var(--line-soft, #d5e4df);
  font-size: 12px;
}
.corr-neg-label {
  color: var(--muted, #57686b);
}
.corr-matrix-wrap {
  overflow-x: auto;
  border-radius: 10px;
  border: 1px solid var(--line-soft, #dfeae6);
  background: var(--surface-elevated, #fff);
}
.corr-matrix {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  table-layout: fixed;
  min-width: 560px;
}
.corr-matrix th,
.corr-matrix td {
  padding: 7px 4px;
  text-align: center;
  border-bottom: 1px solid var(--line-soft, #e8f0ed);
  border-right: 1px solid var(--line-soft, #e8f0ed);
  white-space: nowrap;
}
.corr-matrix tr:last-child th,
.corr-matrix tr:last-child td {
  border-bottom: none;
}
.corr-matrix th:last-child,
.corr-matrix td:last-child {
  border-right: none;
}
.corr-matrix thead th {
  background: var(--surface-soft, #f3f8f6);
  color: var(--muted, #4d5f62);
  font-weight: 600;
  font-size: 11px;
}
.corr-matrix tbody th {
  background: var(--surface-soft, #f3f8f6);
  color: var(--ink, #172e28);
  font-weight: 600;
  font-size: 11px;
  text-align: left;
  padding-left: 10px;
  width: 82px;
}
.corr-matrix .corr-corner {
  text-align: left;
  padding-left: 10px;
  width: 82px;
}
.corr-matrix th.is-axis-hover {
  background: #e2efe9;
  color: #10372b;
}
.corr-val {
  display: block;
  cursor: default;
}
.corr-cell--diag {
  background: #f1f5f3;
  color: #88989b;
}
.corr-cell--empty {
  color: #a0b0b2;
}
.corr-cell--neutral {
  background: #ffffff;
  color: #4f6164;
}
.corr-cell--mild {
  background: #fff9eb;
  color: #8a5a10;
}
.corr-cell--high {
  background: #ffedd5;
  color: #9a3412;
  font-weight: 600;
}
.corr-cell--severe {
  background: #fee2e2;
  color: #b91c1c;
  font-weight: 700;
}
.corr-cell--mild-neg {
  background: #eff8ff;
  color: #1d5d8c;
}
.corr-cell--neg {
  background: #dbeafe;
  color: #1e40af;
  font-weight: 600;
}
.corr-matrix td.is-cross {
  box-shadow: inset 0 0 0 1px rgba(20, 83, 60, 0.22);
}
.corr-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  font-size: 11.5px;
  color: var(--muted, #57686b);
}
.corr-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.swatch {
  display: inline-block;
  width: 11px;
  height: 11px;
  border-radius: 3px;
  border: 1px solid rgba(0, 0, 0, 0.08);
}
.swatch--severe {
  background: #fee2e2;
}
.swatch--high {
  background: #ffedd5;
}
.swatch--mild {
  background: #fff9eb;
}
.swatch--neutral {
  background: #ffffff;
}
.swatch--neg {
  background: #dbeafe;
}
.corr-empty-note {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted, #57686b);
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
