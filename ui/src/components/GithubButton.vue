<!--
  From Uiverse.io by Creatlydev - https://uiverse.io/Creatlydev/rare-treefrog-56
  MIT License, Copyright (c) Creatlydev (Samir Yangua Ruiz)
-->
<script setup>
defineProps({
  href: { type: String, default: 'https://github.com/mi20st11/Web-Agent' },
  label: { type: String, default: 'View on Github' },
});
</script>

<template>
  <a class="wa-github" :href="href" target="_blank" rel="noopener noreferrer">
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14 0 1.54-.01 2.79-.01 3.17 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z"/>
    </svg>
    <span>{{ label }}</span>
  </a>
</template>

<style scoped>
.wa-github {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  align-self: center;
  border-radius: 100px;
  background-color: rgba(0, 0, 0, 0.4);
  color: #ffffff;
  text-decoration: none;
  font-weight: 800;
  font-size: 13px;
  line-height: 1;
  padding: 0.75rem 1rem;
  transition: all 0.5s cubic-bezier(0.165, 0.84, 0.44, 1);
  cursor: pointer;
  border: 1px solid rgba(255, 255, 255, 0.08);
  overflow: hidden;
}
.wa-github svg { flex: none; }
.wa-github:hover {
  color: #fce803;
  transform: translateY(-0.25rem);
  background-color: rgba(0, 0, 0, 0.5);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.28);
}
.wa-github:active { transform: translateY(-0.1rem) scale(.98); }
@media (prefers-color-scheme: dark) {
  .wa-github { background-color: rgba(255, 255, 255, 0.12); }
  .wa-github:hover { background-color: rgba(255, 255, 255, 0.18); }
}
</style>
