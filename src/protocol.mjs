// 工具协议解析。
//
// 模型这样写：
//   ```tool
//   shell
//   Get-ChildItem
//   ```
// 第一行是工具名，可跟一行 JSON 参数，其余是 body。
// 兼容 DeepSeek 把语言标记弄丢的情况：只要代码块第一行是已知工具名，也算调用。

import { TOOL_NAMES } from './tools.mjs';

const TOOL_SET = new Set(TOOL_NAMES);
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)\s*$/;

function firstLineInfo(body) {
  const line = body.split('\n', 1)[0].trim();
  const m = line.match(/^([a-zA-Z_][\w-]*)(?:\s+(\{.*\}))?\s*$/);
  if (!m) return null;
  const name = m[1].toLowerCase();
  if (!TOOL_SET.has(name)) return null;
  return { name, argsText: m[2] || '' };
}

/**
 * @param {string} markdown
 * @returns {Array<{name:string,args:object,body:string,raw:string,error?:string}>}
 */
export function parseToolCalls(markdown) {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const calls = [];

  for (let i = 0; i < lines.length; i += 1) {
    const open = lines[i].match(FENCE_RE);
    if (!open) continue;
    const char = open[1][0];
    const len = open[1].length;
    const info = open[2].toLowerCase();

    let j = i + 1;
    const closeRe = new RegExp(`^ {0,3}\\${char}{${len},}\\s*$`);
    while (j < lines.length && !closeRe.test(lines[j])) j += 1;
    if (j >= lines.length) break; // 没闭合：回答还没写完或格式坏了，交给超时/重试

    const body = lines.slice(i + 1, j).join('\n');
    const head = firstLineInfo(body);
    const infoIsTool = TOOL_SET.has(info);
    const infoLooksLikeTool = info === 'tool' || info === 'tools' || info === '' || infoIsTool;

    if (infoLooksLikeTool) {
      // 两种写法都收：
      //   ```tool + 首行 shell ...        （提示词示范的写法）
      //   ```shell + 正文就是命令          （DeepSeek 常见的偷懒写法）
      let name = '';
      let argsText = '';
      let rest = body;
      if (head) {
        name = head.name;
        argsText = head.argsText;
        rest = body.split('\n').slice(1).join('\n');
      } else if (infoIsTool) {
        name = info;
      }
      if (name) {
        let args = {};
        let error;
        if (argsText) {
          try {
            const parsed = JSON.parse(argsText);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              error = '参数必须是一个 JSON 对象';
            } else {
              args = parsed;
            }
          } catch {
            error = `参数不是合法 JSON：${argsText.slice(0, 120)}`;
          }
        }
        calls.push({
          name,
          args,
          body: rest,
          raw: lines.slice(i, j + 1).join('\n'),
          ...(error ? { error } : {}),
        });
      }
    }
    i = j;
  }
  return calls;
}

/**
 * 回答末尾的工具围栏还没闭合：模型输出被截断了，后面的调用也解析不出来。
 * 只认工具类围栏（```tool、```工具名，或首行是工具名的无语言围栏），普通代码块不算。
 */
export function hasUnclosedToolFence(markdown) {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n');
  let fence = null;
  for (const line of text.split('\n')) {
    if (!fence) {
      const open = line.match(FENCE_RE);
      if (!open) continue;
      const info = open[2].toLowerCase();
      fence = {
        char: open[1][0],
        len: open[1].length,
        explicit: info === 'tool' || info === 'tools' || TOOL_SET.has(info),
        bare: info === '',
        firstLine: null,
      };
      continue;
    }
    const closeRe = new RegExp(`^ {0,3}\\${fence.char}{${fence.len},}\\s*$`);
    if (closeRe.test(line)) { fence = null; continue; }
    if (fence.firstLine === null) fence.firstLine = line;
  }
  if (!fence) return false;
  if (fence.explicit) return true;
  return fence.bare && !!firstLineInfo(fence.firstLine || '');
}

const MALFORMED_TAG_RE = /<\/?(?:toolcall|tool_call|function_calls?|invoke)\b/i;
const BARE_CALL_RE = new RegExp(
  `(?:^|\\n)\\s*(?:${TOOL_NAMES.join('|')})\\s+\\{\\s*"[a-zA-Z_][\\w-]*"\\s*:`,
  'i',
);

/**
 * 识别模型跑偏的工具调用写法（只用于纠偏，绝不拿去执行）。
 * 正常的 ```tool 代码块由 parseToolCalls 解析；这里专门找它解析不到、
 * 但明显是在调用工具的痕迹：XML 标签，或围栏外裸写的 `shell {"path": ...}`。
 */
export function detectMalformedToolCall(markdown) {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n');
  // 普通代码块里的示例（比如在写一个解析器测试）不算工具调用；
  // 工具围栏、无标签围栏里的 <toolcall> 仍然要抓出来。裸工具调用只看围栏外。
  const forTags = [];
  const outside = [];
  let fence = null;
  for (const line of text.split('\n')) {
    if (!fence) {
      const open = line.match(FENCE_RE);
      if (open) {
        const info = open[2].toLowerCase();
        const toolish = !info || info === 'tool' || info === 'tools' || TOOL_SET.has(info);
        fence = { char: open[1][0], len: open[1].length, toolish };
        forTags.push(line);
        outside.push('');
      } else {
        forTags.push(line);
        outside.push(line);
      }
      continue;
    }
    const closeRe = new RegExp(`^ {0,3}\\${fence.char}{${fence.len},}\\s*$`);
    if (closeRe.test(line)) {
      fence = null;
      forTags.push(line);
      outside.push('');
      continue;
    }
    forTags.push(fence.toolish ? line : '');
    outside.push('');
  }
  if (MALFORMED_TAG_RE.test(forTags.join('\n'))) {
    return '检测到使用了 XML 工具标签（如 <toolcall>）而不是 ```tool 代码块';
  }
  if (BARE_CALL_RE.test(outside.join('\n'))) {
    return '检测到裸写的工具调用（未放进 ```tool 代码块）';
  }
  return '';
}

/** 把一轮工具结果拼成回传给模型的消息。 */
export function formatToolResults(results) {
  const blocks = results.map((r, idx) => {
    const mark = r.ok ? '成功' : '失败';
    const extra = r.ms != null ? `，${(r.ms / 1000).toFixed(1)}s` : '';
    const head = r.error
      ? `[${idx + 1}] ${r.name} → 参数错误`
      : `[${idx + 1}] ${r.name} → ${mark}${extra}`;
    return `${head}\n${r.output}`;
  });
  return `【工具结果】\n\n${blocks.join('\n\n--------\n\n')}\n\n【请继续】`;
}

export function formatToolError(name, message) {
  return `${name} → 失败\n${message}`;
}
