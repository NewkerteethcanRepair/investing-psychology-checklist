<template>
  <section
    id="psych-view"
    class="view"
  >
    <div class="panel analysis-panel">
      <div class="section-head">
        <div>
          <h2>心理分析</h2>
          <p>查看不同动机、情绪、行为金融标签与规则执行对应的胜率、净盈亏和平均 R。</p>
        </div>
      </div>
      <div class="analysis-filters">
        <TradeDateFilter
          v-model:from="journalDates.from"
          v-model:to="journalDates.to"
          label="交易日期"
        />
        <label>记录时机<select id="analysis-stage">
          <option
            value="all"
            selected
          >全部时机（含补记）</option>
          <option value="before">下单前记录</option>
          <option value="after">下单后补记</option>
          <option value="unknown">时机未记录 / 导入</option>
        </select></label>
        <label>盈亏币种<select id="analysis-currency"><option value="all">全部 · 分币种显示</option></select></label>
        <el-button
          id="analysis-reset"
          native-type="button"
        >
          重置筛选
        </el-button>
      </div>
      <p
        id="analysis-scope"
        class="psych-intro"
        role="status"
      />
      <div
        id="analysis-metrics"
        class="analysis-metrics"
      />

      <div class="analysis-heading">
        <h3>按心理维度比较</h3>
        <label class="field"><select
          id="analysis-dimension"
          aria-label="分析维度"
        >
          <option value="basis">主要动机 / 旧版自检</option>
          <option value="motives">全部动机（多选）</option>
          <option value="emotion">情绪 / 旧版自检（多选）</option>
          <option value="biases">行为金融标签（多选）</option>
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
        主要动机每笔只计一次。多选和组合允许同一笔出现在多个分组，各行盈亏和占比不能相加。顶部合计始终按交易去重。平均 R 只统计有初始止损预算的记录。
      </p>
      <div
        id="analysis-table"
        class="table-scroll"
      />

      <h3 class="analysis-heading">
        行为金融标签统计
      </h3>
      <p
        id="bias-scope"
        class="psych-intro"
      />
      <div
        id="bias-table"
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

      <details class="quick-detail">
        <summary>开仓前自检与实际执行</summary>
        <div
          id="decision-process-summary"
          class="table-scroll"
        />
      </details>

      <div
        id="legacy-opportunity-section"
        hidden
      >
        <h3 class="analysis-heading">
          旧版固定规则模拟对照（A / C）
        </h3>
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
          A 是旧版按事前方法补算的模拟结果，C 是实际决定；仅在存在旧版固定规则记录时展示。
        </p>
      </div>

      <div class="notice">
        统计按开仓时的心理状态与复盘标签分组，使用复盘填写的实际净盈亏（USD）。加减仓和止盈止损调整不单独计数。默认统计全部时机，可按需切到「下单前记录」。仅“已结束且已填写盈亏”的交易参与结果分析，0 计为持平；未执行计划和已取消记录不计入样本。这里显示的是相关性，小样本、仓位和行情差异都会影响结果。
      </div>
    </div>
  </section>
</template>

<script setup>
import TradeDateFilter from './TradeDateFilter.vue';
import { journalDates } from '../composables/journalDates';
</script>
