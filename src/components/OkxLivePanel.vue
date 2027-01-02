<template>
  <section
    v-if="liveVisible || pendingClosures.length"
    class="okx-live-panel"
    aria-label="OKX 实时持仓与待复盘平仓"
  >
    <template v-if="liveVisible">
      <div
        v-if="!okxLive.configured"
        class="okx-unconfigured-bar"
      >
        <div class="okx-unconfigured-copy">
          <strong>OKX 实时接入</strong>
          <span>绑定只读 API 后自动拉取实时开仓与平仓盈亏，告别每次手动导出 CSV。</span>
        </div>
        <el-button
          type="primary"
          plain
          size="small"
          @click="okxLive.openConfig()"
        >
          接入 OKX 只读 API
        </el-button>
      </div>

      <div
        v-else
        class="okx-configured-box"
      >
        <div class="okx-live-head">
          <div class="okx-live-title">
            <strong>OKX 实时持仓</strong>
            <el-tag
              :type="positions.length ? 'success' : 'info'"
              effect="light"
              size="small"
              round
            >
              {{ positions.length }} 笔持仓
            </el-tag>
            <el-tag
              v-if="unloggedCount > 0"
              type="warning"
              effect="light"
              size="small"
              round
            >
              {{ unloggedCount }} 笔待补录决策
            </el-tag>
            <span
              v-if="equityText"
              class="okx-equity-chip"
            >
              账户权益 {{ equityText }}
              <el-button
                v-if="canSyncEquity"
                link
                type="primary"
                size="small"
                @click="applyEquityToRisk"
              >
                填入风控
              </el-button>
            </span>
          </div>

          <div class="okx-live-actions">
            <span
              v-if="okxLive.lastSyncAt"
              class="okx-sync-time"
            >
              同步于 {{ formatShortTime(okxLive.lastSyncAt) }}
            </span>
            <el-button
              size="small"
              plain
              :loading="okxLive.refreshingLive"
              @click="handleRefreshLive"
            >
              刷新持仓
            </el-button>
            <el-button
              size="small"
              type="primary"
              plain
              :loading="okxLive.syncing"
              @click="handleSyncAll"
            >
              同步历史
            </el-button>
            <el-button
              size="small"
              text
              @click="okxLive.openConfig()"
            >
              配置
            </el-button>
          </div>
        </div>

        <el-alert
          v-if="okxLive.lastStatus === 'error' && okxLive.lastError"
          type="error"
          show-icon
          :closable="false"
          :title="okxLive.lastError"
          class="okx-live-error"
        />
        <el-alert
          v-else-if="okxLive.algoDegraded"
          type="warning"
          show-icon
          :closable="false"
          title="OKX 止盈止损挂单拉取临时受限，当前沿用上次缓存值（不会误清止损）。"
          class="okx-live-error"
        />

        <div
          v-if="leverageSummary.ratio !== null && positions.length"
          class="okx-leverage-bar"
          :class="`okx-leverage-bar--${leverageSummary.level}`"
        >
          <div class="okx-leverage-top">
            <div class="okx-leverage-main">
              <span class="okx-leverage-label">总有效杠杆（总名义 / 账户权益）</span>
              <strong
                class="okx-leverage-value"
                :class="`is-${leverageSummary.level}`"
              >
                {{ leverageSummary.ratio.toFixed(2) }}×
              </strong>
              <span class="okx-leverage-limit">/ {{ leverageSummary.limit }}× 上限</span>
            </div>
            <div class="okx-leverage-meta">
              <span>总名义 {{ formatAmount(leverageSummary.totalNotional) }} USDT ÷ 权益 {{ formatAmount(leverageSummary.equity) }} USDT</span>
              <el-tag
                :type="leverageSummary.level === 'danger' ? 'danger' : leverageSummary.level === 'warn' ? 'warning' : 'success'"
                :effect="leverageSummary.level === 'danger' ? 'dark' : 'light'"
                size="small"
                round
              >
                {{ leverageStatusLabel }}
              </el-tag>
            </div>
          </div>
          <el-progress
            :percentage="leverageSummary.percent"
            :status="leverageSummary.level === 'danger' ? 'exception' : leverageSummary.level === 'warn' ? 'warning' : 'success'"
            :stroke-width="8"
            :show-text="false"
          />
          <el-alert
            v-if="leverageSummary.level === 'danger'"
            type="error"
            effect="dark"
            show-icon
            :closable="false"
            class="okx-leverage-alert"
            :title="`高杠杆预警：当前总名义仓位已达账户权益的 ${leverageSummary.ratio.toFixed(2)} 倍，超出 ${leverageSummary.limit} 倍风控红线！请立即减仓降杠杆，切勿继续加仓。`"
          />
          <el-alert
            v-else-if="leverageSummary.level === 'warn'"
            type="warning"
            show-icon
            :closable="false"
            class="okx-leverage-alert"
            :title="`接近 3× 红线：当前总有效杠杆 ${leverageSummary.ratio.toFixed(2)}×（剩余可加名义空间约 ${formatAmount(Math.max(0, leverageSummary.equity * leverageSummary.limit - leverageSummary.totalNotional))} USDT），请谨慎控制仓位。`"
          />
        </div>

        <p
          v-if="!positions.length"
          class="okx-live-empty"
        >
          当前 OKX 暂无合约/杠杆持仓。开仓后点「刷新持仓」即可一键补录，平仓将每 10 分钟自动同步。
        </p>

        <div
          v-else
          class="okx-pos-grid"
        >
          <article
            v-for="pos in positions"
            :key="pos.posId"
            class="okx-pos-card"
            :class="{ 'okx-pos-card--unlogged': !pos.matchedDecisionId }"
          >
            <div class="okx-pos-top">
              <div class="okx-pos-identity">
                <strong class="okx-pos-symbol">{{ pos.symbol }}</strong>
                <el-tag
                  :type="pos.direction === '做多' ? 'success' : 'danger'"
                  size="small"
                  effect="light"
                >
                  {{ pos.direction }}
                </el-tag>
                <el-tag
                  v-if="pos.lever"
                  type="info"
                  size="small"
                  effect="plain"
                >
                  {{ pos.lever }}×
                </el-tag>
                <span class="okx-pos-mode">{{ pos.mgnMode === 'isolated' ? '逐仓' : '全仓' }}</span>
              </div>
              <el-tag
                :type="pos.matchedDecisionId ? 'success' : 'warning'"
                size="small"
                effect="light"
                round
              >
                {{ pos.matchedDecisionId ? '已记入决策' : '未记入决策' }}
              </el-tag>
            </div>

            <div class="okx-pos-metrics">
              <div class="okx-metric">
                <span>开仓均价</span>
                <strong>{{ formatPrice(pos.avgPx) }}</strong>
              </div>
              <div class="okx-metric">
                <span>标记价</span>
                <strong>{{ formatPrice(pos.markPx) }}</strong>
              </div>
              <div class="okx-metric">
                <span>保证金</span>
                <strong>{{ pos.margin != null ? `${formatAmount(pos.margin)} ${pos.ccy}` : '--' }}</strong>
              </div>
              <div class="okx-metric">
                <span>实时浮盈</span>
                <strong :class="pnlClass(pos.upl)">
                  {{ formatSigned(pos.upl) }}
                  <small v-if="pos.uplRatio != null">({{ formatPct(pos.uplRatio) }})</small>
                </strong>
              </div>
              <div class="okx-metric">
                <span>OKX 止损 SL</span>
                <strong :class="{ 'okx-no-sl': pos.slTriggerPx == null }">
                  {{ formatPriceList(pos.slPrices, pos.slTriggerPx) }}
                </strong>
              </div>
              <div class="okx-metric">
                <span>OKX 止盈 TP</span>
                <strong>{{ formatPriceList(pos.tpPrices, pos.tpTriggerPx) }}</strong>
              </div>
            </div>

            <div class="okx-pos-footer">
              <span class="okx-pos-time">
                开仓：{{ pos.cTime ? formatShortTime(pos.cTime) : '--' }}
              </span>
              <el-button
                v-if="!pos.matchedDecisionId"
                type="primary"
                size="small"
                @click="fillDecision(pos)"
              >
                一键填入记录
              </el-button>
              <el-button
                v-else
                type="primary"
                plain
                size="small"
                @click="inspectDecision(pos.matchedDecisionId)"
              >
                查看决策
              </el-button>
            </div>
          </article>
        </div>
      </div>
    </template>

    <div
      v-if="pendingClosures.length"
      class="okx-closures-box"
    >
      <div class="okx-closures-head">
        <div class="okx-live-title">
          <strong>OKX 近期平仓 · 待复盘</strong>
          <el-tag
            type="warning"
            effect="light"
            size="small"
            round
          >
            {{ totalPendingClosures }} 笔待归档
          </el-tag>
        </div>
        <el-button
          v-if="totalPendingClosures > pendingClosures.length"
          link
          type="primary"
          size="small"
          @click="journalNav.setTab('orders-view')"
        >
          查看全部 →
        </el-button>
      </div>
      <div class="okx-closures-list">
        <div
          v-for="item in pendingClosures"
          :key="item.record.id"
          class="okx-closure-row"
        >
          <div class="okx-closure-info">
            <strong>{{ item.symbol }}</strong>
            <el-tag
              :type="item.record.direction === '做多' ? 'success' : 'danger'"
              size="small"
              effect="light"
            >
              {{ item.record.direction }}
            </el-tag>
            <strong
              class="okx-closure-pnl"
              :class="pnlClass(item.pos.net)"
            >
              {{ formatSigned(item.pos.net) }} {{ item.pos.currency }}
            </strong>
            <span class="okx-closure-time">
              <template v-if="item.pos.openedAt">开仓 {{ formatShortTime(item.pos.openedAt) }} · </template>平仓 {{ formatShortTime(item.pos.updated || item.pos.openedAt) }}
            </span>
          </div>
          <div class="okx-closure-action">
            <el-button
              v-if="item.status === 'pending' && item.unarchivedCandidates.length"
              type="primary"
              size="small"
              @click="archiveMatchedClosure(item)"
            >
              去复盘
            </el-button>
            <el-button
              v-else-if="item.status === 'missing'"
              type="warning"
              plain
              size="small"
              @click="backfillMissingClosure(item)"
            >
              补录并归档
            </el-button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed } from 'vue';
import { ElMessage } from 'element-plus';
import { okxLive } from '../composables/okxLive.mjs';
import {
  computeOkxLeverageSummary,
  extractBaseSymbol,
  matchLivePositionsToDecisions,
} from '../composables/okxSync.mjs';
import { auditPositions } from '../composables/positionMatches.mjs';
import { journalNav } from '../composables/journalNavigation';

const RECENT_CLOSURE_WINDOW_MS = 14 * 86400 * 1000;

const props = defineProps({
  audit: { type: Object, required: true },
  portfolio: { type: Object, default: null },
  records: { type: Array, default: () => [] },
});

const liveVisible = computed(() => journalNav.cloudSignedIn && !journalNav.previewDemo && okxLive.ready);

const positions = computed(() =>
  matchLivePositionsToDecisions(okxLive.livePositions, props.audit?.decisions || [], props.audit?.positions || []),
);

const unloggedCount = computed(() => positions.value.filter(p => !p.matchedDecisionId).length);

const leverageSummary = computed(() =>
  computeOkxLeverageSummary(okxLive.livePositions, okxLive.accountEquity, 3),
);

const leverageStatusLabel = computed(() => {
  if (leverageSummary.value.level === 'danger') return '已超 3× 红线！';
  if (leverageSummary.value.level === 'warn') return '接近 3× 上限';
  return '安全（3× 以内）';
});

const allPendingClosures = computed(() => {
  const sourceRecords = props.audit?.positions?.length ? props.audit.positions : props.records;
  if (!Array.isArray(sourceRecords) || !sourceRecords.length) return [];
  const cutoff = Date.now() - RECENT_CLOSURE_WINDOW_MS;
  return auditPositions(sourceRecords, props.audit?.decisions || []).rows
    .map(row => ({
      ...row,
      unarchivedCandidates: (row.candidates || []).filter(t => !t.psychology?.processReview?.archivedAt),
      symbol: extractBaseSymbol(row.record.asset),
    }))
    .filter(row => {
      if (row.status === 'pending') {
        if (!row.unarchivedCandidates.length) return false;
      } else if (row.status !== 'missing') {
        return false;
      }
      const closedAt = Date.parse(row.pos?.updated || row.pos?.openedAt || '');
      return Number.isFinite(closedAt) && closedAt >= cutoff;
    })
    .sort((a, b) => String(b.pos?.updated || b.pos?.openedAt).localeCompare(String(a.pos?.updated || a.pos?.openedAt)));
});

const totalPendingClosures = computed(() => allPendingClosures.value.length);
const pendingClosures = computed(() => allPendingClosures.value.slice(0, 5));

const equityValue = computed(() => {
  const eq = okxLive.accountEquity?.totalEq ?? okxLive.accountEquity?.usdtEq;
  return Number.isFinite(eq) && eq > 0 ? eq : null;
});

const equityText = computed(() =>
  equityValue.value != null ? `${formatAmount(equityValue.value)} USDT` : '',
);

const canSyncEquity = computed(() =>
  equityValue.value != null && typeof props.portfolio?.updateSetting === 'function',
);

function formatAmount(value) {
  if (!Number.isFinite(Number(value))) return '--';
  return Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function formatPrice(value) {
  if (!Number.isFinite(Number(value))) return '--';
  const n = Number(value);
  const digits = n >= 1000 ? 2 : n >= 1 ? 4 : 6;
  return n.toLocaleString('en-US', { maximumFractionDigits: digits });
}

function formatPriceList(prices, primary) {
  const list = Array.isArray(prices) && prices.length ? prices : (primary != null ? [primary] : []);
  if (!list.length) return '暂未挂单';
  return list.map(formatPrice).join(' / ');
}

function formatSigned(value) {
  if (!Number.isFinite(Number(value))) return '--';
  const n = Number(value);
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}`;
}

function formatPct(ratio) {
  if (!Number.isFinite(Number(ratio))) return '';
  const pct = Number(ratio) * 100;
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function pnlClass(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return '';
  return n > 0 ? 'is-gain' : 'is-loss';
}

function formatShortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

function fillDecision(pos) {
  journalNav.prefillEntry(pos.symbol, pos.direction, {
    okxPosId: pos.posId,
    okxOpenedAt: pos.cTime,
    entryPrice: pos.avgPx,
    leverage: pos.lever,
    investment: pos.margin,
    stop: pos.slTriggerPx,
    takeProfit: pos.tpTriggerPx,
    occurred: pos.cTime,
    timing: 'after',
    sourceLabel: 'okx-live',
  });
  ElMessage.success(`已将 OKX ${pos.symbol} ${pos.direction} 持仓与止盈止损自动填入表单`);
}

function inspectDecision(tradeId) {
  journalNav.locateTrade(tradeId, { view: 'history-view' });
}

function archiveMatchedClosure(item) {
  const target = item.unarchivedCandidates?.[0];
  if (!target || typeof props.audit?.archive !== 'function') return;
  props.audit.archive(target, { suggestedPositionId: item.record.id });
}

function backfillMissingClosure(item) {
  if (typeof props.audit?.backfill !== 'function') return;
  props.audit.backfill(item.record);
}

function applyEquityToRisk() {
  if (!canSyncEquity.value) return;
  props.portfolio.updateSetting('equity', String(Number(equityValue.value.toFixed(2))));
  ElMessage.success(`已将 OKX 权益 ${formatAmount(equityValue.value)} USDT 同步到风控设置`);
}

async function handleRefreshLive() {
  try {
    const res = await okxLive.refreshLive();
    if (res) ElMessage.success(`已刷新 OKX 实时持仓（当前 ${res.livePositions?.length || 0} 笔）`);
  } catch (err) {
    ElMessage.error(err?.message || '刷新持仓失败');
  }
}

async function handleSyncAll() {
  try {
    const res = await okxLive.syncNow({ pages: 2 });
    if (!res) return;
    ElMessage.success(
      `同步完成：实时持仓 ${res.livePositions?.length || 0} 笔，新增平仓记录 ${res.added} 条，更新 ${res.updated} 条。`,
    );
  } catch (err) {
    ElMessage.error(err?.message || '同步失败');
  }
}
</script>

<style scoped>
.okx-live-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 14px;
}
.okx-unconfigured-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px dashed var(--el-border-color);
  background: var(--el-fill-color-lighter);
}
.okx-unconfigured-copy {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.okx-configured-box,
.okx-closures-box {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 12px;
  padding: 12px 14px;
  background: var(--el-bg-color);
}
.okx-closures-box {
  border-color: var(--el-color-warning-light-5);
}
.okx-live-head,
.okx-closures-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.okx-live-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 14px;
}
.okx-equity-chip {
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.okx-live-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.okx-sync-time {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-right: 4px;
}
.okx-live-error {
  margin-top: 10px;
}
.okx-leverage-bar {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-lighter);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.okx-leverage-bar--warn {
  border-color: var(--el-color-warning-light-3);
  background: var(--el-color-warning-light-9);
}
.okx-leverage-bar--danger {
  border-color: var(--el-color-danger);
  background: var(--el-color-danger-light-9);
}
.okx-leverage-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  flex-wrap: wrap;
}
.okx-leverage-main {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
}
.okx-leverage-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.okx-leverage-value {
  font-size: 20px;
  line-height: 1.1;
}
.okx-leverage-value.is-safe {
  color: var(--el-color-success);
}
.okx-leverage-value.is-warn {
  color: var(--el-color-warning-dark-2, var(--el-color-warning));
}
.okx-leverage-value.is-danger {
  color: var(--el-color-danger);
}
.okx-leverage-limit {
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
}
.okx-leverage-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
}
.okx-leverage-alert {
  margin-top: 2px;
}
.okx-live-empty {
  margin: 10px 0 2px;
  font-size: 12.5px;
  color: var(--el-text-color-secondary);
}
.okx-pos-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 10px;
  margin-top: 12px;
}
.okx-pos-card {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--el-fill-color-blank);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.okx-pos-card--unlogged {
  border-color: var(--el-color-warning-light-5);
}
.okx-pos-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.okx-pos-identity {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.okx-pos-symbol {
  font-size: 15px;
}
.okx-pos-mode {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.okx-pos-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 10px;
}
.okx-metric {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.okx-metric strong {
  font-size: 13px;
  color: var(--el-text-color-primary);
}
.is-gain {
  color: var(--el-color-success) !important;
}
.is-loss {
  color: var(--el-color-danger) !important;
}
.okx-no-sl {
  color: var(--el-color-warning) !important;
  font-weight: 500;
}
.okx-pos-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid var(--el-border-color-extra-light);
}
.okx-pos-time {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.okx-closures-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
}
.okx-closure-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--el-fill-color-lighter);
}
.okx-closure-info {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 13px;
}
.okx-closure-pnl {
  font-size: 13.5px;
}
.okx-closure-time {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.okx-closure-action {
  display: flex;
  gap: 6px;
}
</style>
