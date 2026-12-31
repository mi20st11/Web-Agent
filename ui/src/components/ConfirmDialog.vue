<script setup>
import { ref, watch, nextTick } from 'vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  message: { type: String, default: '' },
  okText: { type: String, default: '继续' },
  cancelText: { type: String, default: '取消' },
  danger: { type: Boolean, default: false },
});
const emit = defineEmits(['confirm', 'cancel']);
const okBtn = ref(null);

watch(() => props.open, (v) => {
  if (v) nextTick(() => okBtn.value?.focus());
});
function onKey(e) {
  if (!props.open) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    emit('cancel');
    return;
  }
  if (e.key === 'Enter') {
    // 焦点在取消按钮上时回车不能当成确认；只有焦点不在任何按钮上才默认确认
    const tag = e.target?.tagName;
    if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    emit('confirm');
  }
}
</script>

<template>
  <Transition name="modal">
    <div v-if="open" class="modal-mask" role="dialog" aria-modal="true" @click.self="emit('cancel')" @keydown="onKey">
      <div class="modal">
        <h3>{{ title }}</h3>
        <p>{{ message }}</p>
        <div class="modal-actions">
          <button type="button" class="btn" @click="emit('cancel')">{{ cancelText }}</button>
          <button ref="okBtn" type="button" class="btn" :class="danger ? 'danger' : 'accent'" @click="emit('confirm')">{{ okText }}</button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.modal-enter-active, .modal-leave-active { transition: opacity .2s ease; }
.modal-enter-from, .modal-leave-to { opacity: 0; }
.modal-enter-active .modal, .modal-leave-active .modal { transition: transform .24s var(--ease-spring), opacity .2s ease; }
.modal-enter-from .modal, .modal-leave-to .modal { transform: translateY(12px) scale(.94); opacity: 0; }
</style>
