<template>
  <section
    v-if="report.rows.length"
    class="audit"
  >
    <h3>漏记交易检测 · {{ report.rows.length }} 笔已平仓</h3>
    <div class="choices">
      <el-button
        v-for="(label,key) in labels"
        :key="key"
        :type="active === key ? 'primary' : 'default'"
        @click="selected=key"
      >
        {{ label }} {{ report.counts[key] }}
      </el-button>
    </div>
    <p class="privacy">
      {{ messages[active] }} 仅检查当前筛选内已平仓的仓位 CSV，与全部手记核对。候选按同标的、同方向、开仓相差 24 小时内查找；缺方向时保留待核对，仅有日期时按同日查找。
    </p>
    <div class="table-scroll">
      <table class="analysis-table">
        <thead><tr><th>开仓时间</th><th>标的 / 方向</th><th>实际净盈亏</th><th>处理</th></tr></thead>
        <tbody>
          <tr
            v-for="{record,pos,candidates,status} in pageRows"
            :key="record.id"
          >
            <td>{{ time(pos.openedAt) }}</td>
            <td>{{ record.asset }} · {{ record.direction }}</td>
            <td>{{ pos.net?.toFixed(2) ?? '—' }} {{ pos.currency }}</td>
            <td>
              <el-button
                v-if="status==='missing'"
                type="primary"
                plain
                size="small"
                @click="audit.backfill(record)"
              >
                补录并关联
              </el-button>
              <span v-else-if="status==='unsupported'">检查原始 CSV</span>
              <template v-else>
                <el-button
                  v-for="t in candidates"
                  :key="t.id"
                  link
                  type="primary"
                  @click="audit.inspect(t)"
                >
                  {{ t.psychology.processReview?.archivedAt ? '核对盈亏' : '查看手记' }} · {{ stamp(t) }} {{ t.direction || '未填方向' }}
                </el-button>
                <el-button
                  v-if="status==='pending'"
                  link
                  @click="audit.backfill(record)"
                >
                  均不匹配，另补一笔
                </el-button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <el-pagination
      v-if="filtered.length>6"
      v-model:current-page="page"
      layout="prev, pager, next"
      :page-size="6"
      :total="filtered.length"
    />
  </section>
  <p
    v-else
    class="privacy"
  >
    漏记检测需要已平仓的 OKX 仓位 CSV，当前筛选内暂无可检查记录。
  </p>
</template>
<script setup>
import {computed,ref,watch} from 'vue';
import {auditPositions} from '../composables/positionMatches.mjs';
const props = defineProps({records:{type:Array,required:true},audit:{type:Object,required:true}});
const labels = {missing:'疑似漏记',pending:'有候选未关联',conflict:'关联异常',linked:'已关联',unsupported:'信息不足'};
const messages = {
  missing:'未找到相符手记，补录前请核对别名和时间。',
  pending:'候选可能对应多笔仓位。请核对后在归档复盘或更正盈亏中选择仓位。',
  linked:'已有关联且金额相符。未归档的手记仍需归档。',
  conflict:'关联重复或金额、时间、标的等不一致，请核对原记录。',
  unsupported:'缺少净盈亏、时间或方向，或不是 USD / USDT 结算。'
};
const selected = ref('');
const page = ref(1);
const report = computed(() => auditPositions(props.records,props.audit.decisions));
const active = computed(() => report.value.counts[selected.value] ? selected.value : Object.keys(labels).find(k=>report.value.counts[k]));
const filtered = computed(() => report.value.rows.filter(r => r.status === active.value));
watch(filtered,()=>{page.value=1;});
const pageRows = computed(() => filtered.value.slice((page.value-1)*6,page.value*6));
const time = value => new Date(value).toLocaleString('zh-CN',{hour12:false});
function stamp(t) {
  const p=t.psychology;
  const value = p.decisionCheck.executedAt || (p.stage !== 'after' && (p.recordedAt || t.createdAt));
  return value ? time(value) : t.date;
}
</script>
<style scoped>
.audit {margin:16px 0;padding:16px;border:1px solid #dce5e3;border-radius:14px}
.choices {display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
.audit .el-button {margin:0 6px 2px 0}
.audit td:last-child {white-space:normal;min-width:175px}
.audit .el-pagination {margin-top:10px;overflow:auto}
</style>
