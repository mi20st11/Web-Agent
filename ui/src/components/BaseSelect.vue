<script setup>
import { ref, computed, onBeforeUnmount } from 'vue';

const props = defineProps({
  modelValue: { type: String, default: '' },
  options: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
  title: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue']);

const open = ref(false);
const root = ref(null);
const current = computed(() => props.options.find((o) => o.value === props.modelValue) || props.options[0] || { label: '', value: '' });

function toggle() {
  if (props.disabled) return;
  open.value = !open.value;
}
function choose(value) {
  open.value = false;
  if (value !== props.modelValue) emit('update:modelValue', value);
}
function onDocDown(e) {
  if (!open.value) return;
  if (root.value && !root.value.contains(e.target)) open.value = false;
}
function onKey(e) {
  if (e.key === 'Escape' && open.value) { e.stopPropagation(); open.value = false; }
}
document.addEventListener('pointerdown', onDocDown);
document.addEventListener('keydown', onKey, true);
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocDown);
  document.removeEventListener('keydown', onKey, true);
});
</script>

<template>
  <div
    ref="root"
    class="wsel"
    :class="{ 'is-open': open, 'is-disabled': disabled }"
    :title="title"
  >
    <button
      type="button"
      class="wsel-trigger"
      :disabled="disabled"
      aria-haspopup="listbox"
      :aria-expanded="open"
      @click="toggle"
    >
      <span class="wsel-value">{{ current.label }}</span>
      <svg class="wsel-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M6 9l6 6 6-6"/>
      </svg>
    </button>
    <Transition name="wsel">
      <div v-if="open" class="wsel-menu" role="listbox">
        <button
          v-for="o in options"
          :key="o.value"
          type="button"
          class="wsel-opt"
          role="option"
          :aria-selected="o.value === current.value"
          @click="choose(o.value)"
        >
          <span>{{ o.label }}</span>
          <svg v-if="o.value === current.value" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.wsel-enter-active, .wsel-leave-active {
  transition: opacity .18s ease, transform .22s var(--ease-spring);
}
.wsel-enter-from, .wsel-leave-to { opacity: 0; transform: translateY(-6px) scale(.96); }
</style>
