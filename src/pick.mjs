// 原生“选择文件夹”对话框。
// Windows 用 PowerShell 调 COM IFileOpenDialog（FOS_PICKFOLDERS），和资源管理器同一个现代选择框；
// 其它平台没有统一实现，返回 null 让调用方退回手输。

import { spawn } from 'node:child_process';

function psQuote(text) {
  return `'${String(text).replace(/'/g, "''")}'`;
}

/**
 * 打开系统文件夹选择框，返回绝对路径；用户取消返回 null。
 *
 * 对话框默认会开在界面窗口后面（界面是另一个进程，抢不到前台）。
 * 这里先建一个透明、置顶、不占任务栏的属主窗体，再让对话框以它为 Owner，
 * 弹出来就一定在最上面，用户不会以为“点了没反应”。
 */
export async function pickFolder({ title = '选择工程文件夹', initial = '' } = {}) {
  if (process.platform !== 'win32') return null;

  const script = [
    'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
    'Add-Type -AssemblyName System.Drawing | Out-Null',
    `Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class ModernFolderPicker {
    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    private class FileOpenDialog {}

    [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOpenDialog {
        [PreserveSig] int Show(IntPtr parent);
        void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex();
        void Advise(); void Unadvise();
        void SetOptions(uint fos); void GetOptions(out uint pfos);
        void SetDefaultFolder(IShellItem psi); void SetFolder(IShellItem psi);
        void GetFolder(out IShellItem ppsi); void GetCurrentSelection(out IShellItem ppsi);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel(); void SetFileNameLabel();
        void GetResult(out IShellItem ppsi);
    }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem {
        void BindToHandler(); void GetParent();
        void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    public static void EnableHighDpi() {
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch {}
        try { SetProcessDPIAware(); } catch {}
    }

    public static string Pick(IntPtr parent, string title, string initial) {
        var dialog = (IFileOpenDialog)new FileOpenDialog();
        uint options;
        dialog.GetOptions(out options);
        // FOS_PICKFOLDERS (0x20) | FOS_FORCEFILESYSTEM (0x40) | FOS_PATHMUSTEXIST (0x800)
        dialog.SetOptions(options | 0x20 | 0x40 | 0x800);
        if (!string.IsNullOrEmpty(title)) dialog.SetTitle(title);
        if (!string.IsNullOrEmpty(initial)) {
            try {
                Guid iid = typeof(IShellItem).GUID;
                IShellItem item;
                SHCreateItemFromParsingName(initial, IntPtr.Zero, ref iid, out item);
                dialog.SetFolder(item);
            } catch {}
        }
        int hr = dialog.Show(parent);
        if (hr != 0) return "";
        IShellItem result;
        dialog.GetResult(out result);
        string path;
        result.GetDisplayName(0x80058000, out path); // SIGDN_FILESYSPATH
        return path ?? "";
    }
}
"@`,
    '[ModernFolderPicker]::EnableHighDpi()',
    '$owner = New-Object System.Windows.Forms.Form',
    `$owner.Text = ${psQuote('Web Agent')}`,
    '$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None',
    '$owner.ShowInTaskbar = $false',
    '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
    '$owner.Size = New-Object System.Drawing.Size(1, 1)',
    '$owner.Opacity = 0',
    '$owner.TopMost = $true',
    '$owner.Show()',
    '$owner.Activate()',
    '[System.Windows.Forms.Application]::DoEvents()',
    `$picked = [ModernFolderPicker]::Pick($owner.Handle, ${psQuote(title)}, ${psQuote(initial)})`,
    // 输出走 base64：没有控制台的进程里 PowerShell 的控制台编码是系统 ANSI（中文机器上是 GBK），
    // 直接写中文路径会变成 UTF-8 解不出来的乱码，stat 失败就成了“不是文件夹”。
    'if ($picked) { [Console]::Out.Write([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($picked))) }',
    '$owner.Close()',
  ].join('\n');

  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const out = await new Promise((resolve) => {
    const child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded,
    ], { windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (c) => { text += c.toString('utf8'); });
    child.stderr.on('data', () => {});
    child.on('error', () => resolve(''));
    // close 而不是 exit：exit 可能早于最后一段 stdout 读进来，路径会被截断。
    child.on('close', () => resolve(text));
  });

  const picked = Buffer.from(out.trim(), 'base64').toString('utf8').trim();
  return picked || null;
}
