// 跑命令。Windows 用 Windows PowerShell 5.1（系统自带），其它平台用 bash。
// 编码：脚本写成 UTF-8 BOM，脚本里把控制台输出改成 UTF-8，Node 再按 UTF-8 解码。
// 输出走临时文件、不接管道：后台进程会继承管道句柄，句柄不关管道就读不到 EOF，
// close 永远不触发，命令看起来就像卡死（uvicorn 那类命令的典型症状）。

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const isWin = process.platform === 'win32';
// 输出走临时文件时也不能无限读回内存；超过这个量只保留头部并说明已截断。
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
// 工具把命令交给 shell 时，不要把本进程的凭据类环境变量一并透传：
// 常见 *_API_KEY / *_SECRET / *_TOKEN / *_PASSWORD 等一律过滤，普通开发工具链（PATH、NODE_* 等）保留。
const SECRET_ENV = /(?:^|_)(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIALS?|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|AUTH|SESSION[_-]?KEY|COOKIE)(?:$|_)/i;

export function filterEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) {
    if (SECRET_ENV.test(k)) continue;
    out[k] = v;
  }
  return out;
}

function readCapped(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, MAX_OUTPUT_BYTES));
    let read = 0;
    while (read < buf.length) {
      const n = fs.readSync(fd, buf, read, buf.length - read, read);
      if (n <= 0) break;
      read += n;
    }
    const text = buf.subarray(0, read).toString('utf8');
    return size > read ? `${text}\n…（输出超过 ${Math.round(MAX_OUTPUT_BYTES / 1024 / 1024)} MB，后面已截断）` : text;
  } catch {
    return '';
  } finally {
    try { if (fd != null) fs.closeSync(fd); } catch { /* 已关 */ }
  }
}

function killTree(pid) {
  if (!pid) return;
  try {
    if (isWin) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else process.kill(-pid, 'SIGKILL');
  } catch { /* 已经退出 */ }
}

/**
 * @param {string} command
 * @returns {Promise<{code:number|null, stdout:string, stderr:string, timedOut:boolean, ms:number}>}
 */
export async function runShell(command, { cwd, timeoutMs = 120_000, signal = null } = {}) {
  const started = Date.now();
  if (signal?.aborted) {
    return { code: null, stdout: '', stderr: '用户已停止。', timedOut: false, aborted: true, ms: 0 };
  }
  // 独占目录（mkdtemp 在 POSIX 上是 0700）放脚本和输出，结束后整目录删掉，
  // 别在共享临时目录里留下可预测文件名的中间产物。
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'web-agent-'));
  let out = null;
  let err = null;
  try {
    const tmp = path.join(dir, isWin ? 'run.ps1' : 'run.sh');
    const outFile = path.join(dir, 'out.txt');
    const errFile = path.join(dir, 'err.txt');

    let script = command;
    if (isWin) {
      script = [
        '$ErrorActionPreference = "Continue"',
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        '$OutputEncoding = [System.Text.Encoding]::UTF8',
        '$ProgressPreference = "SilentlyContinue"',
        command,
      ].join('\r\n');
      await fsp.writeFile(tmp, '\uFEFF' + script, 'utf8');
    } else {
      await fsp.writeFile(tmp, command, 'utf8');
    }

    const bin = isWin ? 'powershell.exe' : '/bin/bash';
    const args = isWin
      ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmp]
      : [tmp];

    out = fs.openSync(outFile, 'w');
    err = fs.openSync(errFile, 'w');

    return await new Promise((resolve) => {
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let timer = null;
    let fallbackTimer = null;
    let child = null;

    const onAbort = () => {
      if (settled) return;
      aborted = true;
      if (child) killTree(child.pid);
      finish(null, '用户已停止。');
    };

    const finish = (code, extra = '') => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      signal?.removeEventListener?.('abort', onAbort);
      // 先把输出句柄关掉再读文件：后台子进程退出前最后写入的内容也要落盘。
      try { if (out != null) fs.closeSync(out); } catch { /* 已关 */ }
      try { if (err != null) fs.closeSync(err); } catch { /* 已关 */ }
      let stdout = readCapped(outFile);
      let stderr = readCapped(errFile);
      fsp.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      // PowerShell 5.1 偶尔会在输出前后塞 BOM / CLIXML
      stdout = stdout.replace(/^\uFEFF/, '').replace(/^#< CLIXML\r?\n/, '');
      stderr = stderr.replace(/^\uFEFF/, '');
      resolve({
        code,
        stdout,
        stderr: extra ? `${stderr}\n${extra}`.trim() : stderr,
        timedOut,
        aborted,
        ms: Date.now() - started,
      });
    };

      try {
        child = spawn(bin, args, {
          cwd,
          windowsHide: true,
          detached: !isWin,
          stdio: ['ignore', out, err],
          env: { ...filterEnv(process.env), PYTHONIOENCODING: 'utf-8', NO_COLOR: '1' },
        });
      } catch (e) {
        finish(null, e.message);
        return;
      }

      signal?.addEventListener?.('abort', onAbort, { once: true });
      if (signal?.aborted) { onAbort(); return; }

      timer = setTimeout(() => {
        timedOut = true;
        killTree(child.pid);
        // taskkill 之后 close 一般会来；万一进程树里有卡住的，别让界面一直等。
        fallbackTimer = setTimeout(() => finish(null, `超过 ${Math.round(timeoutMs / 1000)} 秒还没结束，已终止。`), 1500);
      }, timeoutMs);

      child.on('error', (e) => finish(null, e.message));
      child.on('close', (code) => finish(code));
    });
  } catch (e) {
    try { if (out != null) fs.closeSync(out); } catch { /* 已关 */ }
    try { if (err != null) fs.closeSync(err); } catch { /* 已关 */ }
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

export function which(cmd) {
  const finder = isWin ? 'where' : 'which';
  const r = spawnSync(finder, [cmd], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
}

export function pathExists(p) {
  try { return fs.existsSync(p); } catch { return false; }
}
