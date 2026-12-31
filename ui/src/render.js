// 时间线渲染用的纯函数，不碰 DOM，便于单测。

export function fmtMs(ms) {
  if (ms == null || Number.isNaN(Number(ms))) return '';
  const n = Number(ms);
  if (n < 1000) return `${Math.max(0, Math.round(n))} ms`;
  return `${(n / 1000).toFixed(1)} s`;
}

export function safeToken(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'x';
}

export function argSummary(item) {
  if (!item || typeof item !== 'object') return '';
  if (item.name === 'shell') return String(item.bodyPreview || '').split('\n')[0].slice(0, 90);
  const a = item.args || {};
  return a.path || a.url || a.question || '';
}

export function applyDelta(items, delta) {
  if (delta?.reset) return (delta.items || []).slice();
  let next = (items || []).slice();
  for (const id of delta?.removed || []) next = next.filter((it) => it.id !== id);
  for (const it of delta?.items || []) next.push(it);
  for (const it of delta?.upsert || []) {
    const i = next.findIndex((x) => x.id === it.id);
    if (i >= 0) next[i] = it;
    else next.push(it);
  }
  return next;
}

const TOOL_LANGS = new Set(['tool', 'tools', 'shell', 'read', 'write', 'edit', 'list', 'fetch', 'ask', 'grep']);

export function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inline(s) {
  const parts = String(s).split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  let html = '';
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) html += `<code>${esc(part.slice(1, -1))}</code>`;
    else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) html += `<strong>${esc(part.slice(2, -2))}</strong>`;
    else html += esc(part);
  }
  return html;
}

function codeBlock(lang, code) {
  const label = lang || 'code';
  return `<div class="codeblock"><div class="codeblock-head"><span>${esc(label)}</span><span class="spacer"></span>`
    + `<button class="copy" type="button" data-copy="${esc(code)}">复制</button></div>`
    + `<pre>${esc(code)}</pre></div>`;
}

// 与旧实现一致：3 个以上反引号（或 ~~~）成对出现；工具调用块不展示；普通代码块保留可复制。
export function renderRich(text) {
  const src = String(text || '').replace(/\r\n/g, '\n');
  let html = '';
  const flush = (chunk) => {
    const clean = chunk.replace(/\n{3,}/g, '\n\n').trim();
    if (clean) html += `<div class="rich">${inline(clean)}</div>`;
  };
  const re = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\n`]*)\n([\s\S]*?)^ {0,3}\1[ \t]*$/gm;
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    flush(src.slice(last, m.index));
    const lang = String(m[2] || '').trim().toLowerCase();
    const raw = m[3].replace(/\n$/, '');
    const first = (raw.split('\n', 1)[0] || '').trim().split(/\s+/, 1)[0].toLowerCase();
    if (!(TOOL_LANGS.has(lang) || (!lang && TOOL_LANGS.has(first)))) html += codeBlock(lang, raw);
    last = re.lastIndex;
  }
  flush(src.slice(last));
  return html;
}
