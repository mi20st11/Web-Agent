// Web Agent 的独立界面宿主（WebView2）。
// 不寄居在被控的 Edge/Chrome AI 浏览器里：切换浏览器只换底层 CDP 浏览器，
// 这个窗口全程不关、不重启，界面 SSE 不断线。
// 编译：csc /target:winexe /win32icon:build/icon.ico /reference:build/webview2/Microsoft.Web.WebView2.Core.dll
//       /reference:build/webview2/Microsoft.Web.WebView2.WinForms.dll
//       /reference:System.dll /reference:System.Drawing.dll /reference:System.Windows.Forms.dll
//       /out:"build/ui-host/Web Agent UI.exe" build/ui-host.cs
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace WebAgentUiHost
{
    static class Program
    {
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

        static void EnableHighDpi()
        {
            try
            {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
                if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
            }
            catch { /* Windows 10 1703 以前降级 */ }
            try { SetProcessDPIAware(); } catch { }
        }

        static bool IsLoopbackHttpUrl(string raw)
        {
            Uri uri;
            if (!Uri.TryCreate(raw, UriKind.Absolute, out uri)) return false;
            if (uri.Scheme != Uri.UriSchemeHttp) return false;
            if (!string.IsNullOrEmpty(uri.UserInfo)) return false;
            if (uri.AbsolutePath != "/") return false;
            if (!string.IsNullOrEmpty(uri.Query) || !string.IsNullOrEmpty(uri.Fragment)) return false;
            return uri.IsLoopback;
        }

        // 界面只允许停在同源的本地服务上：防止页面被引导到外部网站后拿到令牌/操作宿主。
        internal static bool IsSameOrigin(Uri expected, string raw)
        {
            Uri target;
            if (!Uri.TryCreate(raw, UriKind.Absolute, out target)) return false;
            return Uri.Compare(expected, target, UriComponents.SchemeAndServer, UriFormat.Unescaped, StringComparison.OrdinalIgnoreCase) == 0;
        }

        [STAThread]
        static void Main(string[] args)
        {
            EnableHighDpi();
            if (args.Length < 1 || !IsLoopbackHttpUrl(args[0]))
            {
                MessageBox.Show("用法：Web Agent UI.exe <界面地址>", "Web Agent");
                return;
            }
            string url = args[0];
            string stateFile = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WebAgent", "web-agent-ui-host.txt");
            // 已有宿主在跑：把那个窗口叫到前台，然后退出（重复双击 exe 不再攒出一排窗口）。
            try
            {
                if (File.Exists(stateFile))
                {
                    string[] lines = File.ReadAllLines(stateFile);
                    int pid;
                    if (lines.Length >= 1 && int.TryParse(lines[0], out pid) && pid != Process.GetCurrentProcess().Id)
                    {
                        using (var other = Process.GetProcessById(pid))
                        {
                            string selfName = Process.GetCurrentProcess().ProcessName;
                            if (!other.HasExited
                                && string.Equals(other.ProcessName, selfName, StringComparison.OrdinalIgnoreCase)
                                && other.MainWindowHandle != IntPtr.Zero)
                            {
                                ShowWindow(other.MainWindowHandle, 9 /* SW_RESTORE */);
                                SetForegroundWindow(other.MainWindowHandle);
                                return;
                            }
                        }
                    }
                }
            }
            catch { /* 旧宿主刚退出或没权限，照常开新窗口 */ }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var form = new HostForm(url, stateFile))
            {
                try
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(stateFile));
                    File.WriteAllLines(stateFile, new[] { Process.GetCurrentProcess().Id.ToString(), url });
                }
                catch { /* 状态文件只是给重复启动聚焦用，写不了不影响界面 */ }
                Application.Run(form);
            }
        }
    }

    sealed class HostForm : Form
    {
        readonly string _url;
        readonly string _stateFile;
        readonly WebView2 _view = new WebView2();

        public HostForm(string url, string stateFile)
        {
            _url = url;
            _stateFile = stateFile;
            Text = "Web Agent";
            float scale = 1f;
            try { using (var g = CreateGraphics()) { if (g.DpiX > 0) scale = g.DpiX / 96f; } } catch { }
            Rectangle work = Screen.FromPoint(Cursor.Position).WorkingArea;
            ClientSize = new Size(
                Math.Min((int)Math.Round(1180 * scale), Math.Max(640, work.Width - 40)),
                Math.Min((int)Math.Round(760 * scale), Math.Max(480, work.Height - 40)));
            MinimumSize = new Size(
                Math.Min((int)Math.Round(820 * scale), work.Width),
                Math.Min((int)Math.Round(560 * scale), work.Height));
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(28, 30, 34);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { /* 无图标 */ }
            string userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WebAgent", "ui");
            _view.Dock = DockStyle.Fill;
            _view.DefaultBackgroundColor = Color.FromArgb(28, 30, 34);
            Controls.Add(_view);
            Load += async (s, e) =>
            {
                try
                {
                    var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
                    await _view.EnsureCoreWebView2Async(env);
                    var core = _view.CoreWebView2;
                    core.Settings.AreDevToolsEnabled = false;
                    core.Settings.IsStatusBarEnabled = false;
                    // 界面的 GitHub 链接等外链用系统默认浏览器打开，不在宿主里新开窗口。
                    core.NewWindowRequested += (sender, ev) =>
                    {
                        ev.Handled = true;
                        Uri target;
                        if (Uri.TryCreate(ev.Uri, UriKind.Absolute, out target)
                            && (target.Scheme == Uri.UriSchemeHttp || target.Scheme == Uri.UriSchemeHttps))
                        {
                            try { Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true }); }
                            catch { /* 没有默认浏览器时忽略 */ }
                        }
                    };
                    Uri home = new Uri(_url);
                    core.NavigationStarting += (sender, ev) =>
                    {
                        if (Program.IsSameOrigin(home, ev.Uri)) return;
                        ev.Cancel = true;
                        Uri target;
                        if (Uri.TryCreate(ev.Uri, UriKind.Absolute, out target)
                            && (target.Scheme == Uri.UriSchemeHttp || target.Scheme == Uri.UriSchemeHttps))
                        {
                            try { Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true }); }
                            catch { /* 没有默认浏览器时忽略 */ }
                        }
                    };
                    core.Navigate(_url);
                }
                catch (Exception ex)
                {
                    MessageBox.Show("界面初始化失败：" + ex.Message, "Web Agent");
                    Close();
                }
            };
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            try
            {
                // 只删自己写的状态文件：别的实例可能已经接管了这个文件
                if (File.Exists(_stateFile))
                {
                    string[] lines = File.ReadAllLines(_stateFile);
                    int pid;
                    if (lines.Length >= 1 && int.TryParse(lines[0], out pid) && pid == Process.GetCurrentProcess().Id)
                    {
                        File.Delete(_stateFile);
                    }
                }
            }
            catch { /* 忽略 */ }
            base.OnFormClosed(e);
        }
    }
}
