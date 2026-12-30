$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$page = (Get-Item -LiteralPath (Join-Path $root 'index.html')).FullName
$outDir = [System.IO.Directory]::CreateDirectory((Join-Path $root 'output')).FullName
$exe = Join-Path $outDir '记账助手.exe'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}

$version = '1.0.3485.44'
$package = "microsoft.web.webview2.$version.nupkg"
$archive = Join-Path $outDir $package
if (-not (Test-Path -LiteralPath $archive)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/$package" -OutFile $archive
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne 'BC09150B179246AC90189649B13BE8E6B11B3AC200E817E18DF106E1F3CF489E') {
    throw "WebView2 SDK checksum mismatch: $archive"
}
$sdk = [System.IO.Directory]::CreateDirectory((Join-Path $outDir 'webview2')).FullName
$resources = @("/resource:$page,index.html")
$html = Get-Content -LiteralPath $page -Raw -Encoding UTF8
foreach ($link in [regex]::Matches($html, '<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"')) {
    $name = $link.Groups[1].Value
    # HTML uses forward slashes. Keep the same logical path in the embedded resources.
    if ($name -cnotmatch '\A(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:js|css|svg)\z') {
        throw "Unexpected asset: $name"
    }
    $asset = (Get-Item -LiteralPath (Join-Path $root $name)).FullName
    $resources += "/resource:$asset,$name"
    if ($name -eq 'src/import/pdf-reader.js') {
        # The PDF engine is loaded on demand, so it has no script tag in index.html.
        foreach ($extra in @('vendor/pdfjs/pdf-engine.js','vendor/pdfjs/pdfjs-LICENSE.txt')) {
            $file = (Get-Item -LiteralPath (Join-Path $root $extra)).FullName
            $resources += "/resource:$file,$extra"
        }
    }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($archive)
try {
    foreach ($name in @('lib/net462/Microsoft.Web.WebView2.Core.dll', 'lib/net462/Microsoft.Web.WebView2.WinForms.dll',
                         'runtimes/win-x64/native/WebView2Loader.dll', 'LICENSE.txt', 'NOTICE.txt')) {
        $entry = $zip.GetEntry($name)
        $target = Join-Path $sdk $entry.Name
        $stream = $entry.Open()
        try { $hash = (Get-FileHash -InputStream $stream).Hash } finally { $stream.Dispose() }
        if (!(Test-Path -LiteralPath $target) -or (Get-FileHash -LiteralPath $target).Hash -ne $hash) {
            [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
        }
        $resources += "/resource:$target,$($entry.Name)"
    }
} finally {
    $zip.Dispose()
}

& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
    "/reference:$sdk\Microsoft.Web.WebView2.Core.dll" "/reference:$sdk\Microsoft.Web.WebView2.WinForms.dll" `
    "/win32icon:$PSScriptRoot\book.ico" @resources "/out:$exe" `
    (Join-Path $PSScriptRoot 'Launcher.cs') (Join-Path $PSScriptRoot 'LedgerStore.cs')
if ($LASTEXITCODE -ne 0) { throw "C# compiler failed ($LASTEXITCODE)" }
Get-Item -LiteralPath $exe
