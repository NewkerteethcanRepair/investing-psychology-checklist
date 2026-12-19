<template>
  <section
    class="mindset"
    @input.stop
    @change.stop
  >
    <div class="mind-head">
      <strong>当时的心理状态</strong>
      <el-button
        text
        size="small"
        @click="reset"
      >
        清空选择
      </el-button>
    </div>
    <div
      v-if="legacy"
      class="legacy"
    >
      原单选记录 · {{ legacy }}
      <el-button
        link
        @click="emit('legacyClear')"
      >
        移除
      </el-button>
    </div>
    <small>可多选，首个动机默认设为主要动机。点击星标收藏到本机。</small>
    <div
      v-for="key in coreKeys"
      :key="key"
      class="mind-row"
    >
      <div class="mind-head">
        <strong>{{ dimensions[key].title }}</strong>
        <el-button
          link
          type="primary"
          @click="expanded[key] = !expanded[key]"
        >
          {{ expanded[key] ? '收起' : '更多 / 自定义' }}
        </el-button>
      </div>
      <div class="chips">
        <el-check-tag
          v-for="tag in choices(key)"
          :key="tag"
          role="button"
          tabindex="0"
          :aria-pressed="model[key].includes(tag)"
          :checked="model[key].includes(tag)"
          @keydown.enter.prevent="toggle(key, tag)"
          @keydown.space.prevent="toggle(key, tag)"
          @change="toggle(key, tag)"
        >
          {{ favorites[key].includes(tag) ? '★ ' : '' }}{{ tag }}
        </el-check-tag>
      </div>
      <div
        v-if="expanded[key]"
        class="custom"
      >
        <el-input
          v-model="text[key]"
          maxlength="30"
          placeholder="输入自定义标签，回车添加"
          @keydown.enter.prevent.stop="add(key, $event)"
        />
        <el-button @click="add(key)">
          添加
        </el-button>
      </div>
      <div
        v-if="model[key].length"
        class="chips picked"
      >
        <span
          v-for="tag in model[key]"
          :key="tag"
          class="picked-tag"
        >
          <el-button
            link
            :aria-label="'收藏' + tag"
            :aria-pressed="favorites[key].includes(tag)"
            @click="favorite(key, tag)"
          >
            {{ favorites[key].includes(tag) ? '★' : '☆' }}
          </el-button>
          <el-button
            v-if="key === 'motives'"
            link
            :type="model.primary === tag ? 'primary' : 'default'"
            @click="update({primary: model.primary === tag ? '' : tag})"
          >
            {{ tag }} · {{ model.primary === tag ? '主要' : '设为主要' }}
          </el-button>
          <span v-else>{{ tag }}</span>
        </span>
      </div>
    </div>

    <div class="mind-extra-toggle">
      <el-button
        link
        type="primary"
        @click="showExtra = !showExtra"
      >
        {{ showExtra ? '收起交易意图与评分' : '＋ 补充交易意图与冲动/信心评分（选填）' }}
      </el-button>
    </div>

    <template v-if="showExtra">
      <div class="mind-row">
        <div class="mind-head">
          <strong>{{ dimensions.intentions.title }}</strong>
          <el-button
            link
            type="primary"
            @click="expanded.intentions = !expanded.intentions"
          >
            {{ expanded.intentions ? '收起' : '更多 / 自定义' }}
          </el-button>
        </div>
        <div class="chips">
          <el-check-tag
            v-for="tag in choices('intentions')"
            :key="tag"
            role="button"
            tabindex="0"
            :aria-pressed="model.intentions.includes(tag)"
            :checked="model.intentions.includes(tag)"
            @keydown.enter.prevent="toggle('intentions', tag)"
            @keydown.space.prevent="toggle('intentions', tag)"
            @change="toggle('intentions', tag)"
          >
            {{ favorites.intentions.includes(tag) ? '★ ' : '' }}{{ tag }}
          </el-check-tag>
        </div>
        <div
          v-if="expanded.intentions"
          class="custom"
        >
          <el-input
            v-model="text.intentions"
            maxlength="30"
            placeholder="输入自定义标签，回车添加"
            @keydown.enter.prevent.stop="add('intentions', $event)"
          />
          <el-button @click="add('intentions')">
            添加
          </el-button>
        </div>
        <div
          v-if="model.intentions.length"
          class="chips picked"
        >
          <span
            v-for="tag in model.intentions"
            :key="tag"
            class="picked-tag"
          >
            <el-button
              link
              :aria-label="'收藏' + tag"
              :aria-pressed="favorites.intentions.includes(tag)"
              @click="favorite('intentions', tag)"
            >
              {{ favorites.intentions.includes(tag) ? '★' : '☆' }}
            </el-button>
            <span>{{ tag }}</span>
          </span>
        </div>
      </div>

      <div class="ratings">
        <div
          v-for="(label, key) in scores"
          v-show="more || ['urge','confidence'].includes(key)"
          :key="key"
        >
          <div class="mind-head">
            <strong>{{ label }}</strong>
            <span>{{ model[key] == null ? '未评分' : model[key] + ' / 10' }}</span>
            <el-button
              link
              @click="update({[key]: model[key] == null ? 0 : null})"
            >
              {{ model[key] == null ? '记 0 分' : '清除' }}
            </el-button>
          </div>
          <el-slider
            :model-value="model[key] ?? 0"
            :aria-label="label"
            :max="10"
            :show-tooltip="false"
            @update:model-value="update({[key]: $event})"
          />
        </div>
      </div>
      <el-button
        link
        type="primary"
        @click="more = !more"
      >
        {{ more ? '收起额外评分' : '补充亏损担忧、害怕错过评分' }}
      </el-button>
    </template>
    <small v-if="preferences.failed">收藏暂时仅在本页有效</small>
  </section>
</template>

<script setup>
import {computed, reactive, ref} from 'vue';
import {ElCheckTag, ElButton, ElInput, ElSlider} from 'element-plus';
import {dimensions, scores, readMindset, tags} from '../composables/mindset.mjs';

const props = defineProps({
  model: {type: Object, required: true},
  preferences: {type: Object, required: true},
  legacy: {type: String, default: ''},
});
const emit = defineEmits(['change', 'legacyClear']);
const coreKeys = ['motives', 'emotions'];
const text = reactive({});
const expanded = reactive({});
const more = ref(props.model.worry != null || props.model.fomo != null);
const showExtra = ref(
  props.model.intentions.length > 0 ||
  props.model.urge != null ||
  props.model.confidence != null ||
  props.model.worry != null ||
  props.model.fomo != null,
);
const favorites = computed(() => props.preferences.favorites);
function choices(key) {
  const presets = dimensions[key].choices;
  return tags([...favorites.value[key], ...props.preferences.recent[key].slice(0, expanded[key] ? 8 : 2),
    ...(expanded[key] ? presets : presets.slice(0, 5)), ...props.model[key]]);
}
function update(patch) {
  emit('change', readMindset({...props.model, ...patch}));
}
function toggle(key, tag) {
  const items = props.model[key];
  const next = items.includes(tag) ? items.filter(v => v !== tag) : [...items, tag];
  const patch = {[key]: next};
  if (key === 'motives' && (!items.length || props.model.primary === tag)) patch.primary = next[0] || '';
  update(patch);
}
function add(key, event) {
  if (event?.isComposing) return;
  const value = text[key]?.trim();
  if (value && !props.model[key].includes(value)) toggle(key, value);
  text[key] = '';
}
function favorite(key, tag) {
  const values = favorites.value[key];
  props.preferences.save(key, values.includes(tag) ? values.filter(v => v !== tag) : [...values, tag]);
}
function reset() {
  for (const key of Object.keys(dimensions)) text[key] = '';
  emit('change', readMindset());
  emit('legacyClear');
}
</script>

<style scoped>
.mindset {margin:12px 0;padding:12px 14px;border:1px solid var(--line);border-radius:12px;font-size:13px}
.mind-head,.chips,.custom,.picked-tag {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.mind-head {justify-content:space-between}
.mind-row,.ratings {margin-top:12px}
.mind-extra-toggle {margin-top:10px;padding-top:8px;border-top:1px dashed var(--line)}
.chips,.custom {margin-top:6px}
.chips :deep(.el-check-tag) {white-space:normal;overflow-wrap:anywhere;line-height:1.4;font-weight:500}
.chips :deep(.is-checked) {background:var(--mint);color:var(--green-dark);box-shadow:inset 0 0 0 1px var(--green)}
.picked-tag {gap:4px;overflow-wrap:anywhere}
.picked-tag .el-button+.el-button {margin:0;white-space:normal}
.custom .el-input {flex:1}
.ratings {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:10px 28px;padding:12px 8px 0;border-top:1px solid var(--line)}
.ratings :deep(.el-slider) {--el-slider-main-bg-color:var(--green)}
small,.picked,.legacy {color:var(--muted)}
</style>
