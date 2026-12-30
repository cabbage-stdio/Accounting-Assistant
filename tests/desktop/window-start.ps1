# Track the newly launched process from its first visible main window.
param(
    [Parameter(Mandatory=$true)][string]$Launcher,
    [switch]$KeepOpen
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class LedgerWindowProbe {
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect r);
    struct Rect { public int x,y,right,bottom; }

    public static void Test(string path, string caption, int x, int y, int width, int height, bool keepOpen) {
        var watch = Stopwatch.StartNew();
        using (var app = Process.Start(new ProcessStartInfo(path) { UseShellExecute=false })) {
            var window = IntPtr.Zero;
            while (window == IntPtr.Zero) {
                if (app.HasExited || watch.ElapsedMilliseconds >= 15000)
                    throw new Exception("No visible ledger window");
                app.Refresh();
                window = app.MainWindowHandle;
                if (window == IntPtr.Zero) Thread.Sleep(1);
            }
            var first = watch.ElapsedMilliseconds;
            int samples = 0;
            string previous = null;
            bool stable = true;
            while (true) {
                Rect r;
                if (app.HasExited || !IsWindowVisible(window) || !GetWindowRect(window,out r))
                    throw new Exception("Ledger window disappeared during startup");
                var pos = String.Format("{0},{1} {2}x{3}",r.x,r.y,r.right-r.x,r.bottom-r.y);
                long now = watch.ElapsedMilliseconds;
                samples++;
                if (pos != previous) {
                    Console.WriteLine("{0}ms: {1}", now, pos);
                    previous = pos;
                    stable &= r.x == x && r.y == y && r.right-r.x == width && r.bottom-r.y == height;
                }
                if (now-first >= 1200) break;
                Thread.Sleep(1);
            }
            Console.WriteLine("PID {0}, window {1}, {2} visible measurements", app.Id, window, samples);
            app.Refresh();
            if (app.MainWindowHandle != window || app.MainWindowTitle != caption)
                throw new Exception("Unexpected ledger window or title");
            if (!keepOpen) app.CloseMainWindow();
            if (!stable) throw new Exception("Unexpected startup window bounds");
        }
    }
}
'@
$area=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$width=[Math]::Min(1100, $area.Width-48)
$height=[Math]::Min(760, $area.Height-48)
$left=$area.X+[Math]::Floor(($area.Width-$width)/2)
$top=$area.Y+[Math]::Floor(($area.Height-$height)/2)
$title = [regex]::Match((Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\..\index.html') -Raw -Encoding UTF8),'<title>(.+?)</title>').Groups[1].Value
$previous = $env:ACCOUNTING_ASSISTANT_TEST_ROOT
$profile = $env:WEBVIEW2_USER_DATA_FOLDER
try {
    if (!$previous) {
        $testRoot = Join-Path ([IO.Path]::GetTempPath()) ("AA-probe-" + [guid]::NewGuid().ToString("N"))
        $env:ACCOUNTING_ASSISTANT_TEST_ROOT = $testRoot
    }
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $env:ACCOUNTING_ASSISTANT_TEST_ROOT 'WebView2'
    [LedgerWindowProbe]::Test((Resolve-Path -LiteralPath $Launcher).Path,$title,$left,$top,$width,$height,$KeepOpen.IsPresent)
} finally {
    $env:ACCOUNTING_ASSISTANT_TEST_ROOT = $previous
    $env:WEBVIEW2_USER_DATA_FOLDER = $profile
    if (!$previous -and !$KeepOpen -and (Test-Path -LiteralPath $testRoot)) {
        Start-Sleep -Seconds 2
        $dir = (Resolve-Path -LiteralPath $testRoot).Path
        if ($dir -eq $testRoot -and (Split-Path -Leaf $dir) -match '^AA-probe-[0-9a-f]{32}$') {
            Remove-Item -LiteralPath $dir -Recurse -Force
        }
    }
}
