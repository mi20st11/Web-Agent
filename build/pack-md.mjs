// 一键打包：repomix 把整个项目打成一份 Markdown，输出到 <仓库>\打包输出\Web-Agent.md。
// 路径放在 Node 里而不是 .bat 里：cmd.exe 按控制台代码页读 .bat，中文路径时好时坏，
// 交给 Node（UTF-8）一次解决。见 docs/交接文档.md 决策 30。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, '打包输出');
const outFile = path.join(outDir, 'Web-Agent.md');

// 排除：打包器自己（本文件）、一键打包.bat、打包输出、登录态/运行时目录、许可证全文、二进制 exe。
// 必须带 --no-default-patterns，否则 repomix 会跳过 build/（里面是 exe 打包脚本）；
// 代价是 node_modules、.git 要自己列。
const ignore = [
  '.git/**', 'node_modules/**', '打包输出/**',
  '一键打包.bat', 'build/pack-md.mjs',
  'LICENSE', 'LICENSE-APACHE-2.0.txt',
  'build/*.exe', 'build/*.blob', 'build/bundle.cjs', 'build/sea-config.json',
  'build/.stage/**', 'build/payload.zip', 'build/icon/**',
  '.tmp-*/**', '.web-agent/**', '*.log',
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

const r = spawnSync('npx', args, { cwd: root, stdio: 'inherit', shell: true });
if (r.status !== 0) {
  console.error(`\n打包失败（退出码 ${r.status}）。`);
  process.exit(r.status || 1);
}

const kb = (fs.statSync(outFile).size / 1024).toFixed(0);
console.log(`\n完成：${outFile}（${kb} KB）`);
