import { createApp } from 'vue';
import App from './App.vue';
import './style.css';

// 字体样式表异步生效：不让 Google Fonts 挡住首屏
for (const link of document.querySelectorAll('link[data-async]')) {
  const apply = () => { link.media = 'all'; };
  link.addEventListener('load', apply);
  link.addEventListener('error', apply);
}

createApp(App).mount('#app');
