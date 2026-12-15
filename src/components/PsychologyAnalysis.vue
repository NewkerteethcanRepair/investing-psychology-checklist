<template>
  <section
    id="analysis-view"
    class="view"
  >
    <div class="panel analysis-panel">
      <div class="section-head">
        <div><h2>决策对账</h2><p>对照计划执行情况与实际净盈亏。</p></div>
        <el-button
          id="open-decision-backfill"
        >
          补录决策
        </el-button>
      </div>
      <div class="analysis-filters">
        <TradeDateFilter
          v-model:from="journalDates.from"
          v-model:to="journalDates.to"
          label="决策日期"
        />
      </div>
      <PlanDeviation :audit="audit" />
      <div id="review-reconciliation" />
      <details class="quick-detail">
        <summary>心理统计与模拟对照</summary>
        <div
          id="decision-process-summary"
          class="table-scroll"
        />
        <div class="analysis-filters">
          <label>记录时机<select id="analysis-stage"><option value="before">下单前记录</option><option value="all">全部时机（含补记）</option><option value="after">下单后补记</option><option value="unknown">时机未记录 / 导入</option></select></label>
          <label>盈亏币种<select id="analysis-currency"><option value="all">全部 · 分币种显示</option></select></label>
          <button
            id="analysis-reset"
            class="secondary"
            type="button"
          >
            重置筛选
          </button>
        </div>
        <p
          id="analysis-scope"
          class="psych-intro"
          role="status"
        />
        <h3>感觉介入以后，比固定规则多了什么？</h3>
        <p
          id="opportunity-scope"
          class="psych-intro"
          role="status"
        />
        <div
          id="opportunity-table"
          class="table-scroll"
        />
        <p class="notice">
          A 是按事前方法补算的模拟结果，C 是实际决定；跳过机会的 C 收益为 0。合计和每机会平均仅使用同一批完整配对样本，未完成的机会不计 0。ΔR = (C − A) ÷ 事前共用参考风险。模拟不等同实盘，也不能直接解释为个人能力或 alpha。请检查样本覆盖和最大单次差异，避免少数交易主导结论。B 因子过滤对照暂不启用，先积累 A / C。
        </p>
        <h3>已执行交易的心理与结果</h3>
        <div
          id="analysis-metrics"
          class="analysis-metrics"
        />
        <div class="analysis-heading">
          <h3>按什么比较？</h3><label class="field"><select
            id="analysis-dimension"
            aria-label="分析维度"
          >
            <option value="basis">主要动机 / 旧版自检</option>
            <option value="motives">全部动机（多选）</option>
            <option value="emotion">情绪 / 旧版自检（多选）</option>
            <option value="intentions">交易意图（多选）</option>
            <option value="pairs">两两标签组合</option>
            <option value="urge-confidence">行动冲动 × 判断信心</option>
            <option value="urge">行动冲动</option>
            <option value="confidence">判断信心</option>
            <option value="worry">亏损担忧</option>
            <option value="fomo">害怕错过</option>
            <option value="discipline">最终规则执行</option>
            <option value="basis-discipline">主要动机 × 规则执行</option>
          </select></label>
        </div>
        <p class="psych-intro">
          主要动机每笔只计一次。多选和组合允许同一笔出现在多个分组，各行盈亏和占比不能相加。顶部合计始终按交易去重。平均 R 只统计有初始止损预算的自检，每笔用实际净盈亏除以初始预算。旧版单选保留原标签，不推断评分。
        </p>
        <div
          id="analysis-table"
          class="table-scroll"
        />
        <h3 class="analysis-heading">
          守规则和盈亏，分开看
        </h3>
        <p class="psych-intro">
          按规则亏损和违规赚钱都如实计入。最终执行情况以结束时的复盘为准。
        </p>
        <div
          id="discipline-table"
          class="table-scroll"
        />
        <div class="notice">
          自检按开仓时选择的心理状态分组，使用复盘填写的实际净盈亏（USD）。加减仓和止盈止损调整不单独计数。默认只看下单前记录，可切换到全部时机。仅“已结束且已填写盈亏”的交易参与结果分析，0 计为持平。未执行计划、已取消记录不计入样本。交易占比的分母为当前筛选内所有已执行交易；亏损占比按每笔最终净亏损的绝对值计算。不同币种分别统计。这里显示的是相关性，不能直接证明心理导致盈亏；小样本、仓位和行情差异都会影响结果。
        </div>
      </details>
    </div>
  </section>
</template>

<script setup>
import PlanDeviation from './PlanDeviation.vue';
defineProps({audit: {type: Object, required: true}});
import TradeDateFilter from "./TradeDateFilter.vue";
import { journalDates } from "../composables/journalDates";
</script>
