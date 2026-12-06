<template>
  <div
    class="trade-date-filter"
    role="group"
    :aria-label="label"
  >
    <label>
      {{ label }}从
      <el-date-picker
        v-model="from"
        type="date"
        class="journal-date-picker"
        value-format="YYYY-MM-DD"
        placeholder="开始日期"
        :editable="false"
        :disabled-date="date => !!to && localDay(date) > to"
      />
    </label>
    <label>
      到
      <el-date-picker
        v-model="to"
        type="date"
        class="journal-date-picker"
        value-format="YYYY-MM-DD"
        placeholder="结束日期"
        :editable="false"
        :disabled-date="date => !!from && localDay(date) < from"
      />
    </label>
    <el-button-group aria-label="快捷日期范围">
      <el-button
        v-for="preset in presets"
        :key="preset.label"
        @click="applyPreset(preset)"
      >
        {{ preset.label }}
      </el-button>
      <el-button @click="from = ''; to = ''">
        全部日期
      </el-button>
    </el-button-group>
  </div>
</template>

<script setup>
defineProps({ label: { type: String, required: true } });
const from = defineModel('from', { type: String });
const to = defineModel('to', { type: String });
const presets = [{ label: '近 7 天', days: 7 }, { label: '近 1 个月', months: 1 }, { label: '近 3 个月', months: 3 }];
function localDay(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
function applyPreset(preset) {
  const end = new Date();
  const start = new Date(end);
  if (preset.days) start.setDate(end.getDate() - preset.days + 1);
  else {
    start.setMonth(end.getMonth() - preset.months, 1);
    const lastDay = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    start.setDate(Math.min(end.getDate(), lastDay));
  }
  from.value = localDay(start);
  to.value = localDay(end);
}
</script>

<style scoped>
.trade-date-filter { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; max-width: 100%; }
.trade-date-filter label { width: 145px; max-width: 100%; }
.trade-date-filter .el-button-group { display: flex; flex-wrap: wrap; }
.trade-date-filter .el-button { padding-inline: 10px; }
</style>
