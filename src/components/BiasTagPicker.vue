<template>
  <details
    class="review-biases"
    :open="isOpen"
    @toggle="onToggle"
  >
    <summary class="bias-summary">
      <span>
        心理行为标签
        <span class="review-bias-badge">{{ badgeText || (autoOpen ? '选填，按客观行为勾选' : '按计划可留空（选填）') }}</span>
      </span>
      <el-button
        link
        type="primary"
        size="small"
        @click.prevent.stop="showGuide = !showGuide"
      >
        {{ showGuide ? '收起解释' : '看不懂？点这里看全部解释' }}
      </el-button>
    </summary>
    <small class="review-bias-hint">
      鼠标移到标签上可看大白话说明（手机可点上方查看全部解释）；按客观执行行为勾选，正常按计划交易可留空。
    </small>

    <div
      class="review-bias-options"
      role="group"
      aria-label="常用标签"
    >
      <el-tooltip
        v-for="key in commonBiasKeys"
        :key="key"
        :content="reviewBiasHints[key]"
        placement="top"
        :show-after="120"
      >
        <button
          type="button"
          class="bias-option"
          :aria-pressed="modelValue.includes(key)"
          @click="toggle(key)"
        >
          {{ reviewBiases[key] }}
        </button>
      </el-tooltip>
    </div>

    <details
      class="review-bias-more"
      :open="extraBiasKeys.some(key => modelValue.includes(key))"
    >
      <summary>补充标签（进阶偏差）</summary>
      <div
        class="review-bias-options"
        role="group"
        aria-label="补充标签"
      >
        <el-tooltip
          v-for="key in extraBiasKeys"
          :key="key"
          :content="reviewBiasHints[key]"
          placement="top"
          :show-after="120"
        >
          <button
            type="button"
            class="bias-option"
            :aria-pressed="modelValue.includes(key)"
            @click="toggle(key)"
          >
            {{ reviewBiases[key] }}
          </button>
        </el-tooltip>
      </div>
    </details>

    <div
      v-if="showGuide"
      class="bias-guide"
    >
      <div class="bias-guide-title">
        常用标签大白话解释
      </div>
      <dl class="bias-guide-list">
        <div
          v-for="key in commonBiasKeys"
          :key="key"
          class="bias-guide-row"
        >
          <dt>{{ reviewBiases[key] }}</dt>
          <dd>{{ reviewBiasHints[key] }}</dd>
        </div>
      </dl>
      <div class="bias-guide-title">
        补充标签大白话解释
      </div>
      <dl class="bias-guide-list">
        <div
          v-for="key in extraBiasKeys"
          :key="key"
          class="bias-guide-row"
        >
          <dt>{{ reviewBiases[key] }}</dt>
          <dd>{{ reviewBiasHints[key] }}</dd>
        </div>
      </dl>
    </div>
  </details>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { ElButton, ElTooltip } from 'element-plus';
import { commonBiasKeys, reviewBiasHints, reviewBiases, supplementalBiasKeys } from '../composables/reviewBiases.mjs';

const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  initialTags: { type: Array, default: () => [] },
  autoOpen: { type: Boolean, default: true },
  badgeText: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue']);
const showGuide = ref(false);
const isOpen = ref(props.autoOpen || props.initialTags.length > 0 || props.modelValue.length > 0);
const extraBiasKeys = computed(() => supplementalBiasKeys(props.initialTags));

watch(
  () => props.autoOpen,
  shouldOpen => {
    if (shouldOpen) isOpen.value = true;
    else if (!props.modelValue.length) isOpen.value = false;
  },
);

function onToggle(event) {
  isOpen.value = Boolean(event?.target?.open);
}

function toggle(key) {
  const next = props.modelValue.includes(key)
    ? props.modelValue.filter(value => value !== key)
    : [...props.modelValue, key];
  emit('update:modelValue', next);
}
</script>

<style scoped>
.bias-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
}
.bias-guide {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--surface-elevated, #fff);
  border: 1px solid var(--line, #d5e5de);
  display: grid;
  gap: 8px;
}
.bias-guide-title {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--green-dark, #14533c);
}
.bias-guide-list {
  margin: 0;
  display: grid;
  gap: 6px;
}
.bias-guide-row {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 8px;
  font-size: 12.5px;
  line-height: 1.5;
}
.bias-guide-row dt {
  font-weight: 700;
  color: var(--ink, #172e28);
}
.bias-guide-row dd {
  margin: 0;
  color: var(--muted, #57686b);
}
@media (max-width: 480px) {
  .bias-guide-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }
}
</style>
