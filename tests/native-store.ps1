# Build two synthetic pages in a private temporary folder, so neither the old nor new profile is real.
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$sandbox = Join-Path ([IO.Path]::GetTempPath()) ('AA-store-' + [guid]::NewGuid().ToString('N'))
$desktop = [IO.Directory]::CreateDirectory((Join-Path $sandbox 'desktop')).FullName
$output = [IO.Directory]::CreateDirectory((Join-Path $sandbox 'output')).FullName
$launcher = Join-Path $output '记账助手.exe'
foreach ($name in 'LedgerStore.cs','Launcher.cs','build.ps1','book.ico') {
    Copy-Item -LiteralPath (Join-Path $project "desktop\$name") -Destination $desktop
}
Copy-Item -Path (Join-Path $project 'output\microsoft.web.webview2.*.nupkg') -Destination $output
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class NativeProbe {
    public static string LastError;
    delegate bool Found(IntPtr h, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumThreadWindows(int id,Found callback,IntPtr data);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder sb,int len);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int msg, IntPtr a, IntPtr b);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent,Found callback,IntPtr data);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder sb,int len);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr a,StringBuilder b);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr a,string b);
    static bool Save(IntPtr dialog, string path) {
        bool done = false;
        EnumChildWindows(dialog, delegate(IntPtr child, IntPtr unused) {
            var text = new StringBuilder(1024);
            GetClassName(child,text,text.Capacity);
            if (text.ToString() != "Edit") return true;
            SendMessage(child,0x0D,(IntPtr)text.Capacity,text);
            if (!text.ToString().StartsWith("probe-file.")) return true;
            SendMessage(child,0x0C,IntPtr.Zero,path);
            SendMessage(child,0x0D,(IntPtr)text.Capacity,text);
            // Only confirm our test window after verifying the exact temporary destination.
            if (text.ToString() == path) done = PostMessage(dialog,0x111,(IntPtr)1,IntPtr.Zero);
            return false;
        }, IntPtr.Zero);
        return done;
    }
    public static bool Check(int id, string title, string path) {
        bool done = false;
        EnumThreadWindows(id, delegate(IntPtr h, IntPtr unused) {
            var sb = new StringBuilder(255);
            GetWindowText(h,sb,sb.Capacity);
            if (sb.ToString().StartsWith("FAIL")) LastError = sb.ToString();
            if (sb.ToString() != title) return true;
            done = String.IsNullOrEmpty(path) ? PostMessage(h,0x10,IntPtr.Zero,IntPtr.Zero) : Save(h,path);
            return false;
        }, IntPtr.Zero);
        return done;
    }
}
'@

function Build-TestPage([string]$script) {
    $page = '<!doctype html><meta charset="UTF-8"><title>Starting</title><script>' + $script + '</script>'
    [IO.File]::WriteAllText((Join-Path $sandbox 'index.html'), $page)
    & (Join-Path $desktop 'build.ps1') | Out-Null
}

function Test-LedgerPage([string]$caption, [string]$saveDialog, [string]$content) {
    if ($saveDialog) {
        $target = Join-Path $sandbox "模拟导出 01.$caption"
        $expected = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($content))
    }
    $info = New-Object System.Diagnostics.ProcessStartInfo($launcher)
    $info.UseShellExecute = $false
    $info.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    $info.EnvironmentVariables['ACCOUNTING_ASSISTANT_TEST_ROOT'] = $sandbox
    $info.EnvironmentVariables['WEBVIEW2_USER_DATA_FOLDER'] = Join-Path $sandbox 'WebView2'
    $process = [Diagnostics.Process]::Start($info)
    try {
        $watch = [Diagnostics.Stopwatch]::StartNew()
        do {
            Start-Sleep -Milliseconds 75
            $process.Refresh()
            foreach ($thread in $process.Threads) {
                if ($saveDialog) {
                    if ([NativeProbe]::Check($thread.Id,$saveDialog,$target)) {
                        Write-Output "PASS $saveDialog"
                        $saveDialog = ''
                    }
                    continue
                }
                if ($target) {
                    if (!(Test-Path -LiteralPath $target)) { break }
                    $bytes = [IO.File]::ReadAllBytes($target)
                    if ([Convert]::ToBase64String($bytes) -cne $expected) { throw "Incorrect $caption export" }
                    Write-Output "PASS $caption export $($bytes.Length) bytes"
                    $target = $null
                }
                if ([NativeProbe]::Check($thread.Id,$caption,$null)) { Write-Output "PASS $caption"; return }
            }
            if ([NativeProbe]::LastError) { throw [NativeProbe]::LastError }
        } while (!$process.HasExited -and $watch.Elapsed.TotalSeconds -lt 15)
        throw "Expected $caption, got $($process.MainWindowTitle)"
    } finally {
        if (!$process.WaitForExit(3000) -and $process.Path -eq $launcher) {
            $process.Kill()
            $process.WaitForExit()
        }
        $process.Dispose()
    }
}

try {
    Build-TestPage @'
localStorage.setItem('fixture','餐费')
document.title='Legacy'
'@
    Test-LedgerPage 'Legacy'
    Build-TestPage @'
function check(value, step) { if (!value) throw new Error(step) }
try {
  check(localStorage.getItem('fixture')==='餐费','Cross-build profile')
  const store = chrome.webview.hostObjects.sync.ledgerStore
  if (!store.Read()) {
    check(!store.ReadPrevious(),'Empty history')
    check(store.Write('','{"n":0}'),'Initial write')
    for (let n=1; n<=12; n++) check(store.Write(JSON.stringify({n:n-1}),JSON.stringify({n})),'Save')
    check(!store.Write('{"n":0}','{"n":1}'),'Stale write')
    check(store.ReadPrevious()==='{"n":11}','History')
    document.title='Saved'
  } else {
    check(store.Read()==='{"n":12}','Relaunch')
    const large = JSON.stringify({note:'虚构'.repeat(1200000)})
    check(store.Write(store.Read(),large) && store.Read()===large,'Large book')
    check(store.Write(large,store.ReadPrevious()) && store.Read()==='{"n":12}','Recovery')
    document.title='Recovered'
  }
} catch (error) { document.title = 'FAIL '+error.message }
'@
    Test-LedgerPage 'Saved'
    Test-LedgerPage 'Recovered'
    $history = Get-ChildItem -LiteralPath (Join-Path $sandbox 'Data\history') -File
    if ($history.Count -ne 10) { throw 'Unexpected snapshot count' }
    Write-Output 'PASS 10 snapshots'
    $exportScript = @'
const type = localStorage.getItem('format') || 'json'
localStorage.setItem('format','csv')
document.title = type
const content = type==='json' ? '{"note":"虚构午餐","fen":1500}' : '\uFEFF备注,金额\r\n虚构午餐,15.00\r\n'
setTimeout(()=>download('probe-file.' + type,content,type==='json'?'application/json':'text/csv;charset=utf-8'),300)
'@
    $frontend = Get-Content -LiteralPath (Join-Path $project 'files.js') -Raw -Encoding UTF8
    # The isolated export page loads files.js without app.js, which normally defines storageKey.
    Build-TestPage ("'use strict'; const storageKey = 'fixture';" + [Environment]::NewLine + $frontend + [Environment]::NewLine + $exportScript)
    Test-LedgerPage 'json' '导出账本备份' '{"note":"虚构午餐","fen":1500}'
    Test-LedgerPage 'csv' '导出流水明细' ("$([char]0xFEFF)备注,金额`r`n虚构午餐,15.00`r`n")
} finally {
    $dir = (Resolve-Path -LiteralPath $sandbox).Path
    if ($dir -eq $sandbox -and (Split-Path -Leaf $dir) -match '^AA-store-[0-9a-f]{32}$') {
        Start-Sleep -Seconds 1
        Remove-Item -LiteralPath $dir -Recurse -Force
    }
}
