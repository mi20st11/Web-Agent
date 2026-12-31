import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatSite, DeepSeekSite } from '../src/site.mjs';

/** 造一个够 pageContinue 用的假元素：矩形、class、文字、aria、父子关系。 */
function node({ cls = '', text = '', x = 0, y = 0, w = 0, h = 0, parent = null }) {
  const el = {
    className: cls,
    innerText: text,
    textContent: text,
    parent,
    getBoundingClientRect: () => ({ x, y, left: x, top: y, width: w, height: h }),
    getAttribute: (name) => (name === 'aria-label' ? null : name === 'aria-disabled' ? null : null),
    closest(sel) {
      const groups = sel.split(',').map((s) => s.trim()).filter((s) => s.startsWith('.'));
      for (let p = el; p; p = p.parent) {
        const cls = String(p.className || '').split(/\s+/);
        if (groups.some((g) => g.slice(1).split('.').every((c) => cls.includes(c)))) return p;
      }
      return null;
    },
    getClientRects: () => [{ width: 10, height: 10 }],
    querySelector: () => null,
    querySelectorAll: () => [],
    contains(other) {
      for (let p = other; p; p = p.parent) if (p === el) return true;
      return false;
    },
  };
  return el;
}

/** 在假 document 上跑真实的 pageContinue：DeepSeek 的按钮是 div.ds-button，没有 role。 */
function runContinue({ buttons = [], marks = [] } = {}) {
  const site = new DeepSeekSite({ evaluate: async () => null, send: async () => ({}) });
  globalThis.document = {
    querySelectorAll(sel) {
      if (String(sel).includes('markdown')) return marks;
      return buttons;
    },
  };
  globalThis.getComputedStyle = () => ({ visibility: 'visible', display: 'block' });
  try {
    return site.pages.continue();
  } finally {
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
}

test('认得出 DeepSeek 的 div.ds-button「继续生成」（没有 role=button，点最外层）', () => {
  const outer = node({ cls: 'ds-button ds-button--outlinedNeutral ds-button--capsule', text: '继续生成', x: 916, y: 465, w: 96, h: 32 });
  const bg = node({ cls: 'ds-button__background', x: 916, y: 465, w: 96, h: 32, parent: outer });
  const content = node({ cls: 'ds-button__content', text: '继续生成', x: 942, y: 470, w: 56, h: 22, parent: outer });
  const other = node({ cls: 'ds-button ds-button--outlinedNeutral', text: '重新生成', x: 700, y: 465, w: 84, h: 32 });
  assert.deepEqual(runContinue({ buttons: [bg, content, other, outer] }), { ok: true, x: 964, y: 481 });
});

test('只认最后一条回答下面的按钮，历史消息里的旧「继续生成」不点', () => {
  const lastMsg = node({ cls: 'ds-markdown ds-assistant-message-main-content', x: 20, y: 300, w: 700, h: 200 });
  const stale = node({ cls: 'ds-button ds-button--outlinedNeutral', text: '继续生成', x: 900, y: 120, w: 84, h: 32 });
  const fresh = node({ cls: 'ds-button ds-button--outlinedNeutral', text: '继续生成', x: 900, y: 520, w: 84, h: 32 });
  assert.deepEqual(runContinue({ buttons: [stale, fresh], marks: [lastMsg] }), { ok: true, x: 942, y: 536 });
});

test('「停止生成」「重新生成」都不算，禁用态也不点', () => {
  assert.equal(runContinue({ buttons: [node({ cls: 'ds-button', text: '停止生成', x: 1, y: 1, w: 84, h: 32 })] }).ok, false);
  assert.equal(runContinue({ buttons: [node({ cls: 'ds-button', text: '重新生成', x: 1, y: 1, w: 84, h: 32 })] }).ok, false);
  assert.equal(runContinue({ buttons: [node({ cls: 'ds-button ds-button--disabled', text: '继续生成', x: 1, y: 1, w: 84, h: 32 })] }).ok, false);
});

function fakeCdp(button) {
  const sent = [];
  return {
    sent,
    async evaluate(source) {
      // clickContinue 会把 site.pages.continue 的源码拼进去；用标记认出来
      if (source.includes('__CONT__')) return button;
      return null;
    },
    async send(method, params) {
      sent.push({ method, params });
      return {};
    },
  };
}

const site = (cdp, pages) => {
  const s = new ChatSite(cdp, { name: '测试' });
  s.pages = pages;
  return s;
};

test('找不到继续按钮时返回 false，也不发鼠标事件', async () => {
  const cdp = fakeCdp({ ok: false });
  const s = site(cdp, { continue: function pageContinue() { /* __CONT__ */ } });
  assert.equal(await s.clickContinue(), false);
  assert.equal(cdp.sent.length, 0);
});

test('找到按钮就用真实鼠标点它的中心', async () => {
  const cdp = fakeCdp({ ok: true, x: 120, y: 240 });
  const s = site(cdp, { continue: function pageContinue() { /* __CONT__ */ } });
  assert.equal(await s.clickContinue(), true);
  const kinds = cdp.sent.map((e) => e.method);
  assert.deepEqual(kinds, [
    'Input.dispatchMouseEvent',
    'Input.dispatchMouseEvent',
    'Input.dispatchMouseEvent',
  ]);
  const pressed = cdp.sent[1].params;
  assert.equal(pressed.type, 'mousePressed');
  assert.equal(pressed.x, 120);
  assert.equal(pressed.y, 240);
  assert.equal(cdp.sent[2].params.type, 'mouseReleased');
});

test('站点没实现 continue 时安静跳过（Gemini 没有这个按钮）', async () => {
  const cdp = fakeCdp({ ok: true, x: 1, y: 2 });
  const s = site(cdp, { probe: function pageProbe() {} });
  assert.equal(await s.clickContinue(), false);
  assert.equal(cdp.sent.length, 0);
});

test('页面求值抛错时当作没找到，不中断整轮回答', async () => {
  const cdp = {
    sent: [],
    async evaluate() { throw new Error('CDP 连接已关闭'); },
    async send() { throw new Error('不该走到这里'); },
  };
  const s = site(cdp, { continue: function pageContinue() { /* __CONT__ */ } });
  assert.equal(await s.clickContinue(), false);
});

test('waitAccepted：排队超时后用户消息已出现（messageCount 增加）也算发出去了', async () => {
  let calls = 0;
  const cdp = {
    async evaluate() {
      calls += 1;
      return { streaming: false, messageCount: 3, answerCount: 0, url: 'https://chat.deepseek.com/' };
    },
    async send() { return {}; },
  };
  const s = new ChatSite(cdp, { name: '测试' });
  s.pages = { probe: function pageProbe() { /* __PROBE__ */ } };
  const before = { streaming: false, messageCount: 2, answerCount: 0, url: 'https://chat.deepseek.com/' };
  assert.equal(await s.waitAccepted(before, 1_500), true);
  assert.equal(calls, 1);
});

test('waitAccepted：用户消息不算回答（answerCount 未增时继续等待，不误判）', async () => {
  let calls = 0;
  const cdp = {
    async evaluate() {
      calls += 1;
      return { streaming: false, messageCount: 2, answerCount: 0, url: 'https://chat.deepseek.com/' };
    },
    async send() { return {}; },
  };
  const s = new ChatSite(cdp, { name: '测试' });
  s.pages = { probe: function pageProbe() { /* __PROBE__ */ } };
  const before = { streaming: false, messageCount: 2, answerCount: 0, url: 'https://chat.deepseek.com/' };
  assert.equal(await s.waitAccepted(before, 300), false);
  assert.ok(calls >= 2);
});

test('pageProbe / pageExtract 只取助手正文，排除用户消息的 .ds-markdown；completionBar 反映完成态', async () => {
  const mk = ({ cls = '', text = '', parent = null, top = 0, bottom = 10 }) => {
    const el = {
      className: cls, innerText: text, textContent: text, parentElement: parent, tagName: 'DIV',
      getClientRects: () => [{}],
      getBoundingClientRect: () => ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top }),
      getAttribute: (n) => (n === 'aria-label' ? null : null),
      querySelector: () => null,
      appendChild() {},
      remove() {},
      style: {},
      cloneNode() {
        return { innerText: text, textContent: text, querySelectorAll: () => [], style: {} };
      },
      contains(other) { for (let p = other; p; p = p.parentElement) if (p === el) return true; return false; },
      closest(sel) {
        if (sel.includes('think-content')) return null;
        const userSel = sel.includes('.ds-message.user') || sel.includes('.ds-collapsible-text');
        for (let p = el; p; p = p.parentElement) {
          if (userSel && /(^|\s)user(\s|$)/.test(String(p.className || ''))) return p;
          if (!userSel && String(p.className || '').includes(sel.replace(/^\./, ''))) return p;
        }
        return null;
      },
    };
    return el;
  };
  const editor = mk({ cls: 'editor', text: '' }); editor.tagName = 'TEXTAREA'; editor.value = '';
  const userWrap = mk({ cls: 'ds-message user', top: 0, bottom: 40 });
  const userMd = mk({ cls: 'ds-markdown', text: 'USER-SECRET-PROMPT', parent: userWrap, top: 5, bottom: 30 });
  const asstWrap = mk({ cls: 'ds-message', top: 60, bottom: 200 });
  const asstMd = mk({ cls: 'ds-markdown ds-assistant-message-main-content', text: '助手最终回答', parent: asstWrap, top: 70, bottom: 190 });
  const copyBtn = mk({ cls: 'ds-icon-button', text: '复制', top: 210, bottom: 240 });
  const all = [userWrap, userMd, asstWrap, asstMd];
  const nodes = {
    '.ds-markdown, [class*="markdown"]': [userMd, asstMd],
    '[role="button"], button, .ds-button, [class*="ds-button--"], [class*="ds-icon-button"]': [copyBtn],
    '.ds-message': [userWrap, asstWrap],
  };
  globalThis.document = {
    title: 'DeepSeek',
    querySelector(sel) { return sel === 'textarea#chat-input' ? editor : null; },
    querySelectorAll(sel) {
      if (nodes[sel]) return nodes[sel];
      if (sel === '[role="button"]') return [];
      return [];
    },
    createElement: () => mk({}),
    body: { appendChild() {} },
  };
  globalThis.location = { href: 'https://chat.deepseek.com/', pathname: '/' };
  globalThis.window = { localStorage: { getItem: () => null } };
  const site = new DeepSeekSite({ evaluate: async () => null, send: async () => ({}) });
  try {
    const p = site.pages.probe();
    assert.equal(p.answerCount, 1);
    assert.equal(p.hasAnswer, true);
    assert.match(p.answerHead, /助手最终回答/);
    assert.equal(p.completionBar, true);
    const ex = site.pages.extract();
    assert.equal(ex.ok, true);
    assert.match(ex.text, /助手最终回答/);
    assert.doesNotMatch(ex.text, /USER-SECRET-PROMPT/);
  } finally {
    delete globalThis.document;
    delete globalThis.location;
    delete globalThis.window;
  }
});

test('pageContinue 以最后一条助手回答为基准，不受用户消息的 markdown 干扰', async () => {
  // 用户刚发完消息、回答还没出现时：页面最后是用户气泡（位于旧回答下方）。
  // 旧回答下面留着的继续按钮在用户气泡之上；若把用户气泡当基准，lastTop 会被抬到气泡顶部，
  // 按钮就被误判成“不在最后一条回答下面”而点不到。
  const userWrap = node({ cls: 'ds-message user', text: '新问题', x: 0, y: 700, w: 800, h: 80 });
  const userMd = node({ cls: 'ds-markdown', text: '新问题', x: 20, y: 705, w: 700, h: 60, parent: userWrap });
  const oldAsst = node({ cls: 'ds-markdown', text: '旧回答', x: 20, y: 80, w: 700, h: 120 });
  const btn = node({ cls: 'ds-button', text: '继续生成', x: 900, y: 230, w: 96, h: 32 });
  const r = runContinue({ buttons: [btn], marks: [oldAsst, userMd] });
  assert.deepEqual(r, { ok: true, x: 948, y: 246 });
});

test('pageContinue 识别用户消息后，新回答下面的按钮仍然能点到', async () => {
  const userWrap = node({ cls: 'ds-message user', text: '新问题', x: 0, y: 300, w: 800, h: 80 });
  const userMd = node({ cls: 'ds-markdown', text: '新问题', x: 20, y: 305, w: 700, h: 60, parent: userWrap });
  const asst = node({ cls: 'ds-markdown', text: '新回答', x: 20, y: 500, w: 700, h: 200 });
  const btn = node({ cls: 'ds-button', text: '继续生成', x: 916, y: 465, w: 96, h: 32 });
  const r = runContinue({ buttons: [btn], marks: [userMd, asst] });
  // 按钮 top 465 < 回答 top 500-4，原有阈值把它排除；按钮在回答底部之外。
  assert.deepEqual(r, { ok: false });
  const btnBelow = node({ cls: 'ds-button', text: '继续生成', x: 916, y: 710, w: 96, h: 32 });
  const r2 = runContinue({ buttons: [btnBelow], marks: [userMd, asst] });
  assert.deepEqual(r2, { ok: true, x: 964, y: 726 });
});

test('pageContinue 也排除 .ds-collapsible-text 里包着的用户 markdown（真实站点结构）', async () => {
  const userWrap = node({ cls: 'ds-collapsible-text', text: '我的问题', x: 0, y: 600, w: 800, h: 80 });
  const inner = node({ cls: 'ds-markdown', text: '我的问题', x: 20, y: 605, w: 700, h: 60, parent: userWrap });
  const asst = node({ cls: 'ds-markdown', text: '旧回答', x: 20, y: 80, w: 700, h: 200 });
  const staleBtn = node({ cls: 'ds-button', text: '继续生成', x: 900, y: 300, w: 96, h: 32 });
  // 用户 markdown 被识别后排除，基准是旧回答（top 80）；按钮在旧回答下面、用户气泡上方，仍归旧回答。
  const r = runContinue({ buttons: [staleBtn], marks: [asst, inner] });
  assert.deepEqual(r, { ok: true, x: 948, y: 316 });
  const above = node({ cls: 'ds-button', text: '继续生成', x: 900, y: 40, w: 96, h: 32 });
  assert.deepEqual(runContinue({ buttons: [above], marks: [asst, inner] }), { ok: false });
});


test('pageProbe：思考阶段自动停住（新消息无正文、标了已停止）能识别', async () => {
  const mk = ({ cls = '', text = '', parent = null, top = 0, bottom = 10 }) => {
    const el = {
      className: cls, innerText: text, textContent: text, parentElement: parent, tagName: 'DIV',
      getClientRects: () => [{}],
      getBoundingClientRect: () => ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top }),
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      style: {},
      closest() { return null; },
      contains(other) { for (let p = other; p; p = p.parentElement) if (p === el) return true; return false; },
    };
    return el;
  };
  const wrap = mk({ cls: 'ds-message', top: 60, bottom: 200 });
  const stopped = mk({ cls: 'ds-status', text: '已停止', parent: wrap, top: 80, bottom: 100 });
  wrap.querySelectorAll = () => [stopped];
  wrap.querySelector = () => null;
  const copyBtn = mk({ cls: 'ds-icon-button', text: '复制', top: 150, bottom: 170 });
  const editor = mk({ cls: 'editor', text: '' }); editor.tagName = 'TEXTAREA'; editor.value = '';
  globalThis.document = {
    title: 'DeepSeek',
    querySelector(sel) { return sel === 'textarea#chat-input' ? editor : null; },
    querySelectorAll(sel) {
      if (sel === '.ds-message') return [wrap];
      if (sel === '.ds-markdown, [class*="markdown"]') return [];
      if (sel.includes('ds-icon-button')) return [copyBtn];
      return [];
    },
  };
  globalThis.location = { href: 'https://chat.deepseek.com/', pathname: '/' };
  globalThis.window = { localStorage: { getItem: () => null } };
  const site = new DeepSeekSite({ evaluate: async () => null, send: async () => ({}) });
  try {
    const p = site.pages.probe();
    assert.equal(p.hasAnswer, false);
    assert.equal(p.stoppedInTurn, true);
    assert.equal(p.latestHasActionBar, true);
  } finally {
    delete globalThis.document; delete globalThis.location; delete globalThis.window;
  }
});

test('ask：新消息已出现但没有正文且标了已停止，不再干等超时，抛 AUTO_STOPPED', async () => {
  let probes = 0;
  const cdp = {
    async evaluate(src) {
      if (src.includes('__PROBE__')) {
        probes += 1;
        return {
          streaming: false, messageCount: 2, answerCount: 1, hasAnswer: false, answerLen: 0,
          stoppedInTurn: true, latestHasActionBar: true, continueAvailable: false,
          signedOut: false, url: 'https://chat.deepseek.com/',
        };
      }
      return null;
    },
    async send() { return {}; },
  };
  const s = new ChatSite(cdp, { name: '测试', timeoutMs: 20_000 });
  s.pages = { probe: function pageProbe() { /* __PROBE__ */ } };
  s.autoStopIdleMs = 200;
  s.ensureReady = async () => ({ streaming: false, messageCount: 1, answerCount: 0, url: 'https://chat.deepseek.com/' });
  s.fill = async () => {};
  s.pressEnter = async () => {};
  const t0 = Date.now();
  await assert.rejects(() => s.ask('问题'), (err) => err.code === 'AUTO_STOPPED' && err.stopped === true);
  assert.ok(Date.now() - t0 < 5_000, '应远早于 20s 超时抛出');
  assert.ok(probes >= 2);
});
