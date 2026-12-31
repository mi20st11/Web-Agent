<script setup>
import { ref, onMounted, onBeforeUnmount, watch } from 'vue';
import MASCOT_SHEET from '../assets/mascot.webp';

const props = defineProps({ hidden: { type: Boolean, default: false } });
const root = ref(null);
const sprite = ref(null);
const MASCOT_FRAMES = [500, 500, 600, 500, 500, 600];
const KEY = 'wa-mascot-pos-v2';
const edge = 8;

let timer = null;
let i = 0;
let drag = null;
let hasCustomPos = false;
let savedPos = null;

const clamp = (x, y) => {
  const el = root.value;
  if (!el) return { x, y };
  const w = el.offsetWidth, h = el.offsetHeight;
  return {
    x: Math.min(Math.max(edge, x), Math.max(edge, innerWidth - w - edge)),
    y: Math.min(Math.max(edge, y), Math.max(edge, innerHeight - h - edge)),
  };
};
const place = (x, y) => {
  const el = root.value;
  if (!el) return;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.bottom = 'auto';
};

function tick() {
  const el = sprite.value;
  if (!el) return;
  const step = el.clientWidth || Math.round(132 * 0.74);
  el.style.backgroundPosition = `${-i * step}px 0`;
  const wait = MASCOT_FRAMES[i];
  i = (i + 1) % MASCOT_FRAMES.length;
  timer = setTimeout(tick, wait);
}

function onDown(e) {
  if (e.button !== 0 || props.hidden) return;
  const el = root.value;
  e.preventDefault();
  const r = el.getBoundingClientRect();
  drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
  el.setPointerCapture(e.pointerId);
  el.classList.add('dragging');
}
function onMove(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const p = clamp(e.clientX - drag.dx, e.clientY - drag.dy);
  place(p.x, p.y);
}
function onUp(e) {
  if (!drag || e.pointerId !== drag.id) return;
  drag = null;
  root.value?.classList.remove('dragging');
  const r = root.value?.getBoundingClientRect();
  if (!r) return;
  hasCustomPos = true;
  savedPos = { x: Math.round(r.left), y: Math.round(r.top) };
  try { localStorage.setItem(KEY, JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top) })); } catch { /* 隐私模式 */ }
}
function onResize() {
  const el = root.value;
  if (!el || props.hidden || !hasCustomPos) return;
  if (!el.offsetWidth || !el.offsetHeight) return;
  const r = el.getBoundingClientRect();
  const baseX = savedPos ? savedPos.x : r.left;
  const baseY = savedPos ? savedPos.y : r.top;
  const p = clamp(baseX, baseY);
  place(p.x, p.y);
}

function applySaved() {
  const el = root.value;
  if (!el || props.hidden || !hasCustomPos || !savedPos) return;
  if (!el.offsetWidth || !el.offsetHeight) return;
  const p = clamp(savedPos.x, savedPos.y);
  place(p.x, p.y);
}
watch(() => props.hidden, (hidden) => { if (!hidden) applySaved(); });

onMounted(() => {
  const el = root.value;
  if (!el) return;
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  addEventListener('resize', onResize);
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      hasCustomPos = true;
      savedPos = { x: saved.x, y: saved.y };
      if (el.offsetWidth && el.offsetHeight) {
        const p = clamp(saved.x, saved.y);
        place(p.x, p.y);
      }
    }
  } catch { /* 忽略损坏的位置 */ }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  tick();
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  const el = root.value;
  if (el) {
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onUp);
  }
  removeEventListener('resize', onResize);
});
</script>

<template>
  <div
    v-show="!hidden"
    ref="root"
    class="mascot"
    aria-hidden="true"
  >
    <div ref="sprite" class="mascot-sprite" :style="{ backgroundImage: `url(${MASCOT_SHEET})` }"></div>
  </div>
</template>
