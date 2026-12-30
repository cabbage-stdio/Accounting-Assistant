param(
    [string]$Legacy = (Join-Path $PSScriptRoot '..\..\output\记账助手-1.6.0.exe'),
    [string]$Launcher
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

# Only read embedded assets. Do not launch either application or open any ledger.
function Read-LauncherResources([string]$File, [string]$Version) {
    $exe = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Get-Item -LiteralPath $File).FullName))
    if ($exe.GetName().Version.ToString() -ne $Version) { throw "Expected $Version in $File" }
    return $exe
}

$old = Read-LauncherResources $Legacy '1.6.0.0'
$scripts = foreach ($name in 'ledger.js','balances.js','book.js') {
    $reader = [IO.StreamReader]::new($old.GetManifestResourceStream($name))
    try { $reader.ReadToEnd() } finally { $reader.Dispose() }
}
$OutputEncoding = [Text.UTF8Encoding]::new($false)
($scripts -join "`n;`n") | node -e @'
const assert = require('node:assert/strict')
const old = {}
require('node:vm').runInNewContext(require('node:fs').readFileSync(0,'utf8'),old,{timeout:2000})
const load = name=>require(require('node:path').join(process.argv[1],'src','domain',name))
const Book = load('book.js'), Balances = load('balances.js'), Ledger = load('ledger.js')
const sample = old.Book.create()
const account = '招商银行'
sample.entries.push({id:'test',account,channel:'微信支付',source:'微信支付',type:'expense',
  date:'2026-06-30',time:'23:59',fen:1500,statsOnly:true,category:'',note:'虚构'})
const raw = JSON.stringify(sample)
assert.equal(old.Balances.forAccount(old.Book.validate(JSON.parse(raw)),account).fen,-1500)
const v1 = JSON.parse(raw)
const v2 = Book.validate(v1)
assert.equal(v1.version,1)
assert.equal(v2.version,2)
assert.ok(JSON.stringify(v1)===raw,'Reading v1 must leave the original entries unchanged')
const saved = JSON.stringify(v2)
const reopened = Book.validate(JSON.parse(saved))
assert.equal(Balances.forAccount(reopened,account).fen,0)
assert.equal(Ledger.summary(reopened.entries).expenseFen,1500)
assert.throws(()=>old.Book.validate(JSON.parse(saved)),/账本版本或结构不匹配/)
assert.throws(()=>Book.validate({...reopened,version:3}),/账本版本或结构不匹配/)
console.log('PASS v1 unchanged, v2 expense 1500 fen, balance delta -1500 (1.6) vs 0 (current), incompatible versions rejected')
'@ $project
if ($LASTEXITCODE -ne 0) { throw 'Ledger compatibility test failed' }

if ($Launcher) {
    $source = Get-Content -LiteralPath (Join-Path $project 'desktop\Launcher.cs') -Raw -Encoding UTF8
    $version = [regex]::Match($source, 'AssemblyVersion\("([\d.]+)"\)').Groups[1].Value
    $new = Read-LauncherResources $Launcher $version
    $html = Get-Content -LiteralPath (Join-Path $project 'index.html') -Raw -Encoding UTF8
    $assets = @('index.html','vendor/pdfjs/pdf-engine.js','vendor/pdfjs/pdfjs-LICENSE.txt')
    foreach ($link in [regex]::Matches($html, '<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"')) {
        $assets += $link.Groups[1].Value
    }
    foreach ($name in $assets) {
        $stream = $new.GetManifestResourceStream($name)
        if (!$stream) { throw "Missing resource: $name" }
        try { $hash = (Get-FileHash -InputStream $stream).Hash } finally { $stream.Dispose() }
        if ($hash -ne (Get-FileHash -LiteralPath (Join-Path $project $name)).Hash) { throw "Resource mismatch: $name" }
    }
    Write-Output "PASS ${version}: $($assets.Count) embedded web resources match source"
}
