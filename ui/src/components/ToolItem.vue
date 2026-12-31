<script setup>
import { computed } from 'vue';
import { argSummary, renderRich } from '../render.js';
import { timeText } from '../api.js';

const props = defineProps({
  item: { type: Object, required: true },
  open: { type: Boolean, default: false },
});
const emit = defineEmits(['toggle']);

const running = computed(() => props.item.status === 'running');
const ok = computed(() => props.item.ok);
const statusText = computed(() => running.value
  ? '运行中'
  : (ok.value ? '完成' : '失败') + ' · ' + ((props.item.ms || 0) / 1000).toFixed(1) + 's');
const summary = computed(() => argSummary(props.item));

function onToggle(e) {
  emit('toggle', e.target.open);
}
function copyOutput(e) {
  const btn = e.currentTarget;
  const text = props.item.output || '';
  navigator.clipboard?.writeText(text).then(() => {
    btn.textContent = '已复制';
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = '复制'; }, 1500);
  }).catch(() => {});
}
</script>

<template>
  <details class="tool" :open="open" @toggle="onToggle">
    <summary>
      <span v-if="running" class="spin"></span>
      <span v-else class="dot" :class="ok ? 'ok' : 'err'"></span>
      <span class="t-name">{{ item.name }}</span>
      <span class="t-arg">{{ summary }}</span>
      <span class="t-status" :class="running ? '' : (ok ? 'ok' : 'err')">{{ statusText }}</span>
    </summary>
    <div class="tool-out">
      <div class="tool-out-inner">
        <div class="tool-out-bar">
          <button class="copy" type="button" title="复制工具输出" @click="copyOutput">复制</button>
        </div>
        <pre>{{ item.output || (running ? '…' : '（没有输出）') }}</pre>
      </div>
    </div>
  </details>
</template>
