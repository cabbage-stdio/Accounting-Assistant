using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("记账助手")]
[assembly: AssemblyProduct("记账助手")]
[assembly: AssemblyDescription("打开本机记账助手")]
[assembly: AssemblyVersion("1.9.0.0")]

internal static class Launcher
{
    [STAThread]
    private static int Main()
    {
        try
        {
            string root = Environment.GetEnvironmentVariable("ACCOUNTING_ASSISTANT_TEST_ROOT");
            if (String.IsNullOrEmpty(root))
                root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AccountingAssistant");
            else
                Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", Path.Combine(root, "WebView2"));
            string folder = Unpack(root);
            AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs args)
            {
                string name = new AssemblyName(args.Name).Name;
                if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms")
                    return null;
                return Assembly.LoadFrom(Path.Combine(folder, name + ".dll"));
            };
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            LedgerWindow.Run(root, folder);
            return Environment.ExitCode;
        }
        catch (Exception error)
        {
            ShowError(error);
            return 1;
        }
    }

    // 不同构建各用一个目录，更新时不替换其他窗口仍在使用的 DLL。
    private static string Unpack(string root)
    {
        var exe = Assembly.GetExecutingAssembly();
        string folder = Path.Combine(root, "Runtime", exe.ManifestModule.ModuleVersionId.ToString("N"));
        Directory.CreateDirectory(folder);
        foreach (string name in exe.GetManifestResourceNames())
        {
            // 只允许相对资源路径。目录段不能包含点、盘符或反斜杠。
            if (!Regex.IsMatch(name, @"\A(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\z"))
                throw new InvalidDataException("程序资源路径无效。");
            string path = Path.Combine(folder, name);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            byte[] bytes;
            using (var source = exe.GetManifestResourceStream(name))
            using (var buffer = new MemoryStream())
            {
                source.CopyTo(buffer);
                bytes = buffer.ToArray();
            }
            if (File.Exists(path) && File.ReadAllBytes(path).SequenceEqual(bytes)) continue;
            string temp = path + "." + Guid.NewGuid().ToString("N");
            try
            {
                File.WriteAllBytes(temp, bytes);
                if (File.Exists(path)) File.Replace(temp, path, null);
                else File.Move(temp, path);
            }
            catch (IOException)
            {
                // 首次双击两次，另一个窗口可能已经准备好同一份文件。
                if (!File.Exists(path) || !File.ReadAllBytes(path).SequenceEqual(bytes)) throw;
            }
            finally { File.Delete(temp); }
        }
        return folder;
    }

    internal static void ShowError(Exception error)
    {
        MessageBox.Show("未能打开记账助手。请检查项目文件和 WebView2 运行时。\n\n" + error.Message,
            "记账助手", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
}

internal static class LedgerWindow
{
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);

    private static Rectangle StartupBounds(Rectangle area)
    {
        int width = Math.Min(1100, area.Width - 48);
        int height = Math.Min(760, area.Height - 48);
        return new Rectangle(area.Left + (area.Width - width) / 2, area.Top + (area.Height - height) / 2, width, height);
    }

    internal static void Run(string root, string folder)
    {
        var page = new Uri(Path.Combine(folder, "index.html"));
        CoreWebView2Environment.SetLoaderDllFolderPath(folder);
        using (var window = new Form
        {
            AutoScaleMode = AutoScaleMode.None,
            StartPosition = FormStartPosition.Manual,
            Bounds = StartupBounds(Screen.PrimaryScreen.WorkingArea),
            BackColor = Color.FromArgb(17, 17, 19),
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath),
            Text = "记账助手"
        })
        {
            int dark = 1;
            DwmSetWindowAttribute(window.Handle, 20, ref dark, sizeof(int));
            window.FormClosed += delegate { Application.ExitThread(); };

            // 先在隐藏窗口里加载账本。Application.Run(window) 会提前显示窗体。
            window.BeginInvoke(new Action(() => LoadPage(window, page, root)));
            Application.Run();
        }
    }

    private static async void LoadPage(Form window, Uri page, string root)
    {
        try
        {
            var view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = window.BackColor };
            window.Controls.Add(view);
            string profile = Path.Combine(root, "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            await view.EnsureCoreWebView2Async(environment);
            var browser = view.CoreWebView2;
            browser.Settings.IsStatusBarEnabled = false;
            browser.NewWindowRequested += (sender, args) => args.Handled = true;
            browser.NavigationStarting += (sender, args) => args.Cancel = args.Uri != page.AbsoluteUri;
            browser.FrameNavigationStarting += (sender, args) => args.Cancel = true;
            browser.AddHostObjectToScript("ledgerStore", new LedgerStore(Path.Combine(root, "Data")));
            browser.DownloadStarting += (sender, args) => SaveExport(window, args, root);
            browser.DocumentTitleChanged += delegate { window.Text = browser.DocumentTitle; };
            browser.NavigationCompleted += (sender, args) =>
            {
                if (!args.IsSuccess)
                {
                    if (!window.Visible)
                        Fail(new InvalidOperationException("账本页面未能加载。"));
                    return;
                }
                if (window.Visible) return;
                window.Text = browser.DocumentTitle;
                window.Show();
                view.Focus();
            };
            view.Source = page;
        }
        catch (Exception error)
        {
            Fail(error);
        }
    }

    private static void SaveExport(Form window, CoreWebView2DownloadStartingEventArgs args, string root)
    {
        string extension = Path.GetExtension(args.ResultFilePath).ToLowerInvariant();
        if (!args.DownloadOperation.Uri.StartsWith("blob:") || (extension != ".json" && extension != ".csv"))
        {
            args.Cancel = true;
            return;
        }
        var deferral = args.GetDeferral();
        window.BeginInvoke(new Action(() =>
        {
            try
            {
                using (var dialog = new SaveFileDialog
                {
                    Title = extension == ".json" ? "导出账本备份" : "导出流水明细",
                    FileName = Path.GetFileName(args.ResultFilePath),
                    Filter = extension == ".json" ? "账本备份 (*.json)|*.json" : "流水明细 (*.csv)|*.csv",
                    RestoreDirectory = true
                })
                {
                    dialog.FileOk += (sender, e) =>
                    {
                        if (dialog.FileName.StartsWith(Path.Combine(root, "Data") + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                            !String.Equals(Path.GetExtension(dialog.FileName), extension, StringComparison.OrdinalIgnoreCase))
                        {
                            e.Cancel = true;
                            MessageBox.Show(window, "请在账本数据目录之外保存，并保留 " + extension + " 后缀。", "记账助手");
                        }
                    };
                    if (dialog.ShowDialog(window) == DialogResult.OK) args.ResultFilePath = dialog.FileName;
                    else args.Cancel = true;
                }
            }
            finally { deferral.Complete(); }
        }));
    }

    private static void Fail(Exception error)
    {
        Launcher.ShowError(error);
        Environment.ExitCode = 1;
        Application.ExitThread();
    }
}
