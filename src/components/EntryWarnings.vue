<template>
  <section
    v-if="warnings.length"
    class="entry-warnings"
    aria-label="历史亏损预警"
  >
    <el-alert
      v-for="item in warnings"
      :key="item.id"
      :type="item.type"
      :title="item.title"
      :closable="false"
      show-icon
    >
      <ul class="warning-items">
        <li
          v-for="(line, index) in item.items"
          :key="index"
        >
          {{ line }}
        </li>
      </ul>
    </el-alert>
  </section>
</template>

<script setup>
import { ElAlert } from 'element-plus';

defineProps({
  warnings: { type: Array, required: true },
});
</script>

<style scoped>
.entry-warnings {
  display: grid;
  gap: 10px;
  margin: 12px 0;
}
.entry-warnings :deep(.el-alert) {
  border-radius: 10px;
  padding: 12px 14px;
}
.entry-warnings :deep(.el-alert__title) {
  font-size: 14.5px;
  font-weight: 700;
}
.warning-items {
  margin: 6px 0 0;
  padding-left: 18px;
  display: grid;
  gap: 4px;
  font-size: 13.5px;
  line-height: 1.55;
}
</style>
