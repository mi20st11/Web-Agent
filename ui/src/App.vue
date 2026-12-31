<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import { TOKEN, fetchState, api, baseName } from './api.js';
import BaseSelect from './components/BaseSelect.vue';
import BaseSwitch from './components/BaseSwitch.vue';
import GithubButton from './components/GithubButton.vue';
import ConfirmDialog from './components/ConfirmDialog.vue';
import Mascot from './components/Mascot.vue';
import EntryItem from './components/EntryItem.vue';

const state = ref(null);
const connected = ref(true);
const tab = ref('workspace');
const drawerOpen = ref(false);
const sideCollapsed = ref(false);
const mascotHidden = ref(false);
const wideQuery = matchMedia('(min-width: 801px)');
const wide = ref(wideQuery.matches);
const isNarrow = computed(() => !wide.value);

const input = ref('');
const inputEl = ref(null);
const scrollEl = ref(null);
const entriesEl = ref(null);
const pinned = ref(true);
const showToBottom = ref(false);
const toggles = reactive(new Map());
const greeting = ref('');
const greetFor = ref('');
const now = ref(Date.now());
const approvalText = ref('');
const approvalRemember = ref(false);

const switchingBrowser = ref(false);
const switchingSite = ref(false);
const sendingBrowser = ref('');

const sentHistory = ref([]);
const recallIdx = ref(-1);
const recallDraft = ref('');

const toastShow = ref(false);
const toastText = ref('');
let toastTimer = null;
function toast(text) {
  toastText.value = text;
  toastShow.value = true;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastShow.value = false; }, 2400);
}

const confirmState = reactive({ open: false, title: '', message: '', okText: '继续', cancelText: '取消', danger: false, resolve: null });
function askConfirm({ title, message, okText = '继续', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    Object.assign(confirmState, { open: true, title, message, okText, cancelText, danger, resolve });
  });
}
function onConfirmOk() { confirmState.open = false; confirmState.resolve?.(true); }
function onConfirmCancel() { confirmState.open = false; confirmState.resolve?.(false); }

// 用户资料：名称 / 头像（本地裁剪压缩后的安全 Data URI，持久化到后端 settings）
const profileDraftName = ref('');
const avatarInput = ref(null);

const timeline = computed(() => state.value?.timeline || []);
const timelineIdsKey = computed(() => timeline.value.map((x) => x.id).join('\u0001'));
const showEntries = computed(() => timeline.value.length > 0);
const busy = computed(() => state.value?.status === 'busy');
const ws = computed(() => state.value?.workspace || '');
const sendDisabled = computed(() => (busy.value ? false : (!ws.value || !input.value.trim())));
const siteName = computed(() => state.value?.siteName || '网页端');
const siteLabel = computed(() => state.value?.site?.label || SITE_LABEL[state.value?.site?.key] || siteName.value);
const profile = computed(() => ({
  name: state.value?.settings?.userName || '',
  avatar: state.value?.settings?.userAvatar || '',
}));

const GREETINGS = [
  '嗨，今天想做点什么？',
  '又见面了，这次想改哪个项目？',
  '我在。说说你想做的事。',
  '有什么要交给我的？',
  '准备好了，从哪开始？',
  '今天想写点什么？',
  '说说看，你想把它改成什么样。',
  '手头这个项目，下一步想动哪里？',
];
function pickGreeting() {
  let last = '';
  try { last = sessionStorage.getItem('wa-greeting') || ''; } catch { /* 隐私模式 */ }
  const pool = GREETINGS.filter((g) => g !== last);
  const text = pool[Math.floor(Math.random() * pool.length)];
  try { sessionStorage.setItem('wa-greeting', text); } catch { /* 同上 */ }
  return text;
}

const SITE_LABEL = { deepseek: 'DeepSeek', gemini: 'Gemini' };
const SITE_OPTIONS = [
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'gemini', label: 'Gemini' },
];
const BROWSER_LABEL = { edge: 'Edge', chrome: 'Chrome' };
const BROWSER_OPTIONS = [
  { value: 'edge', label: 'Edge' },
  { value: 'chrome', label: 'Chrome' },
];
const PROMPT_OPTIONS = [
  { value: 'auto', label: '自动' },
  { value: 'windows', label: 'Windows' },
  { value: 'linux', label: 'Linux' },
];

// IMP-06：单站点状态胶囊——灯色 + 站点名
const pillClass = computed(() => {
  const conn = state.value?.connection;
  if (busy.value) return 'busy';
  if (conn === 'ready') return 'ok';
  if (conn === 'connecting') return 'connecting';
  if (conn === 'not-ready') return 'warn';
  return 'err';
});
const connText = computed(() => {
  const s = state.value;
  if (!s) return '正在连接…';
  if (busy.value && s.connection === 'ready') return '正在生成…';
  const map = {
    connecting: `正在连接 ${siteName.value}…`,
    'not-ready': `${siteName.value} 未就绪`,
    ready: `${siteName.value} 已连接`,
    'signed-out': `${siteName.value} 未登录`,
    blocked: '浏览器禁用了网站数据',
    error: '连接出错',
  };
  if (s.connection === 'error' && s.connectionDetail) return s.connectionDetail;
  return map[s.connection] || `正在连接 ${siteName.value}…`;
});
const needFocus = computed(() => ['signed-out', 'not-ready', 'error', 'blocked'].includes(state.value?.connection));
const title = computed(() => (ws.value ? baseName(ws.value) : '工程目录'));
const subtitle = computed(() => ws.value || '还没有选择文件夹');
const hintline = computed(() => {
  if (!ws.value) return '选好目录后才能开始';
  if (busy.value) return `工具在跑，结果会自动贴回 ${siteName.value}`;
  return state.value?.settings?.autoApprove ? '自动批准已开：危险命令不再询问' : '';
});
const tools = computed(() => timeline.value.filter((x) => x.type === 'tool'));
const okCount = computed(() => tools.value.filter((x) => x.status !== 'running' && x.ok).length);
const badCount = computed(() => tools.value.filter((x) => x.status !== 'running' && !x.ok).length);
const hasTools = computed(() => tools.value.length > 0);
const recents = computed(() => (state.value?.recentWorkspaces || []).filter((p) => p !== ws.value).slice(0, 5));
const envNote = computed(() => {
  const env = state.value?.env;
  if (!env) return '';
  return `本机 ${env.osLabel} · ${env.shell}${env.python ? ` · Python ${env.python}` : ' · 没找到 Python'}`;
});
const browserTitle = computed(() => {
  const b = state.value?.browser;
  if (!b) return '';
  return b.canSwitch
    ? '换浏览器会关掉当前浏览器，用另一个重开（界面窗口不受影响）'
    : '本次启动指定了 --profile 或 --cdp，不能切换';
});
const siteTitle = computed(() => {
  const s = state.value?.site;
  if (!s) return '';
  return s.canSwitch
    ? '切换网页端会在当前窗口里打开另一个站点'
    : '这次启动用 --url 或 --match 指定了页面，不能切换';
});
const gitTitle = computed(() => {
  const s = state.value;
  return s?.settings?.gitEnabled && s?.git?.error
    ? `没找到 git 命令：${s.git.error}`
    : '每次它动手前存一次 Git 快照；回答下面的胶囊能把文件退回那一刻';
});

const pending = computed(() => state.value?.pending || null);
const isQuestion = computed(() => pending.value?.kind === 'question');
const canRemember = computed(() => !!pending.value && !isQuestion.value && pending.value.kind === 'approval' && !!pending.value.reason);
const allowLabel = computed(() => (isQuestion.value ? '提交' : (pending.value?.kind === 'trust' ? '信任并加载' : '允许')));
const denyLabel = computed(() => (isQuestion.value ? '跳过' : (pending.value?.kind === 'trust' ? '不加载' : '拒绝')));
const approvalKeys = computed(() => (isQuestion.value ? 'Ctrl+Enter 提交 · Esc 跳过' : 'Ctrl+Enter 允许 · Esc 拒绝'));

function applyState(next) {
  state.value = next;
  syncSettings(next);
  // 换浏览器时新窗口往往在切换完成前就打开了，可能错过最后一次推送：补拉直到下拉解锁
  if (!next?.browser?.switching) {
    switchTries = 0;
    if (switchPoll) { clearTimeout(switchPoll); switchPoll = null; }
  } else if (!switchPoll && switchTries < 15) {
    switchPoll = setTimeout(async () => {
      switchPoll = null;
      switchTries++;
      try { applyState(await fetchState()); } catch { /* 下一个事件会再试 */ }
    }, 1200);
  }
}
function applyMeta(meta) {
  if (!state.value) return;
  const next = { ...state.value, ...meta };
  if (meta.settings) {
    // 增量 meta 通常不带头像（省流量），保留已有的，除非这次真的下发了新值
    const avatar = 'userAvatar' in meta.settings ? meta.settings.userAvatar : state.value.settings?.userAvatar;
    next.settings = { ...state.value.settings, ...meta.settings, userAvatar: avatar };
  }
  state.value = next;
  syncSettings(state.value);
}
function applyTimelineDelta(delta) {
  if (!state.value) return;
  let list = state.value.timeline || [];
  if (delta.reset) list = delta.items || [];
  else {
    if (Array.isArray(delta.removed) && delta.removed.length) {
      const gone = new Set(delta.removed);
      list = list.filter((x) => !gone.has(x.id));
    }
    list = list.slice();
    for (const item of delta.upsert || []) {
      const i = list.findIndex((x) => x.id === item.id);
      if (i >= 0) list[i] = item;
      else list.push(item);
    }
  }
  state.value = { ...state.value, timeline: list };
}

let es = null;
let esOk = true;
let switchPoll = null;
let switchTries = 0;
function connect() {
  es = new EventSource('/api/events?token=' + encodeURIComponent(TOKEN));
  es.addEventListener('state', (e) => {
    esOk = true;
    connected.value = true;
    try { applyState(JSON.parse(e.data)); } catch { /* 半截数据先丢掉 */ }
  });
  es.addEventListener('meta', (e) => {
    esOk = true;
    try { applyMeta(JSON.parse(e.data)); } catch { /* 半截数据先丢掉 */ }
  });
  es.addEventListener('timeline', (e) => {
    esOk = true;
    try { applyTimelineDelta(JSON.parse(e.data)); } catch { /* 半截数据先丢掉 */ }
  });
  es.onopen = () => {
    esOk = true;
    connected.value = true;
    if (state.value) fetchState().then(applyState).catch(() => {});
  };
  es.onerror = () => {
    if (!state.value) fetchState().then(applyState).catch(() => {});
    if (!esOk) return;
    esOk = false;
    connected.value = false;
  };
}

function syncSettings(s) {
  if (!s) return;
  if (document.activeElement !== maxStepsEl.value) maxSteps.value = s.settings?.maxSteps ?? 30;
  if (document.activeElement !== profileNameEl.value) profileDraftName.value = s.settings?.userName || '';
  if (s.pending && s.pending.kind === 'question' && lastPendingKey !== s.pending.id) {
    approvalText.value = '';
    nextTick(() => approvalTextEl.value?.focus());
  }
  if (!s.pending) { approvalText.value = ''; approvalRemember.value = false; }
  lastPendingKey = s.pending?.id || '';
}
let lastPendingKey = '';

// ---------- 表单 ----------
const maxSteps = ref(30);
const maxStepsEl = ref(null);
const profileNameEl = ref(null);
const approvalTextEl = ref(null);
const autoApprove = computed({
  get: () => !!state.value?.settings?.autoApprove,
  set: (v) => { api('/api/settings', { autoApprove: v }).catch((e) => toast(e.message)); },
});
const gitEnabled = computed({
  get: () => !!state.value?.settings?.gitEnabled,
  set: (v) => setSetting({ gitEnabled: v }, () => { toast(v ? 'Git 快照已打开，下一次动手前开始存底' : 'Git 快照已关闭'); }),
});
const promptProfile = computed({
  get: () => state.value?.settings?.promptProfile || 'auto',
  set: (v) => setSetting({ promptProfile: v }, () => {
    toast(v === 'auto' ? '提示词改回跟随本机' : `提示词按 ${v === 'linux' ? 'Linux' : 'Windows'} 写，新对话生效`);
  }),
});
const siteSelect = computed({
  get: () => state.value?.site?.key || 'deepseek',
  set: (key) => switchSite(key),
});
const browserSelect = computed({
  get: () => state.value?.browser?.name || 'edge',
  set: (name) => switchBrowser(name),
});
async function setSetting(patch, onOk) {
  try {
    await api('/api/settings', patch);
    onOk?.();
  } catch (e) {
    toast(e.message);
  }
}
async function onMaxStepsChange() {
  const n = Number(maxSteps.value);
  if (Number.isFinite(n)) { try { await api('/api/settings', { maxSteps: n }); } catch (e) { toast(e.message); } }
}

// ---------- 用户资料 ----------
function commitProfileName() {
  const name = profileDraftName.value.trim().slice(0, 24);
  if (name === (state.value?.settings?.userName || '')) return;
  setSetting({ userName: name }, () => toast(name ? `你好，${name}` : '已恢复默认名称'));
}
function pickAvatar() { avatarInput.value?.click(); }
async function onAvatarFile(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  // 只接受常见位图，拒绝 SVG；空类型按扩展名判断（有些系统给 .jpg 不带 MIME）
  const okType = /^image\/(png|jpe?g|pjpeg|webp|gif|bmp)$/i.test(file.type)
    || (!file.type && /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name || ''));
  if (!okType) { toast('请选择 PNG / JPG / WebP 图片'); return; }
  try {
    const dataUri = await compressAvatarToDataUri(file);
    await setSetting({ userAvatar: dataUri }, () => toast('头像已更新'));
  } catch (err) {
    toast(err.message || '图片处理失败');
  }
}
function resetAvatar() {
  setSetting({ userAvatar: '' }, () => toast('已恢复默认头像'));
}
async function loadBitmap(file) {
  // 优先 createImageBitmap，不产生 blob: URL；不行再用 FileReader 的 data URL
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file);
      return { source: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close?.() };
    }
  } catch { /* 落到 FileReader */ }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法读取这张图片'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('无法读取这张图片'));
    el.src = dataUrl;
  });
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => {} };
}
async function compressAvatarToDataUri(file) {
  const { source, width, height, release } = await loadBitmap(file);
  try {
    if (!width || !height) throw new Error('无法读取这张图片');
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    const scale = Math.max(size / width, size / height);
    const w = width * scale, h = height * scale;
    ctx.drawImage(source, (size - w) / 2, (size - h) / 2, w, h);
    const pick = () => {
      const webp = canvas.toDataURL('image/webp', 0.85);
      if (webp.startsWith('data:image/webp;base64,')) return webp;
      const jpeg = canvas.toDataURL('image/jpeg', 0.85);
      if (jpeg.startsWith('data:image/jpeg;base64,')) return jpeg;
      return canvas.toDataURL('image/png');
    };
    const out = pick();
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(out) || out.length > 300_000) throw new Error('图片太大');
    return out;
  } finally {
    release();
  }
}

// ---------- 发送 / 输入 ----------
function autosize() {
  const el = inputEl.value;
  if (!el) return;
  el.style.height = '26px';
  const over = el.scrollHeight - el.clientHeight;
  if (over > 0) el.style.height = Math.min(200, 26 + over) + 'px';
}
watch(input, () => {
  nextTick(autosize);
});
function send() {
  const text = input.value.trim();
  if (!text) return;
  if (!state.value?.workspace) { toast('先选一个工程文件夹'); return; }
  if (sentHistory.value[sentHistory.value.length - 1] !== text) sentHistory.value.push(text);
  if (sentHistory.value.length > 50) sentHistory.value.shift();
  recallIdx.value = -1;
  recallDraft.value = '';
  input.value = '';
  api('/api/send', { text }).catch((e) => {
    toast(e.message);
    input.value = text;
  });
}
function onInputKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send();
    return;
  }
  if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !e.isComposing && recallIdx.value === -1 && !input.value) {
    if (!sentHistory.value.length) return;
    e.preventDefault();
    recallDraft.value = '';
    recallIdx.value = sentHistory.value.length - 1;
    input.value = sentHistory.value[recallIdx.value];
    return;
  }
  if (recallIdx.value >= 0 && !e.isComposing && !e.shiftKey && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    if (input.value !== sentHistory.value[recallIdx.value]) { recallIdx.value = -1; return; }
    e.preventDefault();
    if (e.key === 'ArrowUp') { if (recallIdx.value > 0) recallIdx.value -= 1; }
    else if (recallIdx.value < sentHistory.value.length - 1) recallIdx.value += 1;
    else recallIdx.value = -1;
    input.value = recallIdx.value >= 0 ? sentHistory.value[recallIdx.value] : recallDraft.value;
  }
}
function onSendClick() {
  if (state.value?.status === 'busy') {
    api('/api/stop', {}).catch((e) => toast(e.message));
    return;
  }
  send();
}

// ---------- 工作区 / 会话 ----------
async function chooseWorkspace(path) {
  try {
    const r = await api('/api/workspace', path ? { path } : {});
    if (r.cancelled) { toast('没有选择文件夹'); return false; }
    toast('工程目录：' + r.workspace);
    if (isNarrow.value) drawerOpen.value = false;
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}
async function openWorkspaceFolder() {
  try { await api('/api/open-workspace', {}); } catch (e) { toast(e.message); }
}
async function openChatWindow() {
  try { await api('/api/focus', {}); } catch (e) { toast(e.message); }
}
async function newChat() {
  const hasTalk = timeline.value.some((x) => x.type === 'user');
  if (hasTalk) {
    const ok = await askConfirm({
      title: '开始新对话？',
      message: `新对话会清空当前记录，${siteName.value} 那边也会开新会话。`,
      okText: '新对话',
    });
    if (!ok) return;
  }
  try { await api('/api/new', {}); toast('已开新对话'); } catch (e) { toast(e.message); }
}
async function clearTimeline() {
  try {
    await api('/api/clear', {});
    if (state.value) state.value = { ...state.value, timeline: [] };
    toast(`界面已清空，${siteName.value} 上下文还在`);
  } catch (e) { toast(e.message); }
}
async function restoreTo(item) {
  const short = String(item.git?.sha || '').slice(0, 7);
  const ok = await askConfirm({
    title: '把工程目录恢复到这条回答之前？',
    message: `快照 ${short} 之后改过的文件会被还原，这段时间新建的文件会被删掉。\n恢复前会先自动存一份当前状态的 Git 快照（before restore），之后还能找回。`,
    okText: '恢复',
    danger: true,
  });
  if (!ok) return;
  try {
    const r = await api('/api/restore', { id: item.id });
    toast(`已回到 ${r.short || short} 那一刻`);
  } catch (e) { toast(e.message); }
}
async function switchSite(key) {
  if (switchingSite.value) return;
  const prev = state.value?.site?.key || 'deepseek';
  if (key === prev) return;
  switchingSite.value = true;
  toast(`正在切到 ${SITE_LABEL[key] || key}…`);
  try {
    const r = await api('/api/site', { key });
    toast(`已切到 ${r.site?.label || SITE_LABEL[key] || key}`);
  } catch (err) {
    toast(err.message);
  } finally {
    switchingSite.value = false;
  }
}
async function switchBrowser(name) {
  if (switchingBrowser.value) return;
  if (name === (state.value?.browser?.name || 'edge')) return;
  switchingBrowser.value = true;
  sendingBrowser.value = name;
  toast(`正在切到 ${BROWSER_LABEL[name] || name}…`);
  try {
    const r = await api('/api/browser', { name });
    toast(`已切到 ${BROWSER_LABEL[r.browser?.name] || name}`);
  } catch (err) {
    toast(err.message);
  } finally {
    switchingBrowser.value = false;
    sendingBrowser.value = '';
  }
}

// ---------- 审批 ----------
function respond(allow) {
  const p = pending.value;
  if (!p) return;
  const remember = allow && canRemember.value && approvalRemember.value;
  api('/api/respond', { id: p.id, allow, text: allow ? approvalText.value : '', remember })
    .catch((e) => toast(e.message));
}
function onAllow() { respond(true); }
function onDeny() { respond(false); }

// ---------- 时间线滚动 / 工具开关 ----------
function atBottom() {
  const el = scrollEl.value;
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}
function scrollToBottomIfPinned() {
  if (!pinned.value) return;
  requestAnimationFrame(() => {
    const el = scrollEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
}
function syncToBottom() {
  showToBottom.value = !pinned.value && timeline.value.length > 0;
}
function onScroll() {
  pinned.value = atBottom();
  syncToBottom();
}
function toBottom() {
  pinned.value = true;
  syncToBottom();
  const el = scrollEl.value;
  if (el) el.scrollTop = el.scrollHeight;
}
let resizeObserver = null;
watch(timelineIdsKey, () => {
  // 清空或换对话后重新跟到底部
  if (timeline.value.length < lastLen) pinned.value = true;
  lastLen = timeline.value.length;
  nextTick(() => {
    scrollToBottomIfPinned();
    syncToBottom();
  });
});
let lastLen = 0;

function toolOpen(item) {
  return toggles.has(item.id) ? toggles.get(item.id) : (item.status === 'running' || item.ok === false);
}
function setToolOpen(item, open) { toggles.set(item.id, open); }
function expandAll() { for (const t of tools.value) toggles.set(t.id, true); }
function collapseAll() { for (const t of tools.value) toggles.set(t.id, false); }

// 空状态问候
watch([() => timeline.value.length, ws], () => {
  const hasUser = timeline.value.some((x) => x.type === 'user');
  if (!hasUser && ws.value) {
    if (greetFor.value !== 'empty') { greeting.value = pickGreeting(); greetFor.value = 'empty'; }
  } else {
    greetFor.value = '';
  }
});

// ---------- 键盘 / 导航 ----------
function onGlobalKeydown(e) {
  if (e.key === 'Escape') {
    if (confirmState.open) { onConfirmCancel(); return; }
    if (pending.value) { respond(false); return; }
    if (document.body.classList.contains('drawer-open')) { drawerOpen.value = false; return; }
    return;
  }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && pending.value) {
    if (confirmState.open) return;
    e.preventDefault();
    onAllow();
  }
}

function openTab(next) {
  if (isNarrow.value) drawerOpen.value = true;
  tab.value = next;
}
function toggleMenu() {
  if (wide.value) {
    sideCollapsed.value = !sideCollapsed.value;
    try { localStorage.setItem('wa-side-hidden', sideCollapsed.value ? '1' : '0'); } catch { /* 隐私模式 */ }
  } else {
    drawerOpen.value = !drawerOpen.value;
  }
}

watch(tab, (t) => { document.body.dataset.tab = t === 'settings' ? 'settings' : 'workspace'; }, { immediate: true });
watch(sideCollapsed, (v) => document.body.classList.toggle('side-collapsed', v), { immediate: true });
watch(drawerOpen, (v) => document.body.classList.toggle('drawer-open', v), { immediate: true });
watch(isNarrow, (v) => { if (!v) drawerOpen.value = false; });

let clock = null;
function onWideChange(e) { wide.value = e.matches; }
onMounted(() => {
  try { sideCollapsed.value = localStorage.getItem('wa-side-hidden') === '1'; } catch { /* 隐私模式 */ }
  try { mascotHidden.value = localStorage.getItem('wa-mascot-hidden') === '1'; } catch { /* 隐私模式 */ }
  addEventListener('keydown', onGlobalKeydown);
  wideQuery.addEventListener('change', onWideChange);
  clock = setInterval(() => { now.value = Date.now(); }, 500);
  resizeObserver = new ResizeObserver(() => { if (pinned.value) scrollToBottomIfPinned(); });
  if (entriesEl.value) resizeObserver.observe(entriesEl.value);
  fetchState().then(applyState).catch(() => {});
  connect();
});
onBeforeUnmount(() => {
  clearInterval(clock);
  clearTimeout(toastTimer);
  clearTimeout(switchPoll);
  es?.close();
  resizeObserver?.disconnect();
  wideQuery.removeEventListener('change', onWideChange);
  removeEventListener('keydown', onGlobalKeydown);
});
const activityText = computed(() => state.value?.activity?.label || '处理中…');
const activitySeconds = computed(() => {
  const a = state.value?.activity;
  if (!a?.startedAt) return '';
  return `${Math.max(0, Math.round((now.value - a.startedAt) / 1000))}s`;
});
</script>

<template>
  <div class="app">
    <div v-if="drawerOpen" class="backdrop" @click="drawerOpen = false"></div>

    <!-- 图标轨 -->
    <aside class="rail" aria-label="主导航">
      <div class="rail-brand" title="Web Agent" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M9.5 9l3 3-3 3"/><path d="M14.5 15h1.5"/></svg>
      </div>
      <button class="rail-btn" type="button" title="新对话" aria-label="新对话" @click="newChat">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
      </button>
      <div class="rail-views" role="tablist" aria-label="侧栏视图" aria-orientation="vertical">
        <span class="rail-thumb" aria-hidden="true"></span>
        <button class="rail-btn" type="button" role="tab" :aria-selected="tab === 'workspace'" :aria-current="tab === 'workspace' ? 'page' : 'false'" title="工作区" aria-label="工作区" @click="openTab('workspace')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.2h9A1.5 1.5 0 0 1 21 9.7v8.8A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>
        </button>
        <button class="rail-btn" type="button" role="tab" :aria-selected="tab === 'settings'" :aria-current="tab === 'settings' ? 'page' : 'false'" title="运行设置" aria-label="运行设置" @click="openTab('settings')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 12h2M10 12h10M4 17h9M17 17h3"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="15" cy="17" r="2"/></svg>
        </button>
      </div>
      <div class="rail-spacer"></div>
      <button class="rail-btn" type="button" title="打开对话窗口" aria-label="打开对话窗口" @click="openChatWindow">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/></svg>
      </button>
    </aside>

    <!-- 侧栏 -->
    <aside class="side" id="side">
      <div class="side-inner">
        <div class="side-top">
          <div class="seg" role="tablist" aria-label="侧栏视图">
            <span class="seg-thumb" aria-hidden="true"></span>
            <button class="seg-btn" type="button" role="tab" :aria-selected="tab === 'workspace'" @click="openTab('workspace')">工作区</button>
            <button class="seg-btn" type="button" role="tab" :aria-selected="tab === 'settings'" @click="openTab('settings')">运行设置</button>
          </div>
        </div>

        <div class="side-scroll">
          <section v-show="tab === 'workspace'" class="pane" role="tabpanel">
            <div class="ws-card">
              <div class="ws-glyph" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.2h9A1.5 1.5 0 0 1 21 9.7v8.8A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>
              </div>
              <div class="ws-meta">
                <div class="ws-name">{{ ws ? baseName(ws) : '未选择' }}</div>
                <div class="ws-path">{{ ws || '先在中间选一个文件夹' }}</div>
                <button class="link-btn" type="button" :disabled="!ws" title="在系统文件管理器里打开当前工程目录" @click="openWorkspaceFolder">打开文件夹</button>
              </div>
            </div>
            <button class="nav-item primary" type="button" @click="newChat">新对话</button>
            <button class="nav-item" type="button" @click="openChatWindow">打开 {{ siteName }} 窗口</button>
            <button class="nav-item" type="button" @click="chooseWorkspace('')">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h3.6l1.9 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/></svg>
              <span>更换工程目录</span>
            </button>
            <div v-if="recents.length" class="ws-rec">
              <div class="side-label">最近工程</div>
              <button v-for="p in recents" :key="p" class="rec-btn" type="button" :title="p" @click="chooseWorkspace(p)">
                <span class="r-name">{{ baseName(p) }}</span>
                <span class="r-path">{{ p }}</span>
              </button>
            </div>
          </section>

          <section v-show="tab === 'settings'" class="pane" role="tabpanel">
            <div class="side-label">网页端与浏览器</div>
            <div class="field"><span>网页端</span>
              <BaseSelect :model-value="siteSelect" :options="SITE_OPTIONS" :title="siteTitle" :disabled="!state?.site?.canSwitch || busy || !!state?.browser?.switching || switchingSite" @update:model-value="switchSite" />
            </div>
            <div class="field"><span>浏览器</span>
              <BaseSelect :model-value="sendingBrowser || browserSelect" :options="BROWSER_OPTIONS" :title="browserTitle" :disabled="!state?.browser?.canSwitch || busy || !!state?.browser?.switching || switchingBrowser" @update:model-value="switchBrowser" />
            </div>

            <div class="side-label">资料</div>
            <div class="profile-row">
              <div class="profile-avatar">
                <img v-if="profile.avatar" :src="profile.avatar" alt="">
                <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8.4" r="3.6"/><path d="M4.8 20c1-3.7 4-5.4 7.2-5.4s6.2 1.7 7.2 5.4"/></svg>
              </div>
              <div class="profile-meta">
                <input ref="profileNameEl" v-model="profileDraftName" type="text" maxlength="24" placeholder="你的名字" title="在消息流里显示的名字" @change="commitProfileName" @keydown.enter.prevent="commitProfileName">
                <div class="profile-actions">
                  <button class="link-btn" type="button" @click="pickAvatar">更换头像</button>
                  <button v-if="profile.avatar" class="link-btn" type="button" @click="resetAvatar">恢复默认头像</button>
                </div>
                <input ref="avatarInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" hidden @change="onAvatarFile">
              </div>
            </div>

            <div class="side-label">提示词与安全</div>
            <div class="field"><span>提示词</span>
              <BaseSelect v-model="promptProfile" :options="PROMPT_OPTIONS" title="按哪种系统写命令：自动跟随本机，或手动指定 Windows / Linux" />
            </div>
            <div class="side-note">{{ envNote }}</div>
            <div class="row-toggle"><span>Git 快照</span><BaseSwitch v-model="gitEnabled" :title="gitTitle" /></div>
            <div class="row-toggle"><span>自动批准危险命令</span><BaseSwitch v-model="autoApprove" title="危险命令先停下来问，还是自动放行" /></div>
            <div class="field"><span>最大工具步数</span>
              <input ref="maxStepsEl" v-model.number="maxSteps" type="number" min="1" max="80" title="一轮任务最多执行多少步工具调用" @change="onMaxStepsChange">
            </div>
            <div class="row-toggle"><span>显示鲸鱼娘</span><BaseSwitch :model-value="!mascotHidden" title="显示或隐藏侧栏的鲸鱼娘；位置会记住" @update:model-value="(v) => { mascotHidden = !v; try { localStorage.setItem('wa-mascot-hidden', mascotHidden ? '1' : '0'); } catch {} }" /></div>
            <div class="settings-actions">
              <GithubButton />
            </div>
          </section>
        </div>
      </div>
    </aside>

    <!-- 主画布 -->
    <main class="main">
      <header class="topbar">
        <button class="icon-btn" type="button" title="收起或展开侧栏" aria-label="收起或展开侧栏" :aria-expanded="wide ? !sideCollapsed : drawerOpen" @click="toggleMenu">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
        </button>
        <div class="head-text">
          <h1 :title="ws || title">{{ title }}</h1>
          <div class="sub" :title="ws">{{ subtitle }}</div>
        </div>
        <span class="site-pill" :title="connText" :aria-label="`${siteLabel}：${connText}`">
          <span class="ambient" :class="pillClass"></span>
          <span>{{ siteLabel }}</span>
        </span>
        <button v-if="needFocus" class="btn quick" type="button" title="把网页端窗口切到前台" @click="openChatWindow">打开对话窗口</button>
        <div class="top-actions">
          <div v-if="hasTools" class="stats-btns">
            <button class="icon-btn sm" type="button" title="展开全部工具输出" aria-label="展开全部工具输出" @click="expandAll">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 9l5-5 5 5"/><path d="M7 15l5 5 5-5"/></svg>
            </button>
            <button class="icon-btn sm" type="button" title="收起全部工具输出" aria-label="收起全部工具输出" @click="collapseAll">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 5l5 5 5-5"/><path d="M7 19l5-5 5 5"/></svg>
            </button>
          </div>
          <div v-if="hasTools" class="head-stats">
            <span>{{ tools.length }} 个动作</span>
            <span>成功 <b>{{ okCount }}</b></span>
            <span v-if="badCount" class="bad">失败 <b>{{ badCount }}</b></span>
          </div>
          <button class="btn clear-btn" type="button" @click="clearTimeline">清空界面</button>
        </div>
      </header>

      <section class="stage">
        <div class="scroll-wrap">
          <div ref="scrollEl" class="scroll" @scroll.passive="onScroll">
            <div class="log" :class="{ 'is-empty': !showEntries }">
              <div ref="entriesEl" class="entries">
                <EntryItem
                  v-for="item in timeline"
                  :key="item.id"
                  :item="item"
                  :site-name="siteName"
                  :profile="profile"
                  :git-enabled="!!state?.git?.enabled"
                  :open="toolOpen(item)"
                  @toggle="(open) => setToolOpen(item, open)"
                  @restore="restoreTo"
                />
              </div>

              <section v-if="!ws" class="onboard">
                <h2>选一个工程文件夹</h2>
                <p>它读文件、改代码、跑命令都只在这个目录里。选完会记住，下次启动直接进来。</p>
                <button class="btn accent" type="button" @click="chooseWorkspace('')">选择文件夹…</button>
                <div v-if="recents.length" class="recent">
                  <div class="recent-label">最近用过</div>
                  <button v-for="p in recents" :key="p" class="recent-item" type="button" :title="p" @click="chooseWorkspace(p)">
                    <span>{{ baseName(p) }}</span>
                    <span class="mono">{{ p }}</span>
                    <span class="go">打开</span>
                  </button>
                </div>
              </section>

              <section v-if="ws && !timeline.some((x) => x.type === 'user')" class="start">
                <div class="start-orb" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M9.5 9l3 3-3 3"/><path d="M14.5 15h1.5"/></svg>
                </div>
                <p class="start-lead">{{ greeting }}</p>
              </section>
            </div>
          </div>
          <button v-if="showToBottom" class="to-bottom" type="button" title="回到底部" @click="toBottom">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M6 13l6 6 6-6"/></svg>
            回到底部
          </button>
        </div>

        <div class="dock">
          <div v-if="pending" class="approval" role="alertdialog" aria-live="assertive">
            <div class="approval-inner">
              <div class="a-head"><span class="dot warn"></span><span>{{ pending.title }}</span></div>
              <div v-if="pending.detail" class="a-detail">{{ pending.detail }}</div>
              <textarea v-if="isQuestion" ref="approvalTextEl" v-model="approvalText" placeholder="回答它的问题…"></textarea>
              <div class="a-actions">
                <span class="a-keys">{{ approvalKeys }}</span>
                <label v-if="canRemember" class="row-toggle remember">
                  <span>本次会话放行此类</span>
                  <BaseSwitch v-model="approvalRemember" title="本次会话放行此类危险命令" />
                </label>
                <button class="btn" type="button" :title="`${denyLabel}（Esc）`" @click="onDeny">{{ denyLabel }}</button>
                <button class="btn accent" type="button" :title="`${allowLabel}（Ctrl+Enter）`" @click="onAllow">{{ allowLabel }}</button>
              </div>
            </div>
          </div>

          <div class="composer-wrap">
            <div v-if="busy" class="activity">
              <span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
              <span class="a-text">{{ activityText }}</span>
              <span class="a-time">{{ activitySeconds }}</span>
            </div>
            <div class="composer">
              <textarea
                ref="inputEl"
                v-model="input"
                rows="1"
                :placeholder="ws ? '让 Web Agent 做点什么…' : '先在中间选一个工程文件夹'"
                :disabled="!ws"
                @keydown="onInputKeydown"
              ></textarea>
              <div class="composer-row">
                <div class="hint">{{ hintline }}</div>
                <div class="composer-keys" aria-hidden="true">
                  <kbd>Enter</kbd><span>发送</span><span class="sep">·</span><kbd>Shift</kbd><span>+</span><kbd>Enter</kbd><span>换行</span>
                </div>
                <button
                  class="send"
                  :class="{ stop: busy }"
                  type="button"
                  :aria-label="busy ? '停止当前任务' : '发送消息'"
                  :title="busy ? '停止当前任务（Esc 也可以拒绝审批，但不会停止任务）' : '发送（Enter）'"
                  :disabled="sendDisabled"
                  @click="onSendClick"
                >
                  <svg v-if="busy" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>
                  <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M6 11l6-6 6 6"/></svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>

  <Mascot :hidden="mascotHidden" />
  <ConfirmDialog
    :open="confirmState.open"
    :title="confirmState.title"
    :message="confirmState.message"
    :ok-text="confirmState.okText"
    :cancel-text="confirmState.cancelText"
    :danger="confirmState.danger"
    @confirm="onConfirmOk"
    @cancel="onConfirmCancel"
  />
  <div class="toast" :class="{ show: toastShow }" role="status" aria-live="polite">{{ toastText }}</div>
</template>
