// 一键打包：repomix 把整个项目打成一份 Markdown，输出到 <仓库>\打包输出\Web-Agent.md。
// 路径放在 Node 里而不是 .bat 里：cmd.exe 按控制台代码页读 .bat，中文路径时好时坏，
// 交给 Node（UTF-8）一次解决。见 docs/交接文档.md 决策 30。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, '打包输出');
const outFile = path.join(outDir, 'Web-Agent.md');

// 排除：只排除仓库元数据、依赖、输出目录本身和一键打包.bat；其余文件（含许可证、打包脚本自己、exe）都打进去。
// 必须带 --no-default-patterns，否则 repomix 会跳过 build/（里面是 exe 打包脚本）；
// 代价是 node_modules、.git 要自己列。
const ignore = [
  '.git/**', 'node_modules/**', '打包输出/**',
  '一键打包.bat',
  'ui/node_modules/**', 'ui/dist/**',
].join(',');

const args = [
  '--yes', 'repomix@latest', '.',
  '--style', 'markdown',
  '--no-default-patterns',
  '--ignore', ignore,
  '--output', outFile,
];

fs.mkdirSync(outDir, { recursive: true });
console.log(`正在打包到 ${outFile}（第一次运行会下载 repomix）…`);

// 不经过 shell：shell:true 时 Node 只是把参数用空格拼成一行交给 cmd/sh，
// Node 安装目录（如 C:\Program Files\nodejs）或仓库路径里有空格、&、括号就会被拆坏。
// Windows 上直接找 Node 自带的 npx-cli.js 用 node 跑；找不到才退回带引号的 cmd 调用。
function npxCliJs() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    process.env.npm_execpath ? path.join(path.dirname(process.env.npm_execpath), 'npx-cli.js') : '',
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || '';
}

// cmd 的引号规则：含空白、& | < > ^ ( ) 等元字符的参数一律加引号；
// 反斜杠和引号本身会破坏命令行，这种参数不交给 shell，直接报错让用户改用支持的路径。
function quoteCmd(s) {
  if (/^[\w./\\:=+-]+$/.test(s)) return s;
  if (/["\r\n]/.test(s)) throw new Error(`路径里有无法安全传递给命令行的字符：${s}`);
  return '"' + s + '"';
}

let r;
const cli = process.platform === 'win32' ? npxCliJs() : '';
if (cli) {
  r = spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: 'inherit' });
} else if (process.platform === 'win32') {
  let line = '';
  try { line = ['npx.cmd', ...args].map(quoteCmd).join(' '); } catch (err) {
    console.error(`\n打包失败：${err.message}`);
    process.exit(1);
  }
  r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
    cwd: root, stdio: 'inherit', windowsVerbatimArguments: true,
  });
} else {
  r = spawnSync('npx', args, { cwd: root, stdio: 'inherit' });
}
if (r.error) {
  console.error(`\n打包失败：${r.error.message}`);
  process.exit(1);
}
if (r.status !== 0) {
  console.error(`\n打包失败（退出码 ${r.status}）。`);
  process.exit(r.status || 1);
}

const kb = (fs.statSync(outFile).size / 1024).toFixed(0);
console.log(`\n完成：${outFile}（${kb} KB）`);
