<!--
  From Uiverse.io by arghyaBiswasDev - https://uiverse.io/arghyaBiswasDev/shaggy-ape-11
  MIT License, Copyright (c) arghyaBiswasDev (Arghya Biswas)
-->
<script setup>
defineProps({
  modelValue: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  title: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue']);
</script>

<template>
  <label class="wa-switch" :class="{ 'is-disabled': disabled }" :title="title">
    <input
      type="checkbox"
      :checked="modelValue"
      :disabled="disabled"
      @change="emit('update:modelValue', $event.target.checked)"
    >
    <span class="wa-slider"></span>
  </label>
</template>

<style scoped>
.wa-switch {
  font-size: 9px;
  position: relative;
  display: inline-block;
  width: 3.5em;
  height: 2em;
  flex: none;
}
.wa-switch.is-disabled { opacity: .55; pointer-events: none; }
.wa-switch input { opacity: 0; width: 0; height: 0; }
.wa-slider {
  position: absolute; cursor: pointer; inset: 0;
  background-color: #fff; border: 1px solid #adb5bd;
  transition: .4s; border-radius: 30px;
}
.wa-slider::before {
  position: absolute; content: "";
  height: 1.4em; width: 1.4em; border-radius: 20px;
  left: 0.27em; bottom: 0.25em;
  background-color: #adb5bd; transition: .4s;
}
input:checked + .wa-slider { background-color: #007bff; border: 1px solid #007bff; }
input:focus-visible + .wa-slider { box-shadow: 0 0 0 2px rgba(0, 123, 255, .35); }
input:checked + .wa-slider::before { transform: translateX(1.4em); background-color: #fff; }
</style>
