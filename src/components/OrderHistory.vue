<template>
  <section
    id="orders-view"
    class="view"
  >
    <h2>OKX 委托与成交</h2>
    <p class="privacy">
      委托和成交显示在本页。整笔仓位和净盈亏可以在「决策复盘」查看。
    </p>
    <label class="secondary position-import">导入 OKX 明细 <input
      id="order-import-file"
      type="file"
      accept=".csv,text/csv,.json,application/json"
    ></label>
    <el-button
      id="view-position-history"
      :data-from="from || ''"
      :data-to="to || ''"
    >
      查看同日期的 OKX 执行记录
    </el-button>
    <p
      v-if="message"
      role="alert"
    >
      {{ message }}
    </p>
    <p
      id="order-import-status"
      role="status"
    />
    <p
      v-if="orderCoverage"
      class="privacy"
    >
      已导入委托 {{ orderCoverage.first }} 至 {{ orderCoverage.last }}
    </p>
    <div class="analysis-filters">
      <TradeDateFilter
        v-model:from="from"
        v-model:to="to"
        label="委托日期"
      />
    </div>
    <div class="filters">
      <input
        v-model="query"
        placeholder="搜索品种、订单号或方向"
        aria-label="搜索委托"
      >
      <select
        v-model="status"
        aria-label="委托状态"
      >
        <option value="">
          全部状态
        </option><option
          v-for="s in statuses"
          :key="s"
          :value="s"
        >
          {{ statusName(s) }}
        </option>
      </select>
    </div>
    <p
      v-if="from && to && from > to"
      role="alert"
    >
      开始日期晚于结束日期，请调整日期范围。
    </p>
    <p role="status">
      当前显示 {{ filtered.orders.length }} / {{ history.orders.length }} 条委托，{{ fillCount }} 条成交
    </p>
    <p
      v-if="filtered.unmatchedFills.length"
      class="privacy"
    >
      有 {{ filtered.unmatchedFills.length }} 条成交缺少对应委托，按成交日期筛选，可在下方展开。
    </p>
    <p v-if="!history.orders.length">
      尚无委托记录。可选择 OKX 委托历史 CSV 或整理后的委托成交 JSON。
    </p>
    <p v-else-if="outsideOrderCoverage">
      所选日期超出已导入的委托范围。可点上方查看同期的 OKX 执行记录。
    </p>
    <p v-else-if="!filtered.orders.length && !(from && to && from > to)">
      当前筛选条件下没有委托。
    </p>
    <OrderSummary :history="filtered" />
    <div
      v-for="o in filtered.orders"
      :key="o['Order ID']"
      class="order-item"
    >
      <details>
        <summary>{{ o['Order Time'] }} · {{ o.Symbol }} · {{ sideName(o.Side) }} · {{ statusName(o.Status) }} · 成交 {{ o['Filled Amount'] }} {{ o['Amount Unit'] }}</summary>
        <p>订单号 {{ o['Order ID'] }} · {{ o['Order Type'] }} · 杠杆 {{ o.Lvg }} · 委托数量 {{ o['Order Amount'] }} · 委托价 {{ amount(o['Order Price']) }} · 成交均价 {{ amount(o['Avg. Filled Price']) }} {{ o['Price Unit'] }}</p>
        <p>订单已实现盈亏 {{ amount(o.PNL) }} {{ o['Price Unit'] }} · 手续费 {{ amount(o.Fee) }} {{ o['Fee Unit'] }}（原始值；不代表整笔持仓净收益，未含资金费）</p>
        <div class="order-table">
          <table>
            <thead><tr><th>成交时间</th><th>成交编号</th><th>数量</th><th>价格</th><th>成交额</th><th>手续费</th><th>流动性</th></tr></thead><tbody>
              <tr
                v-for="f in o.fills"
                :key="f['Trade ID']"
              >
                <td>{{ f['Trade Time'] }}</td><td>{{ f['Trade ID'] }}</td><td>{{ f['Filled Amount'] }} {{ f['Filled Amount Unit'] }}</td><td>{{ amount(f['Filled Price']) }} {{ f['Fill Price Unit'] }}</td><td>{{ amount(f['Trading Volume']) }} {{ f['Trading Volume Unit'] }}</td><td>{{ amount(f.Fee) }} {{ f['Fee Unit'] }}</td><td>{{ f['taker/maker'] }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!o.fills.length">
          成交明细文件中没有对应记录。
        </p>
      </details>
    </div>
    <details v-if="filtered.unmatchedFills.length">
      <summary>未匹配的成交明细（{{ filtered.unmatchedFills.length }}）</summary><pre class="order-raw">{{ JSON.stringify(filtered.unmatchedFills, null, 2) }}</pre>
    </details>
  </section>
</template>
<script>
import { ORDER_HISTORY_KEY as KEY, ORDER_HISTORY_EVENT, validateOrderHistory as validate } from '../composables/orderHistory.mjs';
import { filterOrderHistory, sideName } from '../composables/orderHistoryAnalysis.mjs';
import OrderSummary from './OrderSummary.vue';
import TradeDateFilter from './TradeDateFilter.vue';
const JOURNAL_KEY = 'investing-psychology-journal-v2';
const emptyHistory = () => ({ orders: [], unmatchedFills: [], period: '' });
export default {
  components: { OrderSummary, TradeDateFilter },
  data() {
    return { history: emptyHistory(), message: '', query: '', status: '', from: '', to: '' };
  },
  computed: {
    statuses() { return [...new Set(this.history.orders.map(o => o.Status).filter(Boolean))]; },
    fillCount() { return this.filtered.orders.reduce((sum, o) => sum + o.fills.length, this.filtered.unmatchedFills.length); },
    filtered() { return filterOrderHistory(this.history, this.from, this.to, this.query, this.status); },
    orderCoverage() {
      const dates = this.history.orders.map(order => order['Order Time'].slice(0, 10)).filter(Boolean).sort();
      return dates.length ? { first: dates[0], last: dates.at(-1) } : null;
    },
    outsideOrderCoverage() {
      const coverage = this.orderCoverage;
      return coverage && ((this.from && this.from > coverage.last) || (this.to && this.to < coverage.first));
    },
  },
  mounted() {
    this.load();
    window.addEventListener(ORDER_HISTORY_EVENT, this.receiveImport);
    window.addEventListener('storage', this.storageChanged);
    window.addEventListener('journal-updated', this.load);
  },
  beforeUnmount() {
    window.removeEventListener(ORDER_HISTORY_EVENT, this.receiveImport);
    window.removeEventListener('storage', this.storageChanged);
    window.removeEventListener('journal-updated', this.load);
  },
  methods: {
    sideName,
    load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) this.history = validate(JSON.parse(raw));
        else {
          const trades = JSON.parse(localStorage.getItem(JOURNAL_KEY) || '[]');
          const groups = trades.map(t => t.psychology?.orderExecution).filter(Boolean);
          const orders = new Map(groups.flatMap(g => g.orders || []).map(o => [o['Order ID'], o]));
          const fills = new Map(groups.flatMap(g => g.unmatchedFills || []).map(f => [[f.Symbol, f['Order ID'], f['Trade ID']].join(':'), f]));
          this.history = { orders: [...orders.values()], unmatchedFills: [...fills.values()], period: groups[0]?.period || '' };
        }
        this.message = '';
      } catch {
        this.history = emptyHistory();
        this.message = '本机数据读取失败，请重新导入文件。';
      }
    },
    storageChanged(event) {
      if (!event.key || event.key === KEY || event.key === JOURNAL_KEY) this.load();
    },
    amount(value) {
      if (value == null || String(value).trim() === '' || !Number.isFinite(Number(value))) return '—';
      return Number(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    },
    receiveImport(event) {
      this.history = event.detail;
      this.query = ''; this.status = '';
      this.message = '';
    },
    statusName(s) { return ({ COMPLETE: '已完全成交', CANCELED: '已撤销', CANCELLED: '已撤销', PARTIALLY_FILLED: '部分成交' })[s] || s; },
  },
};
</script>
<style scoped>
.order-item { padding: 16px 0; border-bottom: 1px solid #ddd; }
summary { cursor: pointer; line-height: 1.8; }
.order-table { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; white-space: nowrap; font-size: 13px; }
th, td { padding: 10px; text-align: left; border-bottom: 1px solid #ddd; }
.order-raw { overflow-x: auto; }
</style>
