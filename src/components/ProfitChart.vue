<template>
  <section
    class="panel profit-chart"
    aria-label="OKX 净盈亏趋势"
  >
    <div class="chart-top">
      <strong>净盈亏走势</strong>
      <el-select
        v-if="currencies.length > 1"
        v-model="selected"
        aria-label="结算币种"
        style="width: 108px"
      >
        <el-option
          v-for="code in currencies"
          :key="code"
          :value="code"
        />
      </el-select>
      <el-radio-group
        v-model="mode"
        size="small"
        aria-label="盈亏口径"
      >
        <el-radio-button value="total">
          累计净利润
        </el-radio-button>
        <el-radio-button value="pnl">
          单笔净盈亏
        </el-radio-button>
      </el-radio-group>
    </div>
    <template v-if="points.length">
      <div
        class="chart-readout"
        aria-live="polite"
      >
        <strong :class="active[mode] < 0 ? 'negative' : 'positive'">{{ money(active[mode]) }} {{ currency }}</strong>
        <span>{{ fullDate(active.time) }} · {{ active.asset }} · 第 {{ index + 1 }} / {{ points.length }} 笔</span>
        <span>{{ mode === 'total' ? '单笔' : '累计' }} {{ money(mode === 'total' ? active.pnl : active.total) }}</span>
      </div>
      <div
        ref="plot"
        class="profit-plot"
        tabindex="0"
        role="slider"
        aria-label="按时间查看净盈亏，左右键切换交易"
        :aria-valuemin="1"
        :aria-valuemax="points.length"
        :aria-valuenow="index + 1"
        :aria-valuetext="fullDate(active.time) + ' ' + money(active[mode]) + ' ' + currency"
        @keydown.left.prevent="cursor = Math.max(0,index - 1)"
        @keydown.right.prevent="cursor = Math.min(points.length - 1,index + 1)"
        @pointerdown="inspect"
        @pointermove="inspect"
        @pointerleave="leave"
      >
        <svg
          :viewBox="'0 0 ' + width + ' 230'"
          width="100%"
          height="230"
          aria-hidden="true"
        >
          <g
            v-for="tick in chart.ticks"
            :key="tick"
          >
            <line
              :x1="left"
              :x2="width - 12"
              :y1="chart.y(tick)"
              :y2="chart.y(tick)"
              stroke="var(--line)"
            />
            <text
              :x="left - 8"
              :y="chart.y(tick) + 4"
              text-anchor="end"
            >{{ compact(tick) }}</text>
          </g>
          <line
            :x1="left"
            :x2="width - 12"
            :y1="chart.y(0)"
            :y2="chart.y(0)"
            stroke="#899a94"
            stroke-dasharray="4 4"
          />
          <polyline
            :points="chart.path"
            fill="none"
            stroke="var(--green)"
            stroke-width="2.4"
            stroke-linejoin="round"
          />
          <line
            :x1="chart.x(active.time)"
            :x2="chart.x(active.time)"
            y1="10"
            y2="192"
            stroke="#98b6ab"
            stroke-dasharray="3 3"
          />
          <circle
            :cx="chart.x(active.time)"
            :cy="chart.y(active[mode])"
            r="5"
            stroke="white"
            stroke-width="2"
            :fill="active[mode] < 0 ? 'var(--red)' : 'var(--green)'"
          />
          <text
            v-for="label in chart.dates"
            :key="label.time"
            :x="chart.x(label.time)"
            y="217"
            :text-anchor="label.anchor"
          >{{ label.text }}</text>
        </svg>
      </div>
      <small>{{ timeLabel }} · {{ mode === 'total' ? '从筛选范围内首笔开始累计' : '每笔完整交易的净盈亏' }} · 滑动或按左右键查看</small>
    </template>
    <p
      v-else
      class="privacy"
    >
      当前筛选下没有可绘图的已平仓净盈亏记录。
    </p>
  </section>
</template>

<script setup>
import {computed, ref, watch} from 'vue';

import {profitSeries} from '../composables/profitSeries.mjs';

const props = defineProps({records: {type: Array, required: true}});
const groups = computed(() => profitSeries(props.records));
const currencies = computed(() => [...groups.value.keys()].sort());
const selected = ref('');
const currency = computed(() => groups.value.has(selected.value) ? selected.value : currencies.value[0]);
watch(currency, code => { selected.value = code; }, {immediate:true});
const points = computed(() => groups.value.get(currency.value) || []);
const mode = ref('total');
const cursor = ref(null);
watch(points, () => { cursor.value = null; }, {flush:'sync'});
const index = computed(() => cursor.value ?? points.value.length - 1);
const active = computed(() => points.value[index.value]);
const timeLabel = computed(() => props.records[0]?.psychology?.orderExecution ? '最后委托时间（未含资金费）' : '平仓时间');
const money = value => value.toLocaleString('zh-CN',{maximumFractionDigits:8, signDisplay:'exceptZero'});
const compact = value => value.toLocaleString('zh-CN',{notation:'compact',maximumSignificantDigits:4});
const fullDate = time => new Date(time).toLocaleString('zh-CN',{hour12:false});
const plot = ref(null);
const width = ref(640);
const left = 75;
watch(plot, (element, _, cleanup) => {
  if (!element) return;
  const observer = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width > 0) width.value = Math.round(entry.contentRect.width);
  });
  observer.observe(element);
  cleanup(() => observer.disconnect());
});
const chart = computed(() => {
  const rows = points.value;
  const start = rows[0].time;
  const span = rows[rows.length - 1].time - start;
  let lo = 0, hi = 0;
  for (const row of rows) {
    lo = Math.min(lo, row[mode.value]);
    hi = Math.max(hi, row[mode.value]);
  }
  if (hi === lo) { hi = 1; lo = -1; }
  const x = time => left + (span ? (time - start) / span : 0.5) * (width.value - left - 12);
  const y = value => 192 - (value - lo) / (hi - lo) * 178;
  const ticks = Array.from({length:5}, (_,i) => lo + (hi - lo) * i / 4);
  const count = span ? Math.max(2, Math.floor((width.value - left) / 110)) : 1;
  const dates = Array.from({length:count}, (_,i) => {
    const time = start + span * i / Math.max(1,count - 1);
    const date = new Date(time);
    const text = span < 86400000 ? date.toTimeString().slice(0,8) : date.toLocaleDateString('zh-CN');
    return {time, text, anchor: count === 1 ? 'middle' : i === 0 ? 'start' : i === count - 1 ? 'end' : 'middle'};
  });
  return {x, y, ticks, dates, path:rows.map(row => x(row.time) + ',' + y(row[mode.value])).join(' ')};
});
function inspect(event) {
  const px = event.clientX - plot.value.getBoundingClientRect().left;
  let best = 0;
  let distance = Infinity;
  for (const [i,row] of points.value.entries()) {
    const delta = Math.abs(chart.value.x(row.time) - px);
    if (delta <= distance) { best = i; distance = delta; }
  }
  cursor.value = best;
}
function leave(event) {
  if (event.pointerType === 'mouse') cursor.value = null;
}
</script>

<style scoped>
.profit-chart { margin: 14px 0; padding: 16px; min-width: 0; }
.chart-top,.chart-readout { display:flex; align-items:center; flex-wrap:wrap; gap:8px 14px; }
.chart-top strong { margin-right:auto; font-size:16px; }
.chart-readout { margin:12px 0 6px; font-size:12px; color:var(--muted); font-variant-numeric:tabular-nums; }
.chart-readout strong { font-size:20px; }
.profit-plot { cursor:crosshair; touch-action:pan-y; }
.profit-plot text { font-size:11px; fill:var(--muted); }
.profit-chart small { color:var(--muted); }
</style>
