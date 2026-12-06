<template>
  <section aria-label="委托成交盈亏汇总">
    <h2>所选委托与成交的盈亏</h2>
    <p class="privacy">
      按当前筛选汇总。委托按下单日期归属，关联成交随委托显示。未含资金费和浮动盈亏。
    </p>
    <div class="summary">
      <div class="metric">
        <div class="metric-label">
          已实现盈亏（未扣手续费）
        </div>
        <div
          v-for="row in summary.currencies"
          :key="row.currency"
          class="metric-value compact-value"
          :class="tone(row.pnl)"
        >
          {{ amount(row.pnl) }} {{ row.currency }}
        </div>
        <div
          v-if="!summary.currencies.length"
          class="metric-value"
        >
          —
        </div>
        <div class="metric-sub">
          委托 PNL 合计，成交明细不重复计入
        </div>
      </div>
      <div class="metric">
        <div class="metric-label">
          手续费 / 返佣
        </div>
        <div
          v-for="row in summary.currencies"
          :key="row.currency"
          class="metric-value compact-value"
          :class="tone(row.fees)"
        >
          {{ amount(row.fees) }} {{ row.currency }}
        </div>
        <div
          v-if="!summary.currencies.length"
          class="metric-value"
        >
          —
        </div>
        <div class="metric-sub">
          负数为支出，正数为返佣；含未匹配成交手续费
        </div>
      </div>
      <div class="metric">
        <div class="metric-label">
          已知数据扣费后盈亏
        </div>
        <div
          v-for="row in summary.currencies"
          :key="row.currency"
          class="metric-value compact-value"
          :class="tone(row.net)"
        >
          {{ amount(row.net) }} {{ row.currency }}
        </div>
        <div
          v-if="!summary.currencies.length"
          class="metric-value"
        >
          —
        </div>
        <div class="metric-sub">
          已实现盈亏 + 手续费原始值，币种分别计算
        </div>
      </div>
      <div class="metric">
        <div class="metric-label">
          所选委托
        </div>
        <div class="metric-value">
          {{ history.orders.length }}
        </div>
        <div class="metric-sub">
          按委托计数，不代表完整持仓笔数
        </div>
      </div>
    </div>
    <p
      v-if="summary.unmatched || summary.missing"
      class="privacy"
      role="status"
    >
      <template v-if="summary.unmatched">
        {{ summary.unmatched }} 条成交缺少对应委托：已计入手续费，对应盈亏待补。
      </template>
      <template v-if="summary.missing">
        {{ summary.missing }} 项金额或币种缺失。
      </template>
      以上为已知金额汇总。
    </p>
  </section>
</template>
<script>
import { summarizeOrderHistory } from '../composables/orderHistoryAnalysis.mjs';
export default {
  props: { history: { type: Object, required: true } },
  computed: { summary() { return summarizeOrderHistory(this.history); } },
  methods: {
    amount(value) { return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' }); },
    tone(value) { return value > 0 ? 'order-profit' : value < 0 ? 'order-loss' : ''; },
  },
};
</script>
<style scoped>
.order-profit { color: #23764a; }
.order-loss { color: #ba4242; }
</style>
