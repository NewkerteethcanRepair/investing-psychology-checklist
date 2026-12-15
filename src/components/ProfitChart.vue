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
        <el-radio-button value="drawdown">
          回撤金额
        </el-radio-button>
      </el-radio-group>
    </div>
    <template v-if="points.length">
      <div
        class="chart-readout"
        aria-live="polite"
      >
        <strong :class="active[mode] < 0 ? 'negative' : 'positive'">{{ money(active[mode]) }} {{ currency }}</strong>
        <span>{{ fullDate(active.time) }} · {{ active.asset }} · 第 {{ offset + index + 1 }} / {{ series.length }} 笔</span>
        <span>{{ mode === 'total' ? '单笔' : '累计' }} {{ money(mode === 'total' ? active.pnl : active.total) }}</span>
      </div>
      <div
        v-if="series.length > 2"
        class="zoom-controls"
      >
        <button
          type="button"
          class="secondary"
          aria-label="缩小走势"
          :disabled="!zoomed"
          @click="zoom(2)"
        >
          −
        </button>
        <button
          type="button"
          class="secondary"
          aria-label="放大走势"
          :disabled="points.length <= 2"
          @click="zoom(0.5)"
        >
          ＋
        </button>
        <button
          type="button"
          class="secondary"
          :disabled="!zoomed"
          @click="resetZoom"
        >
          重置
        </button>
        <span>第 {{ offset + 1 }}–{{ offset + points.length }} 笔</span>
        <input
          v-if="zoomed"
          v-model.number="offset"
          type="range"
          min="0"
          :max="series.length - points.length"
          aria-label="平移可见交易区间"
        >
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
        @keydown.+.prevent="zoom(0.5)"
        @keydown.-.prevent="zoom(2)"
        @keydown.home.prevent="resetZoom"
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
          <defs>
            <linearGradient
              :id="areaId"
              gradientUnits="userSpaceOnUse"
              x1="0"
              x2="0"
              y1="14"
              y2="192"
            >
              <stop
                offset="0"
                stop-color="var(--green)"
                stop-opacity=".32"
              />
              <stop
                :offset="chart.zero"
                stop-color="var(--green)"
                stop-opacity=".04"
              />
              <stop
                :offset="chart.zero"
                stop-color="var(--red)"
                stop-opacity=".04"
              />
              <stop
                offset="1"
                stop-color="var(--red)"
                stop-opacity=".30"
              />
            </linearGradient>
            <linearGradient
              :id="lineId"
              gradientUnits="userSpaceOnUse"
              x1="0"
              x2="0"
              y1="14"
              y2="192"
            >
              <stop
                :offset="chart.zero"
                stop-color="var(--green)"
              />
              <stop
                :offset="chart.zero"
                stop-color="var(--red)"
              />
            </linearGradient>
          </defs>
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
            >{{ axisMoney(tick) }}</text>
          </g>
          <polygon
            :points="chart.area"
            :fill="'url(#' + areaId + ')'"
          />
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
            :stroke="'url(#' + lineId + ')'"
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
      <small>{{ timeLabel }} · {{ modeHint[mode] }} · 滑动或按左右键查看</small>
      <ExecutionStats
        :points="series"
        :currency="currency"
        :orders="Boolean(records[0]?.psychology?.orderExecution)"
      />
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
import {computed, ref, useId, watch} from 'vue';

import ExecutionStats from './ExecutionStats.vue';
import {profitSeries} from '../composables/profitSeries.mjs';

const props = defineProps({records: {type: Array, required: true}});
const groups = computed(() => profitSeries(props.records));
const currencies = computed(() => [...groups.value.keys()].sort());
const selected = ref('');
const currency = computed(() => groups.value.has(selected.value) ? selected.value : currencies.value[0]);
watch(currency, code => { selected.value = code; }, {immediate:true});
const series = computed(() => groups.value.get(currency.value) || []);
const offset = ref(0);
const size = ref(null);
const zoomed = computed(() => size.value !== null);
// 先计算完整序列再截取可见区间，缩放、平移都不会改变累计金额。
const points = computed(() => zoomed.value
  ? series.value.slice(offset.value, offset.value + size.value)
  : series.value);
function resetZoom() {
  offset.value = 0;
  size.value = null;
}
watch(series, resetZoom, {flush:'sync'});
const mode = ref('total');
const modeHint = {total: '从筛选范围内首笔开始累计', pnl: '每笔完整交易的净盈亏', drawdown: '累计净盈亏减去此前最高值，起点为 0'};
const cursor = ref(null);
watch(points, () => { cursor.value = null; }, {flush:'sync'});
const index = computed(() => cursor.value ?? points.value.length - 1);
const active = computed(() => points.value[index.value]);
function zoom(factor) {
  const count = points.value.length;
  const next = Math.max(2, Math.ceil(count * factor));
  if (next === count || count < 2) return;
  const anchor = offset.value + index.value;
  if (next >= series.value.length) {
    resetZoom();
  } else {
    const start = anchor - Math.round(index.value / (count - 1) * (next - 1));
    offset.value = Math.max(0, Math.min(start, series.value.length - next));
    size.value = next;
  }
  cursor.value = anchor - offset.value;
}
const timeLabel = computed(() => props.records[0]?.psychology?.orderExecution ? '最后委托时间（未含资金费）' : '平仓时间');
const areaId = useId();
const lineId = useId();
const decimals = {minimumFractionDigits: 2, maximumFractionDigits: 2};
const money = new Intl.NumberFormat('zh-CN', {...decimals, signDisplay:'exceptZero'}).format;
const axisFormat = new Intl.NumberFormat('zh-CN', {...decimals, notation:'compact'});
const axisMoney = value => axisFormat.format(Math.abs(value) < 0.005 ? 0 : value);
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
  // 金额很小时仍让相邻刻度至少相差一分，不舍入实际盈亏。
  if (hi - lo < 0.04) {
    lo = Math.floor(lo * 100) / 100;
    hi = lo + 0.04;
  }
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
  const path = rows.map(row => x(row.time) + ',' + y(row[mode.value])).join(' ');
  // 面积沿零轴闭合，正负区间在折线穿过零轴的位置换色。
  const area = `${x(start)},${y(0)} ${path} ${x(start + span)},${y(0)}`;
  return {x, y, ticks, dates, path, area, zero: hi / (hi - lo)};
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
.zoom-controls { display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin:8px 0; font-size:12px; color:var(--muted); }
.zoom-controls button { min-width:32px; padding:4px 9px; min-height:30px; }
.zoom-controls input[type="range"] { flex:1 1 120px; min-width:0; max-width:320px; accent-color:var(--green); padding:0; }
.profit-plot { cursor:crosshair; touch-action:pan-y; }
.profit-plot text { font-size:11px; fill:var(--muted); }
.profit-chart small { color:var(--muted); }
</style>
