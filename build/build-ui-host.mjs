// 编译独立界面宿主（WebView2）：build/ui-host.cs → build/ui-host/Web Agent UI.exe
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(root, 'build');
const webviewDir = path.join(buildDir, 'webview2');
const hostDir = path.join(buildDir, 'ui-host');
const csFile = path.join(buildDir, 'ui-host.cs');
const outFile = path.join(hostDir, 'Web Agent UI.exe');
const iconFile = path.join(buildDir, 'icon.ico');

const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
if (!fs.existsSync(csc)) throw new Error(`找不到 csc.exe：${csc}`);
if (!fs.existsSync(csFile)) throw new Error(`找不到 ${csFile}`);

const refs = [
  'System.dll',
  'System.Drawing.dll',
  'System.Windows.Forms.dll',
  path.join(webviewDir, 'Microsoft.Web.WebView2.Core.dll'),
  path.join(webviewDir, 'Microsoft.Web.WebView2.WinForms.dll'),
];
for (const ref of refs) {
  if (ref.includes(path.sep) && !fs.existsSync(ref)) throw new Error(`缺少引用：${ref}`);
}

fs.mkdirSync(hostDir, { recursive: true });
const args = ['/nologo', '/target:winexe', '/optimize+', `/out:${outFile}`];
if (fs.existsSync(iconFile)) args.push(`/win32icon:${iconFile}`);
for (const ref of refs) args.push(`/reference:${ref}`);
args.push(csFile);

const r = spawnSync(csc, args, { cwd: root, stdio: 'inherit' });
if (r.status !== 0) throw new Error(`csc 退出码 ${r.status}`);
// 低完整性目录里编出的宿主会继承 Low 标签，启动后写不了 LocalAppData，显式标成 Medium。
const r2 = spawnSync(path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'icacls.exe'), [outFile, '/setintegritylevel', 'M'], { cwd: root, stdio: 'inherit' });
if (r2.status !== 0) throw new Error(`icacls 退出码 ${r2.status}`);

// WebView2 的托管/本机 DLL 必须和宿主 exe 放在同一目录
for (const name of fs.readdirSync(webviewDir)) {
  if (name.toLowerCase().endsWith('.exe')) continue;
  fs.copyFileSync(path.join(webviewDir, name), path.join(hostDir, name));
}

console.log(`已生成 ${outFile}`);
