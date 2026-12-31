// 打包成轻量 exe：只嵌程序本体（约 100 KB），不带 Node 运行时。
// 运行前要求系统已装 Node.js 22+，见 README。
// 用 Windows 自带的 csc.exe 编译 build/launcher.cs。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(root, 'build');
const stageDir = path.join(buildDir, '.stage');
const zipFile = path.join(buildDir, 'payload.zip');
fs.mkdirSync(buildDir, { recursive: true });

const iconFlag = process.argv.indexOf('--icon');
const iconFile = iconFlag > -1 && process.argv[iconFlag + 1] ? path.resolve(process.argv[iconFlag + 1]) : path.join(buildDir, 'icon.ico');
const outFlag = process.argv.indexOf('--out');
const outFile = path.resolve(outFlag > -1 && process.argv[outFlag + 1]
  ? process.argv[outFlag + 1]
  : path.join(buildDir, 'Web Agent.exe'));

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} 退出码 ${r.status}`);
};

const copyDir = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, entry.name);
    const b = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
};

// 1. 收集运行时真正用到的文件：入口、src、ui/dist、WebView2 界面宿主
fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });
fs.copyFileSync(path.join(root, 'web-agent.mjs'), path.join(stageDir, 'web-agent.mjs'));
copyDir(path.join(root, 'src'), path.join(stageDir, 'src'));
fs.rmSync(path.join(stageDir, 'src', 'ui-asset.mjs'), { force: true });
// 前端构建产物：只带 ui/dist（不带 ui/node_modules、ui/src 源码）
const uiDist = path.join(root, 'ui', 'dist');
if (!fs.existsSync(path.join(uiDist, 'index.html'))) {
  throw new Error('找不到 ui/dist/index.html，请先运行 npm run build:ui');
}
copyDir(uiDist, path.join(stageDir, 'ui', 'dist'));

// 2.0 把前端 HTML 与 assets 内联进 src/ui-asset.mjs：单 exe 解包后没有 ui 目录也能托管界面。
const uiFiles = {};
const collect = (dir, prefix = '') => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) collect(abs, rel);
    else if (rel !== 'index.html') uiFiles[rel] = fs.readFileSync(abs).toString('base64');
  }
};
collect(uiDist);
const indexHtml = fs.readFileSync(path.join(uiDist, 'index.html'), 'utf8');
fs.writeFileSync(path.join(stageDir, 'src', 'ui-asset.mjs'), [
  '// 自动生成：内联的 Vue 构建产物。由 build/build-exe.mjs 生成，勿手改。',
  `export const UI_HTML = ${JSON.stringify(indexHtml)};`,
  `export const UI_FILES = ${JSON.stringify(uiFiles)};`,
  '',
].join('\n'), 'utf8');
fs.rmSync(path.join(stageDir, 'ui', 'dist'), { recursive: true, force: true });

// 2.1 独立界面宿主（WebView2）：重新编译并解包到缓存目录的 ui-host/ 下，node 启动它，切换浏览器不重启。
run(process.execPath, [path.join(buildDir, 'build-ui-host.mjs')]);
const hostDir = path.join(root, 'build', 'ui-host');
if (!fs.existsSync(path.join(hostDir, 'Web Agent UI.exe'))) {
  throw new Error('找不到 build/ui-host/Web Agent UI.exe，界面宿主编译失败');
}
copyDir(hostDir, path.join(stageDir, 'ui-host'));
// 缓存目录版本号取自 build/launcher.cs，换版本时两边一起改。

// 2. 压缩成 payload
fs.rmSync(zipFile, { force: true });
const ps = `Compress-Archive -Path '${path.join(stageDir, '*').replace(/'/g, "''")}' -DestinationPath '${zipFile.replace(/'/g, "''")}' -CompressionLevel Optimal -Force`;
run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps]);

// 2.5 生成缓存清单（嵌在 exe 里，不放进 payload）：第一行 payload 的 sha256，
// 之后每行 “<文件 sha256>  <相对路径>”。启动器每次启动都逐文件核对。
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const listFiles = (dir, prefix = '') => {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
};
const manifestLines = [sha(fs.readFileSync(zipFile))];
for (const rel of listFiles(stageDir)) {
  manifestLines.push(`${sha(fs.readFileSync(path.join(stageDir, rel)))}  ${rel}`);
}
const manifestFile = path.join(buildDir, 'payload.manifest');
fs.writeFileSync(manifestFile, manifestLines.join('\n') + '\n', 'utf8');

// 3. 编译启动器
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
if (!fs.existsSync(csc)) throw new Error(`找不到 csc.exe：${csc}`);

const args = [
  '/nologo',
  '/target:winexe',
  '/optimize+',
  `/out:${outFile}`,
  `/resource:${zipFile},payload.zip`,
  `/resource:${manifestFile},payload.manifest`,
  '/reference:System.IO.Compression.dll',
  '/reference:System.Windows.Forms.dll',
  '/reference:System.IO.Compression.FileSystem.dll',
];
if (fs.existsSync(iconFile)) args.push(`/win32icon:${iconFile}`);
args.push(path.join(buildDir, 'launcher.cs'));
run(csc, args);
// 工作区若是低完整性（沙箱）目录，csc 产物会继承 Low 标签，启动后的进程写不了 LocalAppData 缓存。
run(path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'icacls.exe'), [outFile, '/setintegritylevel', 'M']);

// 4. 收拾中间产物
fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(zipFile, { force: true });
fs.rmSync(manifestFile, { force: true });

const kb = (fs.statSync(outFile).size / 1024).toFixed(0);
console.log(`\n已生成 ${outFile}（${kb} KB，需要系统已装 Node.js 22+）`);
