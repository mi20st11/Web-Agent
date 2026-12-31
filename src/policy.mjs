// 安全策略：文件操作不许出工作区；危险命令要审批；改动前留 Git 快照（见 git.mjs）。

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export class PolicyError extends Error {
  constructor(message, code = 'POLICY') {
    super(message);
    this.name = 'PolicyError';
    this.code = code;
  }
}

// 递归删除的目标越出工作区：盘符/绝对路径、根、家目录、父目录逃逸、环境变量路径。
// 只写工作区内的相对路径（.\dist、build、./dist）不在此列，日常删构建产物不该弹窗。
const OUTSIDE_TARGET = String.raw`(?:[a-z]:[\\/]|\\\\|(?:^|[\s"'=])[\\/]|(?:^|[\s"'=])(?:~|\.\.(?:[\\/]|$)|\$env:|\$home\b))`;
// 系统目录：覆盖重定向与 Out-File/Set-Content 的目标。
const SYSTEM_TARGET = String.raw`(?:(?:[a-z]:|\\\\)[\\/](?:windows|program files(?: \(x86\))?|programdata)\b|\$env:(?:windir|systemroot|systemdrive|programfiles|programfiles\(x86\)|programdata)\b)`;
// 递归删除（PowerShell 别名 / GNU rm）。只用来和“切到工作区外目录”组合判定。
const RECURSIVE_DELETE = /\b(?:remove-item|ri|rd|rm|del|erase|rmdir)\b[^\n]*(?:\s-(?:r|re|rec|recu|recur|recurs|recurse)(?=[\s"'=;:)]|$)|\s+\/s(?=\s|$))|\brm\s+(?:-[a-z]*[rf][a-z]*\s+)+/i;
const CD_COMMAND = /\b(?:cd|chdir|set-location|sl|push-location|pushd)\b\s+(?:(?:--|\/d)\s+)*(?:-(?:path|literalpath|pspath)\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/gi;

/** 命令里的 cd/Set-Location 目标是否离开工作区（按字面路径判断，不访问文件系统）。 */
function cdTargetIsOutside(target, cwd) {
  const t = String(target || '').trim();
  if (!t) return false;
  if (t === '..' || /^\.\.[\\/]/.test(t)) return true;
  if (/^[\\/]/.test(t)) return true;
  if (/^~|^\$HOME\b|^\$env:/i.test(t)) return true;
  if (!/^[a-z]:[\\/]|^\\\\/i.test(t)) return false; // 普通相对路径：留在工作区内
  if (!cwd) return true;
  const rel = path.relative(path.resolve(cwd), path.resolve(cwd, t));
  return rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel);
}

/** 命令命中这些模式就弹审批。放行日常开发，只拦真正越界或不可逆的操作。 */
const DANGEROUS = [
  // GNU rm 的 -rf；目标越出工作区才拦
  {
    re: /\brm\s+(?:(?:-[a-z]*[rf][a-z]*|--(?:recursive|force))\s+)+(?:[^\n]*[\s"'=])?(?:\/|~|[a-z]:[\\/]|\.\.(?:[\\/]|\s|$)|\$env:|\$home\b)/i,
    why: '递归删除根目录/家目录或工作区外目录',
  },
  // PowerShell 别名（Remove-Item/ri/rd/rm/del/erase/rmdir）的 -Recurse 缩写和 cmd 风格的 /s：
  // 只拦绝对盘符、根目录、家目录、父目录逃逸、$env:/$home 这类越出工作区的目标。
  {
    re: new RegExp(
      String.raw`\b(?:remove-item|ri|rd|rm|del|erase|rmdir)\b(?=[^\n]*?(?:\s-(?:r|re|rec|recu|recur|recurs|recurse)(?=[\s"'=;:)]|$)|\s+\/s(?=\s|$)))[^\n]*`
      + OUTSIDE_TARGET, 'i'),
    why: '递归删除工作区外或系统目录',
  },
  { re: /\bformat\s+[a-z]:/i, why: '格式化磁盘' },
  { re: /\bdiskpart\b/i, why: '磁盘分区工具' },
  { re: /\b(bcdedit|bootrec|vssadmin)\b/i, why: '启动/卷影配置' },
  { re: /\breg\s+(delete|add)\b/i, why: '改注册表' },
  { re: /\b(shutdown|restart-computer|stop-computer)\b/i, why: '关机/重启' },
  { re: /\btakeown\b|\bicacls\b[^\n]*\/grant/i, why: '改文件所有权/权限' },
  { re: /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*[fd])/i, why: '丢弃工作区改动' },
  // 普通启动进程（起服务、开浏览器、开本地页面）不拦；只拦提权运行
  {
    re: /\b(start-process|saps)\b[^\n]*-verb\s+["']?runas\b|\brunas(?:\.exe)?\b/i,
    why: '以管理员权限启动进程',
  },
  { re: /\bset-executionpolicy\b/i, why: '修改 PowerShell 执行策略' },
  {
    re: /\b(curl|wget|irm|iwr|invoke-webrequest|invoke-restmethod)\b[^\n]*\|\s*(?:(?:ba|z|k)?sh|node|python3?|pwsh|powershell|cmd|iex|invoke-expression)\b/i,
    why: '下载后直接执行脚本',
  },
  { re: /\b(powershell|pwsh)(?:\.exe)?\b[^\n]*\s-(?:e|en|ec|enc|enco|encodedcommand)(?=[\s"'=]|$)/i, why: '编码/内联执行 PowerShell 命令' },
  { re: /\b(certutil|bitsadmin)\b[^\n]*(?:-urlcache|\/transfer|\/addfile|-decode)/i, why: '下载/解码文件' },
  { re: /\b(curl|wget)\b[^\n]*\s(?:-T|--upload-file|-F|--form|-d\s*@|--data[^\s]*\s*@)/i, why: '上传文件到外部' },
  { re: /\b(iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n]*\s-infile\b/i, why: '上传本地文件到外部' },
  { re: /\bInvoke-Expression\b|\biex\b/i, why: '动态执行字符串' },
  { re: new RegExp(String.raw`>\s*["']?\s*` + SYSTEM_TARGET, 'i'), why: '覆盖系统目录文件' },
  { re: new RegExp(String.raw`\b(?:out-file|set-content|add-content|new-item)\b[^\n]*` + SYSTEM_TARGET, 'i'), why: '写系统目录文件' },
];

export function isDangerous(command, { cwd = '' } = {}) {
  // PowerShell 用反引号续行（` 在行尾），先拼回一行再匹配，避免把命令拆到两行绕过。
  // 再去掉非行尾的反引号转义（i`ex → iex、c`d → cd）；引号内的反引号同样按转义处理。
  const text = String(command || '')
    .replace(/`[ \t]*\r?\n/g, ' ')
    .replace(/`([\s\S])/g, '$1');
  // 收集全部命中的原因：只报第一条时，放行过第一条就能靠拼接夹带后面的危险命令。
  const reasons = [];
  for (const { re, why } of DANGEROUS) {
    if (re.test(text) && !reasons.includes(why)) reasons.push(why);
  }
  // cd/Set-Location 到工作区外再相对路径递归删除：单看删除命令是「工作区内」的，必须组合判断。
  if (RECURSIVE_DELETE.test(text)) {
    for (const m of text.matchAll(CD_COMMAND)) {
      if (cdTargetIsOutside(m[1] ?? m[2] ?? m[3], cwd)) {
        if (!reasons.includes('切换到工作区外目录后递归删除')) reasons.push('切换到工作区外目录后递归删除');
        break;
      }
    }
  }
  if (reasons.length) return { dangerous: true, reason: reasons.join(' / '), reasons };
  return { dangerous: false, reasons: [] };
}

export function createPolicy({ workspace, logFile, readRoots = [] }) {
  const root = path.resolve(workspace);
  const rootReal = resolveRealPath(root);
  const lower = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  const readRootsReal = readRoots.map((p) => resolveRealPath(path.resolve(p)));

  /** 逐级解析符号链接（含悬空链接），任何异常都直接拒绝，不做降级放行。 */
  function resolveRealPath(input) {
    const start = path.resolve(input);
    let cur = start;
    const tail = [];
    // hops 只统计真正解析过的符号链接次数；逐级向上找已存在祖先不算跳转，
    // 否则路径越深越容易无缘无故触发“层级过深”。
    let hops = 0;
    for (;;) {
      let st = null;
      try {
        st = fs.lstatSync(cur);
      } catch (err) {
        if (err.code !== 'ENOENT') throw new PolicyError(`无法访问路径：${input}`);
      }
      if (st) {
        if (st.isSymbolicLink()) {
          hops += 1;
          if (hops > 40) break;
          let target;
          try { target = fs.readlinkSync(cur); } catch { throw new PolicyError(`无法读取符号链接：${input}`); }
          const next = path.resolve(path.dirname(cur), target);
          // 链接之后还有未解析的尾部（如 link/sub/file），接回目标后面继续解析
          cur = tail.length ? path.join(next, ...tail) : next;
          tail.length = 0;
          continue;
        }
        let real;
        try { real = fs.realpathSync.native(cur); } catch { throw new PolicyError(`无法解析路径：${input}`); }
        return tail.length ? path.join(real, ...tail) : real;
      }
      const parent = path.dirname(cur);
      // 走到根（盘符/UNC）仍不存在：用当前根拼回尚未解析的 tail，
      // 不能直接返回 start 绕过逐级符号链接检查。
      if (parent === cur) return tail.length ? path.join(cur, ...tail) : cur;
      tail.unshift(path.basename(cur));
      cur = parent;
    }
    throw new PolicyError(`符号链接层级过深：${input}`);
  }

  function resolveWithin(input, roots, { allowRoot = false, label = '工作区' } = {}) {
    if (!input || typeof input !== 'string') throw new PolicyError('缺少路径参数');
    const abs = path.isAbsolute(input) ? path.resolve(input) : path.resolve(root, input);
    const real = resolveRealPath(abs);
    for (const base of roots) {
      const rel = lower(path.relative(base, real));
      const inside = rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
      if (!inside) continue;
      if (!allowRoot && rel === '') {
        throw new PolicyError('这个操作需要具体文件路径，不能是工作区根目录');
      }
      return real;
    }
    throw new PolicyError(`路径在${label}外，已拒绝：${input}`);
  }

  /** 写操作只允许落进工作区。 */
  function resolveInside(input, opts = {}) {
    return resolveWithin(input, [rootReal], opts);
  }

  /** 读操作额外允许溢出输出目录等只读根。 */
  function resolveRead(input, opts = {}) {
    return resolveWithin(input, [rootReal, ...readRootsReal], { ...opts, label: '工作区/输出目录' });
  }

  /** 展示用路径：工作区内的写相对，工作区外的（只读输出）给绝对路径。 */
  function displayPath(abs) {
    const rel = lower(path.relative(rootReal, abs));
    if (rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel))) return path.relative(root, abs) || '.';
    return abs;
  }

  async function log(entry) {
    if (!logFile) return;
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n';
    await fsp.mkdir(path.dirname(logFile), { recursive: true });
    await fsp.appendFile(logFile, line, 'utf8');
  }

  return {
    root,
    resolveInside,
    resolveRead,
    log,
    isDangerous: (cmd) => isDangerous(cmd, { cwd: root }),
    relative: (abs) => path.relative(root, abs) || '.',
    displayPath,
  };
}
