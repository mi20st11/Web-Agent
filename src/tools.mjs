// 工具层。协议：代码块第一行是工具名，可跟一行 JSON 参数，其余是 body。
// 每个工具只做一件事，返回给人看的纯文本。

import fsp from 'node:fs/promises';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { Worker } from 'node:worker_threads';
import { runShell } from './exec.mjs';

export const TOOL_NAMES = ['shell', 'read', 'write', 'edit', 'list', 'grep', 'fetch', 'ask'];

export const TOOL_HELP = {
  shell: 'shell {"timeout":120}\n<要执行的命令>',
  read: 'read {"path":"src/a.js","offset":1,"limit":200}',
  write: 'write {"path":"src/a.js"}\n<完整文件内容>',
  edit: 'edit {"path":"src/a.js"}\n<<<<<<< SEARCH\n原文\n=======\n新文\n>>>>>>> REPLACE',
  list: 'list {"path":".","depth":2}',
  grep: 'grep {"pattern":"foo","path":"src","glob":"*.js"}',
  fetch: 'fetch {"url":"https://example.com"}',
  ask: 'ask\n<要问用户的问题>',
};

const SKIP_DIRS = new Set(['.git', 'node_modules', '.web-agent', 'dist', 'build', '.next', 'target']);

export class ToolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ToolError';
  }
}

export function capOutput(text, limit = 8000) {
  const s = String(text ?? '');
  if (s.length <= limit) return s;
  const head = s.slice(0, limit - 1500);
  const tail = s.slice(-1200);
  return `${head}\n\n…（中间省略 ${s.length - head.length - tail.length} 字符）…\n\n${tail}`;
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function htmlToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      // 非法码点（代理区/超过 Unicode 上限）会让 String.fromCodePoint 抛 RangeError
      if (!Number.isInteger(code) || code < 0 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) return '�';
      return String.fromCodePoint(code);
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseEditBlocks(body) {
  const blocks = [];
  const re = /<{7} SEARCH\r?\n([\s\S]*?)\r?\n={7}\r?\n([\s\S]*?)\r?\n>{7} REPLACE/g;
  let m;
  while ((m = re.exec(body))) blocks.push({ search: m[1], replace: m[2] });
  return blocks;
}

export function applyEdits(original, blocks) {
  let text = original;
  const applied = [];
  for (const { search, replace: rawReplace } of blocks) {
    if (!search) throw new ToolError('edit 的 SEARCH 段不能为空');
    let replace = rawReplace;
    let hay = text;
    let needle = search;
    if (!hay.includes(needle)) {
      // 模型看到的换行可能被规范化过，两种行尾都试一次
      const crlf = hay.includes('\r\n');
      const alt = crlf
        ? search.replace(/\r?\n/g, '\r\n')
        : search.replace(/\r\n/g, '\n');
      if (!hay.includes(alt)) {
        throw new ToolError(`找不到要替换的原文（逐字匹配失败）：\n${search.slice(0, 160)}`);
      }
      needle = alt;
      // 替换文本跟着文件行尾走，别把 LF 混进 CRLF 文件
      replace = crlf ? replace.replace(/\r?\n/g, '\r\n') : replace.replace(/\r\n/g, '\n');
    }
    const first = text.indexOf(needle);
    if (text.indexOf(needle, first + 1) !== -1) {
      throw new ToolError('SEARCH 段在文件里出现了不止一次，请多带几行上下文让它唯一。');
    }
    text = text.slice(0, first) + replace + text.slice(first + needle.length);
    applied.push(search.split('\n')[0].slice(0, 60));
  }
  return { text, applied };
}

/** 公网请求不该碰到的地址：回环、私网、链路本地、保留/组播段。 */
function ipv4Blocked(a, b, c) {
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && c === 0)        // 192.0.0.0/24 IETF 协议分配
    || (a === 192 && b === 0 && c === 2)        // TEST-NET-1
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))    // 基准测试网 198.18.0.0/15
    || (a === 198 && b === 51 && c === 100)     // TEST-NET-2
    || (a === 203 && b === 0 && c === 113)      // TEST-NET-3
    || a >= 224;                                 // 组播 224/4 + 保留 240/4 + 广播
}

function ipv6Bytes(raw) {
  let s = String(raw).trim().replace(/^\[|\]$/g, '').toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  // 末尾内嵌 IPv4（::ffff:1.2.3.4 / 2001:db8::1.2.3.4）先换成两个 hextet
  const v4 = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const oct = v4[2].split('.').map(Number);
    if (oct.length !== 4 || oct.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    s = `${v4[1]}${((oct[0] << 8) | oct[1]).toString(16)}:${((oct[2] << 8) | oct[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  let groups;
  if (halves.length === 2) {
    const fill = 8 - head.length - tail.length;
    if (fill < 1) return null;
    groups = [...head, ...Array(fill).fill('0'), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i += 1) {
    if (!/^[0-9a-f]{1,4}$/.test(groups[i])) return null;
    const n = parseInt(groups[i], 16);
    bytes[i * 2] = n >> 8;
    bytes[i * 2 + 1] = n & 255;
  }
  return bytes;
}

export function isBlockedIp(raw) {
  const ip = String(raw || '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (net.isIPv4(ip)) {
    const oct = ip.split('.').map(Number);
    return ipv4Blocked(oct[0], oct[1], oct[2]);
  }
  // 不是合法 IPv4/IPv6 一律拒绝：解析失败不能当成公网地址放行
  const b = ipv6Bytes(ip);
  if (!b) return true;
  const zeroPrefix = (n) => {
    for (let i = 0; i < n; i += 1) if (b[i] !== 0) return false;
    return true;
  };
  // :: 未指定 / ::1 回环
  if (zeroPrefix(15) && (b[15] === 0 || b[15] === 1)) return true;
  // ::/96（IPv4 兼容地址，已废弃）与 IPv4 转换形式
  if (zeroPrefix(12)) return true;
  if (zeroPrefix(8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) return true;
  // ::ffff:0:0/96 IPv4 映射：按 IPv4 规则判
  if (zeroPrefix(10) && b[10] === 0xff && b[11] === 0xff) {
    return ipv4Blocked(b[12], b[13], b[14]);
  }
  const g0 = (b[0] << 8) | b[1];
  const g1 = (b[2] << 8) | b[3];
  // 64:ff9b::/96（NAT64）与 64:ff9b:1::/48（本地 NAT64）：能映射到任意 IPv4（含内网），整段拒绝
  if (g0 === 0x0064 && g1 === 0xff9b) return true;
  // 100::/64 丢弃前缀（g0/g1 已含前 4 字节，再校验 b[4]..b[7]）
  if (g0 === 0x0100 && g1 === 0 && b[4] === 0 && b[5] === 0 && b[6] === 0 && b[7] === 0) return true;
  // 2001:db8::/32 文档、2001::/23 IETF 特殊用途（含 Teredo / ORCHID 等）、2002::/16 6to4（内嵌 IPv4）
  if (g0 === 0x2001 && (g1 < 0x0200 || g1 === 0x0db8)) return true;
  if (g0 === 0x2002) return true;
  // fc00::/7 唯一本地（含旧 fec0::/10 站点本地）、fe80::/10 链路本地、ff00::/8 组播
  if ((b[0] & 0xfe) === 0xfc) return true;
  if (b[0] === 0xfe && (b[1] & 0xc0) !== 0) return true;
  if (b[0] === 0xff) return true;
  return false;
}

/**
 * 解析 URL 的主机并校验全部解析结果都是公网地址。
 * 返回校验通过的 IP 列表，调用方必须直连这些 IP（见 requestPinned），不能再按域名解析一次：
 * 否则两次解析之间 DNS 可以换成内网地址（DNS Rebinding / TOCTOU SSRF）。
 */
export async function resolvePublicAddresses(url) {
  const parsed = url instanceof URL ? url : new URL(String(url));
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new ToolError('URL 缺少主机名');
  let addresses;
  if (net.isIP(host)) {
    addresses = [{ address: host }];
  } else {
    try {
      addresses = await dns.lookup(host, { all: true, verbatim: true });
    } catch (err) {
      throw new ToolError(`无法解析主机 ${host}：${err.message}`);
    }
  }
  if (!addresses.length) throw new ToolError(`无法解析主机 ${host}`);
  if (addresses.some((a) => isBlockedIp(a.address))) {
    throw new ToolError(`拒绝访问内网/本机地址：${host}`);
  }
  return addresses.map((a) => String(a.address));
}

/**
 * 向已经校验过的 IP 发 HTTP(S) 请求：TCP 连 IP 字面量（不走 DNS），
 * Host 头与 TLS SNI/证书校验仍用原域名。返回 Node 的 IncomingMessage。
 */
export function requestPinned(parsed, addresses, { signal = null, headers = {}, method = 'GET' } = {}) {
  const url = parsed instanceof URL ? parsed : new URL(String(parsed));
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const address = String(addresses?.[0] || '');
  if (!address || isBlockedIp(address)) {
    return Promise.reject(new ToolError(`拒绝访问内网/本机地址：${host}`));
  }
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  const options = {
    protocol: url.protocol,
    hostname: address,   // IP 字面量：net.connect 不会再解析域名
    port,
    path: `${url.pathname}${url.search}`,
    method,
    agent: false,
    headers: { host: url.host, ...headers },
  };
  // 证书域名校验和 SNI 用原域名；URL 本身就是 IP 时不设 SNI
  if (url.protocol === 'https:' && !net.isIP(host)) options.servername = host;
  const mod = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(options, resolve);
    req.on('error', reject);
    if (signal) {
      const onAbort = () => req.destroy(new ToolError('fetch 已中止'));
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
      req.once('close', () => signal.removeEventListener('abort', onAbort));
    }
    req.end();
  });
}

/** 读响应体时按字节截断，别让一个超大响应把内存吃光。 */
export async function readCappedBody(res, limit = 2 * 1024 * 1024) {
  const out = [];
  let total = 0;
  let truncated = false;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.length > limit) {
        const room = limit - total;
        if (room > 0) out.push(value.subarray(0, room));
        total = limit;
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      out.push(value);
      total += value.length;
    }
  } else if (res && typeof res.on === 'function') {
    // Node http.IncomingMessage：异步迭代读取，超限时销毁连接停止下载
    try {
      for await (const chunk of res) {
        const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (total + value.length > limit) {
          const room = limit - total;
          if (room > 0) out.push(value.subarray(0, room));
          total = limit;
          truncated = true;
          res.destroy();
          break;
        }
        out.push(value);
        total += value.length;
      }
    } catch (err) {
      if (!truncated) throw err;
    }
  }
  return { text: Buffer.concat(out, total).toString('utf8'), bytes: total, truncated };
}

export function matchGlob(pattern, text) {
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) { p += 1; t += 1; }
    else if (p < pattern.length && pattern[p] === '*') { star = p; mark = t; p += 1; }
    else if (star !== -1) { p = star + 1; mark += 1; t = mark; }
    else return false;
  }
  while (p < pattern.length && pattern[p] === '*') p += 1;
  return p === pattern.length;
}

const GREP_BUDGET_MS = 15_000;
const GREP_BUDGET_ERROR = `grep 超过 15 秒预算，已中止；请缩小 path 或换更具体的 pattern`;

/**
 * 把候选行放进独立 worker 线程测正则：灾难性回溯只会卡住这个线程，
 * 主线程超时/收到停止信号后直接 terminate() 把它杀掉（V8 会强制终止）。
 */
function createGrepRunner(pattern, { deadline, signal }) {
  const worker = new Worker(new URL('./grep-worker.mjs', import.meta.url), { workerData: { pattern } });
  let seq = 0;
  const pending = new Map();
  let dead = null;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  ready.catch(() => {}); // 提前中止时由 test() 的 await 处理
  const kill = (err) => {
    if (dead) return;
    dead = err;
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(err); }
    pending.clear();
    if (signal) signal.removeEventListener('abort', onAbort);
    worker.terminate().catch(() => {});
    rejectReady(err);
  };
  const onAbort = () => kill(new ToolError('grep 已停止'));
  worker.on('message', (m) => {
    if (m.error) { kill(new ToolError(`正则有误：${m.error}`)); return; }
    if (m.ready) { resolveReady(); return; }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    p.resolve(m.hits);
  });
  worker.on('error', (err) => kill(new ToolError(`grep 执行出错：${err.message || err}`)));
  worker.on('exit', (code) => { if (!dead && code) kill(new ToolError(`grep 线程异常退出（${code}）`)); });
  if (signal) {
    if (signal.aborted) kill(new ToolError('grep 已停止'));
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    ready,
    async test(lines) {
      await ready;
      if (dead) throw dead;
      const remain = deadline - Date.now();
      if (remain <= 0) { kill(new ToolError(GREP_BUDGET_ERROR)); throw dead; }
      const id = ++seq;
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => kill(new ToolError(GREP_BUDGET_ERROR)), remain);
        pending.set(id, { resolve, reject, timer });
        worker.postMessage({ id, lines });
      });
    },
    dispose() {
      if (!dead) dead = new Error('grep 结束');
      if (signal) signal.removeEventListener('abort', onAbort);
      worker.terminate().catch(() => {});
    },
  };
}

/**
 * @param {object} opts
 * @param {string} opts.workspace
 * @param {ReturnType<import('./policy.mjs').createPolicy>} opts.policy
 * @param {(q:string)=>Promise<string>} [opts.askUser]
 * @param {import('./site.mjs').DeepSeekSite} [opts.site]
 */
export function createTools({ workspace, policy, askUser, site }) {
  const tools = {
    async shell({ args, body, signal }) {
      const command = (body ?? '').trim();
      if (!command) throw new ToolError('shell 的 body 是空命令');
      const timeoutSec = Number(args.timeout) > 0 ? Number(args.timeout) : 120;
      const r = await runShell(command, {
        cwd: workspace,
        timeoutMs: Math.min(timeoutSec, 600) * 1000,
        signal,
      });
      const parts = [];
      if (r.stdout.trim()) parts.push(r.stdout.trimEnd());
      if (r.stderr.trim()) parts.push(`[stderr]\n${r.stderr.trimEnd()}`);
      if (r.timedOut) parts.push(`[超时] 命令超过 ${timeoutSec} 秒，已终止`);
      if (r.aborted) parts.push('[已停止] 用户停止了这条命令');
      if (r.code !== 0 && r.code != null) parts.push(`[退出码 ${r.code}]`);
      return {
        output: parts.join('\n\n') || '(命令没有输出)',
        meta: { exitCode: r.code, ms: r.ms },
        ok: r.code === 0 && !r.timedOut && !r.aborted,
      };
    },

    async read({ args }) {
      const abs = (policy.resolveRead || policy.resolveInside)(args.path);
      const st = await fsp.stat(abs).catch(() => null);
      if (!st) throw new ToolError(`文件不存在：${args.path}`);
      if (!st.isFile()) throw new ToolError(`不是文件：${args.path}`);
      if (st.size > 2 * 1024 * 1024) throw new ToolError(`文件太大（${fmtBytes(st.size)}），用 shell 分段读`);
      const raw = await fsp.readFile(abs, 'utf8');
      if (raw.includes('\u0000')) throw new ToolError('看起来是二进制文件');
      const lines = raw.split(/\r?\n/);
      const offset = Math.max(1, Number(args.offset) || 1);
      const limit = Math.min(2000, Math.max(1, Number(args.limit) || 400));
      const slice = lines.slice(offset - 1, offset - 1 + limit);
      const rel = policy.displayPath ? policy.displayPath(abs) : policy.relative(abs);
      const head = `--- ${rel}（第 ${offset}-${Math.min(lines.length, offset - 1 + slice.length)} 行，共 ${lines.length} 行）---`;
      const tail = offset - 1 + slice.length < lines.length
        ? `\n…（还有 ${lines.length - offset + 1 - slice.length} 行，用 offset=${offset + slice.length} 继续）`
        : '';
      return { output: `${head}\n${slice.join('\n')}${tail}`, meta: { bytes: st.size, lines: lines.length } };
    },

    async write({ args, body }) {
      const abs = policy.resolveInside(args.path);
      const st = await fsp.stat(abs).catch(() => null);
      if (st?.isDirectory()) throw new ToolError('目标是目录，不能 write');
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      const content = body ?? '';
      await fsp.writeFile(abs, content, 'utf8');
      const rel = policy.relative(abs);
      return {
        output: `已写入 ${rel}（${fmtBytes(Buffer.byteLength(content))}）`,
        meta: { bytes: Buffer.byteLength(content), existed: Boolean(st) },
      };
    },

    async edit({ args, body }) {
      const abs = policy.resolveInside(args.path);
      const original = await fsp.readFile(abs, 'utf8').catch(() => null);
      if (original == null) throw new ToolError(`文件不存在：${args.path}`);
      const blocks = parseEditBlocks(body ?? '');
      if (!blocks.length) {
        throw new ToolError('edit 里没有找到 <<<<<<< SEARCH / ======= / >>>>>>> REPLACE 段落');
      }
      const { text, applied } = applyEdits(original, blocks);
      if (text === original) throw new ToolError('替换前后内容一样，什么都没改');
      await fsp.writeFile(abs, text, 'utf8');
      return {
        output: `已修改 ${policy.relative(abs)}（${applied.length} 处）`,
        meta: { edits: applied.length },
      };
    },

    async list({ args }) {
      const abs = (policy.resolveRead || policy.resolveInside)(args.path ?? '.', { allowRoot: true });
      const depth = Math.min(5, Math.max(1, Number(args.depth) || 2));
      const out = [];
      let total = 0;
      async function walk(dir, level) {
        if (total >= 400) return;
        const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
        entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
        for (const e of entries) {
          if (total >= 400) return;
          if (SKIP_DIRS.has(e.name)) continue;
          const full = path.join(dir, e.name);
          const rel = (policy.displayPath ? policy.displayPath(full) : path.relative(workspace, full))
            .split(path.sep).join('/');
          if (e.isDirectory()) {
            out.push(`${rel}/`);
            total += 1;
            if (level < depth) await walk(full, level + 1);
          } else {
            const st = await fsp.stat(full).catch(() => null);
            out.push(`${rel}  ${st ? fmtBytes(st.size) : ''}`);
            total += 1;
          }
        }
      }
      if (!(await fsp.stat(abs)).isDirectory()) throw new ToolError('list 的目标不是目录');
      await walk(abs, 0);
      return {
        output: out.join('\n') || '(空目录)',
        meta: { entries: out.length, truncated: total >= 400 },
      };
    },

    async fetch({ args, signal: outerSignal }) {
      const url = String(args.url || '');
      if (!/^https?:\/\//i.test(url)) throw new ToolError('只支持 http(s) URL');
      // 20 秒总超时 + 用户点停止时的外部信号，两个都要生效
      const timeout = AbortSignal.timeout(20_000);
      const signal = outerSignal ? AbortSignal.any([timeout, outerSignal]) : timeout;
      let current = url;
      let res = null;
      // 手动跟跳转：每一跳都重新校验目标，避免 302 把我们带到内网/本机端口。
      for (let hop = 0; hop <= 5; hop += 1) {
        let parsed;
        try { parsed = new URL(current); } catch { throw new ToolError('不是合法 URL'); }
        if (!/^https?:$/.test(parsed.protocol)) throw new ToolError('只支持 http(s) URL');
        // 解析并校验一次拿到合法 IP，之后直连这个 IP（不再按域名发起连接）：
        // 避免校验与实际连接之间 DNS 被换成内网地址（DNS Rebinding）。
        const addresses = await resolvePublicAddresses(parsed);
        try {
          res = await requestPinned(parsed, addresses, {
            signal,
            headers: { 'user-agent': 'Mozilla/5.0 (compatible; WebAgent/0.1)', accept: '*/*' },
          });
        } catch (err) {
          if (err instanceof ToolError) throw err;
          if (signal.aborted) throw new ToolError('fetch 已中止');
          throw new ToolError(`请求 ${parsed.host} 失败：${err.code || err.message || err}`);
        }
        const status = res.statusCode;
        const location = res.headers.location;
        if (![301, 302, 303, 307, 308].includes(status) || !location) break;
        if (hop === 5) throw new ToolError('重定向次数太多');
        let next;
        try { next = new URL(location, current).toString(); } catch { throw new ToolError('重定向地址不合法'); }
        res.resume(); // 丢掉跳转响应体，释放连接
        current = next;
        res = null;
      }
      if (!res) throw new ToolError('请求失败');
      const capped = await readCappedBody(res);
      const raw = capped.text;
      const truncatedNote = capped.truncated ? `\n\n（响应超过 2 MB，后面已截断）` : '';
      const type = String(res.headers['content-type'] || '');
      const status = res.statusCode;
      const statusText = res.statusMessage || '';
      let text;
      if (/json/i.test(type)) {
        try { text = JSON.stringify(JSON.parse(raw), null, 2); } catch { text = raw; }
      } else if (/html/i.test(type) || /^\s*</.test(raw)) {
        text = htmlToText(raw);
      } else {
        text = raw;
      }
      return {
        output: `HTTP ${status} ${statusText}\n${text.slice(0, 30_000)}${truncatedNote}`,
        meta: { status, bytes: capped.bytes, contentType: type, truncated: capped.truncated },
        ok: status >= 200 && status < 300,
      };
    },

    async grep({ args, signal }) {
      const pattern = String(args.pattern ?? '');
      if (!pattern) throw new ToolError('grep 缺少 pattern（正则表达式）');
      if (pattern.length > 200) throw new ToolError('grep 的 pattern 太长（最多 200 个字符）');
      try { new RegExp(pattern); } catch (err) { throw new ToolError(`正则有误：${err.message}`); }
      // 正则本身在独立 worker 线程里执行：灾难性回溯卡得住的只是那个线程，
      // 这里到预算/收到停止信号就直接 terminate()，主服务的事件循环不会被冻住。
      const deadline = Date.now() + GREP_BUDGET_MS;
      const runner = createGrepRunner(pattern, { deadline, signal });
      const checkBudget = () => {
        if (signal?.aborted) throw new ToolError('grep 已停止');
        if (Date.now() > deadline) throw new ToolError(GREP_BUDGET_ERROR);
      };
      try {
      const abs = (policy.resolveRead || policy.resolveInside)(args.path ?? '.', { allowRoot: true });
      const st = await fsp.stat(abs).catch(() => null);
      if (!st) throw new ToolError(`路径不存在：${args.path}`);
      const glob = String(args.glob ?? '');
      if (glob.length > 120) throw new ToolError('grep 的 glob 太长（最多 120 个字符）');
      const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
      const matches = [];
      const files = [];
      const walk = async (dir) => {
        if (files.length >= 2000) return;
        const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const e of entries) {
          checkBudget();
          if (SKIP_DIRS.has(e.name)) continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) { await walk(full); continue; }
          if (e.isSymbolicLink()) continue;
          if (glob) {
            const rel = path.relative(abs, full).split(path.sep).join('/');
            if (!matchGlob(glob, rel) && !matchGlob(glob, e.name)) continue;
          }
          files.push(full);
          if (files.length >= 2000) return;
        }
      };
      if (st.isDirectory()) await walk(abs);
      else files.push(abs);
      let truncated = false;
      for (const file of files) {
        checkBudget();
        const fst = await fsp.stat(file).catch(() => null);
        if (!fst?.isFile() || fst.size > 1024 * 1024) continue;
        const buf = await fsp.readFile(file).catch(() => null);
        if (!buf || buf.includes(0)) continue;
        const lines = buf.toString('utf8').split(/\r?\n/);
        const hits = await runner.test(lines);
        for (const i of hits) {
          const rel = (policy.displayPath ? policy.displayPath(file) : path.relative(workspace, file))
            .split(path.sep).join('/');
          matches.push(`${rel}:${i + 1}: ${lines[i].slice(0, 300)}`);
          if (matches.length >= limit) { truncated = true; break; }
        }
        if (truncated) break;
      }
      return {
        output: matches.join('\n') || '(没有匹配)',
        meta: { matches: matches.length, files: files.length, truncated },
      };
      } finally {
        runner.dispose();
      }
    },

    async ask({ args, body }) {
      const question = String(args.question || body || '').trim();
      if (!question) throw new ToolError('ask 缺少问题内容');
      if (!askUser) throw new ToolError('当前没有可用的用户界面，无法提问');
      const answer = await askUser(question);
      return { output: answer ? `用户回答：${answer}` : '用户没有回答（跳过）' };
    },
  };

  return {
    names: TOOL_NAMES,
    async run(name, { args = {}, body = '', signal = null } = {}) {
      const tool = tools[name];
      if (!tool) throw new ToolError(`未知工具：${name}`);
      return await tool({ args, body, signal });
    },
    describe() {
      return Object.entries(TOOL_HELP).map(([k, v]) => `- ${k}：${v.split('\n')[0]}`).join('\n');
    },
  };
}
