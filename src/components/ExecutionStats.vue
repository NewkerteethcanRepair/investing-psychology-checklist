<template>
  <section
    class="performance"
    aria-label="已平仓交易分析"
  >
    <div class="title-row">
      <strong>交易表现 · {{ currency }}</strong>
      <small>当前筛选共 {{ stats.count }} 笔，图表缩放不改变统计</small>
    </div>
    <div class="stats-grid">
      <div
        v-for="card in cards"
        :key="card.label"
        class="stat"
      >
        <span>{{ card.label }}</span>
        <b :class="card.tone">{{ card.value }}</b>
        <small>{{ card.detail }}</small>
      </div>
    </div>
    <div class="title-row">
      <strong>分组表现</strong>
      <el-radio-group
        v-model="group"
        size="small"
        aria-label="统计分组"
      >
        <el-radio-button value="direction">
          多空
        </el-radio-button>
        <el-radio-button value="asset">
          品种排名
        </el-radio-button>
        <el-radio-button value="duration">
          持仓时长
        </el-radio-button>
      </el-radio-group>
    </div>
    <div class="table-scroll">
      <table class="analysis-table">
        <thead>
          <tr>
            <th scope="col">
              {{ group === 'duration' && orders ? '委托时间跨度' : '分组' }}
            </th>
            <th scope="col">
              笔数
            </th><th scope="col">
              盈 / 亏 / 平
            </th><th scope="col">
              胜率
            </th>
            <th scope="col">
              净盈亏
            </th><th scope="col">
              每笔均值
            </th><th scope="col">
              盈利因子
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in stats[group]"
            :key="row.name"
          >
            <th scope="row">
              {{ row.name }}
            </th><td>{{ row.count }}</td>
            <td>{{ row.wins }} / {{ row.losses }} / {{ row.count - row.wins - row.losses }}</td>
            <td>{{ (row.winRate * 100).toFixed(1) }}%</td>
            <td :class="tone(row.net)">
              {{ money(row.net) }}
            </td>
            <td :class="tone(row.expectancy)">
              {{ money(row.expectancy) }}
            </td>
            <td>{{ format(row.factor) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="title-row">
      <strong>盈亏日历</strong>
      <span :class="tone(monthData.net)">{{ money(monthData.net) }} {{ currency }} · {{ monthData.count }} 笔</span>
      <el-select
        v-model="month"
        size="small"
        aria-label="有交易的月份"
        style="width:120px"
      >
        <el-option
          v-for="key in months"
          :key="key"
          :value="key"
        />
      </el-select>
    </div>
    <div class="calendar">
      <small
        v-for="day in '一二三四五六日'"
        :key="day"
      >周{{ day }}</small>
      <div
        v-for="day in days"
        :key="day.number"
        class="day"
        :class="tone(day.net)"
        :style="day.style"
        :title="day.hint"
      >
        <small>{{ day.number }} <span v-if="day.count">{{ day.count }} 笔</span></small>
        <b v-if="day.count">{{ money(day.net) }}</b>
      </div>
    </div>
    <details class="method">
      <summary>统计口径与缺失数据</summary>
      <p>按{{ orders ? '最后委托' : '平仓' }}时间排序，同一时刻按记录编号排列。日历按浏览器本地日期汇总，仅列出有交易的月份。空白代表无交易，0.00 代表当日有交易。持平会中断连盈和连亏。</p>
      <p>回撤从筛选起点的 0 开始，按已实现净盈亏计算，不含浮盈亏与出入金。最长回撤从前高到恢复前高，未恢复算至最后一笔。首笔即亏损时从首笔时间起算。</p>
      <p>每笔期望为样本净盈亏均值，含持平。盈利因子为盈利总额除以亏损总额绝对值，盈亏比为平均盈利除以平均亏损绝对值。样本不足或分母为零显示 —。</p>
      <p>费用保留原正负号，仅统计已提供的金额，不重复扣费。{{ orders ? '委托明细不含资金费，持仓时长按首末委托时间估算。' : '持仓时长按仓位创建到平仓的时间计算。' }}</p>
    </details>
  </section>
</template>

<script setup>
import {computed, ref, watch} from 'vue';
import {executionStats} from '../composables/executionStats.mjs';

const props = defineProps({
  points: {type:Array, required:true},
  currency: {type:String, required:true},
  orders: Boolean,
});
const group = ref('direction');
const stats = computed(() => executionStats(props.points));
const tone = n => n > 0 ? 'positive' : n < 0 ? 'negative' : '';
const decimals = {minimumFractionDigits:2, maximumFractionDigits:2};
const signed = new Intl.NumberFormat('zh-CN',{...decimals, signDisplay:'exceptZero'});
const format = n => n == null ? '—' : n.toFixed(2);
const money = n => n == null ? '—' : signed.format(n);
const duration = ms => {
  if (!ms) return '0 分钟';
  const minutes = Math.ceil(ms / 60000);
  return [Math.floor(minutes/1440)+' 天', Math.floor(minutes%1440/60)+' 小时', minutes%60+' 分钟']
    .filter(part => !part.startsWith('0 ')).join(' ');
};
const cards = computed(() => {
  const s = stats.value;
  const coverage = cost => '有数据 ' + cost.count + ' / ' + s.count + ' 笔';
  return [
    {label:'最大回撤金额',value:money(s.deepest?.drawdown ?? 0),tone:s.deepest ? 'negative' : '',detail:s.deepest ? '谷底 '+new Date(s.deepest.time).toLocaleDateString('zh-CN') : '期间未回撤'},
    {label:'最长回撤时间',value:duration(s.longest),detail:props.points.at(-1).drawdown < 0 ? '截至末笔仍有回撤' : '截至末笔已在高点'},
    {label:'每笔期望',value:money(s.expectancy),tone:tone(s.expectancy),detail:'含 '+(s.count-s.wins-s.losses)+' 笔持平'},
    {label:'盈利因子 PF',value:format(s.factor),detail:s.losses ? '总盈利 ÷ 总亏损绝对值' : '没有亏损样本'},
    {label:'平均盈亏比',value:format(s.payoff),detail:'均盈 '+format(s.avgWin)+' · 均亏 '+format(s.avgLoss)},
    {label:'最长连盈 / 连亏',value:s.maxWins+' / '+s.maxLosses+' 笔',detail:'按交易结束顺序'},
    {label:'手续费净额',value:money(s.fees.total),detail:coverage(s.fees)},
    {label:'资金费净额',value:money(s.funding.total),detail:props.orders ? '委托明细未提供' : coverage(s.funding)},
  ];
});
const months = computed(() => [...stats.value.months.keys()].reverse());
const month = ref('');
watch(months, keys => {
  if (!keys.includes(month.value)) month.value = keys[0];
}, {immediate:true, flush:'sync'});
const monthData = computed(() => stats.value.months.get(month.value));
const days = computed(() => {
  const [year,m] = month.value.split('-').map(Number);
  const first = (new Date(year,m-1,1).getDay()+6)%7+1;
  return Array.from({length:new Date(year,m,0).getDate()}, (_,i) => {
    const number = i+1;
    const row = monthData.value.days.get(number);
    return {number, ...row, style:i ? {} : {gridColumnStart:first},
      hint:row ? number+' 日 · '+row.count+' 笔 · '+money(row.net)+' '+props.currency : '无交易'};
  });
});
</script>

<style scoped>
.performance {container-type:inline-size; font-variant-numeric:tabular-nums; margin-top:16px; border-top:1px solid var(--line)}
.title-row {display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px;margin:20px 0 12px;font-size:14px}
.title-row strong {margin-right:auto;font-size:16px}
.stats-grid {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.stat {display:grid;gap:5px;align-content:start;padding:14px;background:var(--paper,#fafbf9);border:1px solid var(--line);border-radius:10px;overflow-wrap:anywhere}
.stat span,small,.method {font-size:12px;color:var(--muted)}
.stat b {font-size:clamp(16px,2.2cqw,22px)}
.calendar {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px}
.calendar>small {text-align:center}
.day {min-height:64px;border-radius:7px;padding:7px;border:1px solid var(--line);font-size:clamp(11px,1.45cqw,15px);overflow-wrap:anywhere}
.day small {display:flex;justify-content:space-between;gap:4px}
.day b {display:block;margin-top:6px}
.day.positive {background:var(--surface-safe,var(--mint));border-color:transparent}
.day.negative {background:var(--surface-danger,#fff1ef);border-color:transparent}
.method {margin-top:14px;line-height:1.65}
.method summary {cursor:pointer}
@container (max-width:720px) {
  .stats-grid {grid-template-columns:repeat(2,minmax(0,1fr))}
  .stat {padding:10px}
  .calendar {gap:2px}
  .day {padding:3px;min-height:52px}
  .day small span {display:none}
}
</style>
