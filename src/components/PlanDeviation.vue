<template>
  <section
    v-if="stats.rows.length || stats.missing"
    class="deviation"
  >
    <h3>计划执行偏差 · 已归档</h3>
    <div class="analysis-metrics">
      <div
        v-for="(value,title) in metrics"
        :key="title"
        class="metric"
      >
        <div class="metric-label">
          {{ title }}
        </div>
        <div class="metric-value compact-value">
          {{ value }}
        </div>
      </div>
    </div>
    <p class="privacy">
      <strong v-if="stats.widened && stats.losses">放宽过止损的交易中，已知超亏合计 {{ stats.widerExcess.toFixed(2) }} USD。 </strong>
      超亏只累加亏损超过 SL 预算的部分。盈利缺口只统计盈利未达 TP 的差额，不能视为可赚到的收益。放宽止损仅按调整记录中多单下移、空单上移的数字价格识别。金额按 USD / USDT 等值，包含补录。缺金额或对应目标 {{ stats.missing }} 笔。
    </p>
    <details v-if="stats.rows.length">
      <summary>按执行原因查看 · {{ stats.rows.length }} 笔有实际盈亏</summary>
      <div class="table-scroll">
        <table class="analysis-table">
          <thead><tr><th>复盘时的执行判断</th><th>笔数</th><th>净盈亏</th><th>超亏笔数</th><th>超亏金额</th></tr></thead>
          <tbody>
            <tr
              v-for="g in stats.groups"
              :key="g.key"
            >
              <td>{{ label(g.key) }}</td><td>{{ g.count }}</td><td>{{ g.net.toFixed(2) }}</td><td>{{ g.losses ? g.over : '—' }}</td><td>{{ g.losses ? g.excess.toFixed(2) : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <el-select
        v-model="mode"
        aria-label="筛选偏差明细"
      >
        <el-option
          v-for="(name,key) in filters"
          :key="key"
          :label="name"
          :value="key"
        />
      </el-select>
      <div class="table-scroll">
        <table class="analysis-table">
          <thead><tr><th>决策日期 / 标的</th><th>执行情况</th><th>对照金额</th><th>净盈亏</th><th>偏差</th></tr></thead>
          <tbody>
            <tr
              v-for="row in visible"
              :key="row.trade.id"
            >
              <td>
                <el-button
                  link
                  type="primary"
                  @click="locate(row.trade)"
                >
                  {{ row.trade.date }} · {{ row.trade.asset }} {{ row.trade.direction }}
                </el-button>
              </td>
              <td>{{ label(row.key) }}{{ row.wider ? ' · 放宽过止损' : '' }}</td>
              <td>{{ target(row) }}</td><td>{{ row.actual.toFixed(2) }}</td>
              <td :class="{negative:row.gap>0}">
                {{ difference(row) }}
              </td>
            </tr>
          </tbody>
        </table>
        <p
          v-if="!visible.length"
          class="privacy"
        >
          该条件下暂无记录。
        </p>
      </div>
      <el-pagination
        v-if="rows.length>8"
        v-model:current-page="page"
        layout="prev, pager, next"
        :total="rows.length"
        :page-size="8"
      />
      <p class="privacy">
        点击标的查看原复盘。对照金额沿用对账中的初始 SL / TP，优先使用更正后的 SL。缺失时采用同方向的初次预期。超亏也可能来自加仓、费用或滑点，不能单凭差额判定违规。
      </p>
    </details>
  </section>
</template>
<script setup>
import {computed,ref,watch} from 'vue';
import {journalDates} from '../composables/journalDates';
import {executionChoices} from '../composables/journalDrafts.mjs';
import {outcomes} from '../composables/decisionFields.mjs';
import {planDeviation} from '../composables/planDeviation.mjs';
const props = defineProps({audit:{type:Object,required:true}});
const stats = computed(()=>planDeviation(props.audit.decisions.filter(t=>
  (!journalDates.from || t.date>=journalDates.from) && (!journalDates.to || t.date<=journalDates.to))));
const metrics = computed(()=>{
  const s=stats.value;
  return {
    '累计超亏': s.losses ? s.excess.toFixed(2) : '—',
    '超亏 / 可比亏损单': s.losses ? s.over+' / '+s.losses : '—',
    '盈利未达目标的合计差额': s.wins ? s.shortfall.toFixed(2) : '—',
    '放宽过止损的交易':s.widened+' 笔',
  };
});
const label = key => executionChoices[key]?.[0] || outcomes[key] || '未分类';
const mode=ref('all'), page=ref(1);
const filters={all:'全部明细',loss:'亏损超预算',win:'盈利未达目标',wider:'放宽过止损',deviated:'自评执行有偏离'};
const rows=computed(()=>stats.value.rows.filter(r=>{
  if(mode.value==='all') return true;
  if(mode.value==='deviated') return r.trade.psychology.processReview.outcome==='deviated';
  if(mode.value==='wider') return r.wider;
  return r.comparison.kind===mode.value && r.gap>0;
}));
watch(rows,()=>{page.value=1;});
const visible=computed(()=>rows.value.slice((page.value-1)*8,page.value*8));
function target({comparison:c}) {
  return c.target ? (c.fromExpectation?'初次预期 ':c.kind==='loss'?'SL ':'TP ')+c.target.toFixed(2) : '—';
}
function difference({comparison:c,gap}) {
  if(gap==null) return c.kind==='flat'?'持平':'缺对照金额';
  if(!gap) return '符合金额';
  return (c.kind==='loss'?(gap>0?'超亏 ':'少亏 '):(gap>0?'未达 ':'超出 '))+Math.abs(gap).toFixed(2);
}
function locate(t) {
  const detail=document.querySelector('#review-reconciliation [data-id="'+CSS.escape(t.id)+'"] .archive-entry');
  if(detail) {detail.open=true;detail.scrollIntoView({block:'start'});}
}
</script>
<style scoped>
.deviation {margin:16px 0;padding:14px;border:1px solid #dce5e3;border-radius:14px}
.deviation summary {cursor:pointer;font-weight:600}
.deviation .el-select {width:min(100%,220px);margin:14px 0 4px}
.deviation .el-pagination {overflow:auto}
</style>
