// Web Agent 的轻量启动器。
// 不带 Node 运行时：把程序本体嵌进 exe，启动时解到本地缓存，再用系统已装的 node 跑。
// 用 C# 5 语法编译（Windows 自带的 csc.exe），产物两百 KB 左右。
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("Web Agent")]
[assembly: AssemblyProduct("Web Agent")]
[assembly: AssemblyCompany("Web Agent contributors")]
[assembly: AssemblyDescription("用网页版 DeepSeek / Gemini 驱动本机编程循环")]
[assembly: AssemblyCopyright("AGPL-3.0")]
[assembly: AssemblyVersion("1.2.0.0")]
[assembly: AssemblyFileVersion("1.2.0.0")]

static class Launcher
{
    // 和 package.json 的版本保持一致；缓存目录还会拼上 payload 的哈希，
    // 所以重新打包、代码变了也会自动解到新目录，不会跑到旧缓存。
    const string Version = "1.2.0";
    const string Payload = "payload.zip";
    static string manifestDigest;
    static string manifestText;

    static int Main(string[] args)
    {
        try { Console.OutputEncoding = Encoding.UTF8; } catch { }

        byte[] payload;
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(Payload))
        {
            if (s == null) { Fail("exe 里没有找到程序数据"); return 1; }
            using (MemoryStream ms = new MemoryStream())
            {
                s.CopyTo(ms);
                payload = ms.ToArray();
            }
        }

        string hash;
        using (SHA256 sha = SHA256.Create())
        {
            byte[] digest = sha.ComputeHash(payload);
            var sb = new StringBuilder();
            // 目录哈希用 8 字节（16 位 hex）：4 字节太短，容易撞出同名缓存目录造成缓存投毒。
            for (int i = 0; i < 8; i++) sb.Append(digest[i].ToString("x2"));
            hash = sb.ToString();
            manifestDigest = ByteHex(digest);
        }

        // 缓存清单由打包脚本生成并作为独立资源嵌在 exe 里（不进 payload，避免哈希自指）：
        // 第一行是 payload 的 sha256，其余行是每个文件的 sha256 与相对路径。
        // 它不在缓存目录里，篡改缓存的人改不掉比对基准。
        using (Stream ms = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.manifest"))
        {
            if (ms == null) { Fail("exe 里没有找到缓存清单"); return 1; }
            using (StreamReader reader = new StreamReader(ms, Encoding.UTF8))
            {
                manifestText = reader.ReadToEnd();
            }
        }
        string[] manifestLines = manifestText.Replace("\r\n", "\n").Split('\n');
        if (manifestLines.Length < 2 || manifestLines[0].Trim() != manifestDigest)
        {
            Fail("缓存清单与程序数据不匹配，打包可能损坏了");
            return 1;
        }

        string root = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "WebAgent", "runtime", Version + "-" + hash);
        string entry = Path.Combine(root, "web-agent.mjs");

        // 每次启动都校验缓存：清单必须和本 exe 的 payload 摘要一致，清单里每个文件
        // （至少包含入口脚本）的哈希都要对得上；任何一项不对就删掉重解压，不信旧缓存。
        if (!File.Exists(entry) || !VerifyCache(root, manifestText))
        {
            try
            {
                Extract(payload, root);
                if (!VerifyCache(root, manifestText))
                {
                    throw new IOException("解压后的缓存完整性校验失败");
                }
            }
            catch (Exception ex)
            {
                Fail("解压程序本体失败：" + ex.Message + "\n目录：" + root);
                return 1;
            }
        }

        string oldNode;
        string node = FindNode(out oldNode);
        if (node == null)
        {
            string extra = oldNode == null
                ? ""
                : "\n检测到旧版 Node.js：" + oldNode + "（需要 22 或更高版本）。";
            Fail("没找到可用的 Node.js 22。" + extra
                + "\n这个版本不捆绑运行时，需要先装 Node.js 22 或更高版本：https://nodejs.org/\n装好后重新双击 Web Agent.exe 即可。");
            return 1;
        }

        var psi = new ProcessStartInfo(node);
        psi.Arguments = Quote(entry) + (args.Length > 0 ? " " + JoinArgs(args) : "");
        psi.WorkingDirectory = Environment.CurrentDirectory;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;

        try
        {
            using (Process p = Process.Start(psi))
            {
                p.WaitForExit();
                return p.ExitCode;
            }
        }
        catch (Exception ex)
        {
            Fail("启动 Node 失败：" + ex.Message);
            return 1;
        }
    }

    static void Extract(byte[] payload, string root)
    {
        // 解压目录建在 root 同一卷上：跨盘时 Directory.Move 会直接抛 IOException
        string parent = Path.GetDirectoryName(root.TrimEnd(Path.DirectorySeparatorChar));
        if (string.IsNullOrEmpty(parent)) parent = Path.GetTempPath();
        Directory.CreateDirectory(parent);
        string name = "web-agent-" + Guid.NewGuid().ToString("N");
        string tmpZip = Path.Combine(parent, name + ".zip");
        string tmpDir = Path.Combine(parent, name);
        try
        {
            File.WriteAllBytes(tmpZip, payload);
            ZipFile.ExtractToDirectory(tmpZip, tmpDir);

            Directory.CreateDirectory(parent);
            if (Directory.Exists(root))
            {
                // 另一个实例刚好先解完且完整，直接用它的；否则删掉重解。
                if (VerifyCache(root, manifestText)) return;
                Directory.Delete(root, true);
            }
            try
            {
                Directory.Move(tmpDir, root);
            }
            catch
            {
                if (!VerifyCache(root, manifestText)) throw;
            }
        }
        finally
        {
            TryDelete(tmpZip);
            TryDeleteDir(tmpDir);
        }
    }

    static string ByteHex(byte[] bytes)
    {
        var sb = new StringBuilder(bytes.Length * 2);
        for (int i = 0; i < bytes.Length; i++) sb.Append(bytes[i].ToString("x2"));
        return sb.ToString();
    }

    static string Sha256File(string file)
    {
        using (SHA256 sha = SHA256.Create())
        using (FileStream fs = File.OpenRead(file))
        {
            return ByteHex(sha.ComputeHash(fs));
        }
    }

    // 缓存清单由打包脚本生成并嵌在 exe 里：第一行是 payload 的 sha256，之后每行 "<sha256>  <相对路径>"。
    // 目录哈希只能防“不同版本撞名”，这里要防的是缓存里的文件被替换或篡改。
    static bool VerifyCache(string root, string manifest)
    {
        if (string.IsNullOrEmpty(manifest) || string.IsNullOrEmpty(manifestDigest)) return false;
        try
        {
            if (!File.Exists(Path.Combine(root, "web-agent.mjs"))) return false;
            string[] lines = manifest.Replace("\r\n", "\n").Split('\n');
            if (lines.Length < 2 || lines[0].Trim() != manifestDigest) return false;
            string fullRoot = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            bool sawEntry = false;
            for (int i = 1; i < lines.Length; i++)
            {
                string line = lines[i].Trim();
                if (line.Length == 0) continue;
                int sep = line.IndexOf("  ", StringComparison.Ordinal);
                if (sep != 64) return false;
                string hash = line.Substring(0, 64).ToLowerInvariant();
                string rel = line.Substring(sep + 2).Replace('/', Path.DirectorySeparatorChar);
                string file = Path.GetFullPath(Path.Combine(root, rel));
                if (!file.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase)) return false;
                if (!File.Exists(file)) return false;
                if (rel == "web-agent.mjs") sawEntry = true;
                if (Sha256File(file) != hash) return false;
            }
            return sawEntry;
        }
        catch { return false; }
    }

    static string FindNode(out string oldVersion)
    {
        oldVersion = null;
        // 先查 PATH：用户自己装的 Node 通常比系统目录里的新，需要 >= 22
        string pathVar = Environment.GetEnvironmentVariable("PATH");
        if (!string.IsNullOrEmpty(pathVar))
        {
            string[] parts = pathVar.Split(';');
            foreach (string dir in parts)
            {
                if (string.IsNullOrEmpty(dir)) continue;
                // PATH 里带引号的目录（如 "C:\Program Files\nodejs"）先去掉引号
                string clean = dir.Trim().Trim('"');
                if (clean.Length == 0) continue;
                // 相对目录（如 "."、"..\node"）的内容可由任何进程替换，不从那里找 Node。
                if (!Path.IsPathRooted(clean)) continue;
                try
                {
                    string p = Path.GetFullPath(Path.Combine(clean, "node.exe"));
                    if (!File.Exists(p)) continue;
                    string ver = NodeVersion(p);
                    if (IsNode22Version(ver)) return p;
                    if (oldVersion == null && ver != null) oldVersion = ver;
                }
                catch { }
            }
        }

        string[] direct =
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe"),
        };
        foreach (string p in direct)
        {
            if (!File.Exists(p)) continue;
            string ver = NodeVersion(p);
            if (IsNode22Version(ver)) return p;
            if (oldVersion == null && ver != null) oldVersion = ver;
        }
        return null;
    }

    // 返回 "v20.11.0" 这类版本串；拿不到或超时返回 null。
    static string NodeVersion(string exe)
    {
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exe;
            psi.Arguments = "--version";
            psi.UseShellExecute = false;
            psi.RedirectStandardOutput = true;
            psi.CreateNoWindow = true;
            using (Process p = Process.Start(psi))
            {
                // 先异步读输出再等退出：同步 ReadToEnd() 会在子进程挂住时永久阻塞
                System.Threading.Tasks.Task<string> reading = p.StandardOutput.ReadToEndAsync();
                if (!p.WaitForExit(3000))
                {
                    try { p.Kill(); } catch { }
                    return null;
                }
                if (p.ExitCode != 0) return null;
                string text = (reading.Wait(1000) ? reading.Result : "").Trim();
                return text.StartsWith("v") ? text : null;
            }
        }
        catch { return null; }
    }

    static bool IsNode22Version(string text)
    {
        if (text == null || !text.StartsWith("v")) return false;
        int idx = text.IndexOf('.');
        if (idx < 0) return false;
        int major;
        return int.TryParse(text.Substring(1, idx - 1), out major) && major >= 22;
    }

    static string JoinArgs(string[] args)
    {
        var sb = new StringBuilder();
        for (int i = 0; i < args.Length; i++)
        {
            if (i > 0) sb.Append(' ');
            sb.Append(Quote(args[i]));
        }
        return sb.ToString();
    }

    // CreateProcess 的转义规则：反斜杠只在引号前加倍，引号用 \" 表示。
    static string Quote(string s)
    {
        if (s.Length > 0 && s.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return s;
        var sb = new StringBuilder("\"");
        int backslashes = 0;
        foreach (char c in s)
        {
            if (c == '\\') { backslashes++; continue; }
            if (c == '"')
            {
                sb.Append('\\', backslashes * 2 + 1);
                sb.Append('"');
            }
            else
            {
                if (backslashes > 0) sb.Append('\\', backslashes);
                sb.Append(c);
            }
            backslashes = 0;
        }
        if (backslashes > 0) sb.Append('\\', backslashes * 2);
        sb.Append('"');
        return sb.ToString();
    }

    static void TryDelete(string file)
    {
        try { if (File.Exists(file)) File.Delete(file); } catch { }
    }

    static void TryDeleteDir(string dir)
    {
        try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
    }

    // 打包成 winexe，双击时没有控制台：错误用弹窗说，别静默失败。
    static void Fail(string message)
    {
        Console.Error.WriteLine(message);
        try { MessageBox.Show(message, "Web Agent", MessageBoxButtons.OK, MessageBoxIcon.Error); } catch { }
    }
}
