<script setup>
import { computed, ref } from 'vue';
import { renderRich } from '../render.js';
import { timeText } from '../api.js';
import ToolItem from './ToolItem.vue';

const props = defineProps({
  item: { type: Object, required: true },
  siteName: { type: String, default: '网页端' },
  profile: { type: Object, default: () => ({ name: '', avatar: '' }) },
  gitEnabled: { type: Boolean, default: false },
  open: { type: Boolean, default: false },
});
const emit = defineEmits(['toggle', 'restore']);

const isUser = computed(() => props.item.type === 'user');
const isAssistant = computed(() => props.item.type === 'assistant');
const text = computed(() => String(props.item.text ?? ''));
const hasText = computed(() => text.value.trim().length > 0);
const html = computed(() => (isAssistant.value && hasText.value ? renderRich(text.value) : ''));
const userName = computed(() => (props.profile?.name || '').trim() || '你');
const avatarSrc = computed(() => (isUser.value ? props.profile?.avatar || '' : ''));
const restoreSha = computed(() => (props.gitEnabled && props.item.git?.sha ? String(props.item.git.sha) : ''));

function onBodyClick(e) {
  const btn = e.target.closest?.('button[data-copy]');
  if (!btn) return;
  const code = btn.getAttribute('data-copy') || '';
  navigator.clipboard?.writeText(code).then(() => {
    btn.textContent = '已复制';
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = '复制'; }, 1500);
  }).catch(() => {});
}
function copyFull(e) {
  const btn = e.currentTarget;
  navigator.clipboard?.writeText(text.value).then(() => {
    btn.textContent = '已复制';
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = '复制'; }, 1500);
  }).catch(() => {});
}
</script>

<template>
  <template v-if="item.type === 'tool'">
    <ToolItem :item="item" :open="open" @toggle="emit('toggle', $event)" />
  </template>
  <div v-else class="entry" :class="[item.type, { ghost: isAssistant && !hasText }]">
    <template v-if="item.type === 'notice'">
      <div class="notice-text" :class="item.level || ''">{{ item.text }}</div>
    </template>
    <template v-else>
      <span class="avatar" :class="isAssistant ? 'bot' : 'user'" aria-hidden="true">
        <img v-if="avatarSrc" :src="avatarSrc" alt="">
        <svg v-else-if="isAssistant" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="7" width="16" height="12" rx="5"/><path d="M12 7V4.5"/><circle cx="9" cy="13" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="13" r="1" fill="currentColor" stroke="none"/></svg>
        <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.4" r="3.6"/><path d="M4.8 20c1-3.7 4-5.4 7.2-5.4s6.2 1.7 7.2 5.4"/></svg>
      </span>
      <div class="entry-main">
        <div v-if="hasText || !isAssistant" class="meta-row">
          <span class="who" :class="{ bot: isAssistant }">{{ isAssistant ? siteName : userName }}</span>
          <span class="time">{{ timeText(item.ts) }}</span>
        </div>
        <template v-if="!isAssistant">
          <div class="body">{{ text }}</div>
        </template>
        <template v-else>
          <div v-if="hasText" class="body" v-html="html" @click="onBodyClick"></div>
          <div v-if="hasText" class="entry-actions">
            <button class="copy" type="button" title="复制这条回答的全文" @click="copyFull">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg>
              复制
            </button>
          </div>
          <div class="entry-foot">
            <button
              v-if="restoreSha"
              class="pill"
              type="button"
              :title="`快照 ${restoreSha.slice(0, 7)}：把工程文件恢复到这条回答动手之前`"
              @click="emit('restore', item)"
            >↩ 回到这条之前</button>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>
