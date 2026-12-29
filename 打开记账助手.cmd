@echo off
setlocal
set "ledgerPage=%~dp0index.html"
set "ledgerEdge=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%ledgerEdge%" set "ledgerEdge=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%ledgerEdge%" goto browser
powershell.exe -NoLogo -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $url=[System.Uri]::new($env:ledgerPage).AbsoluteUri; Start-Process -FilePath $env:ledgerEdge -ArgumentList ('--app='+$url)"
if not errorlevel 1 exit /b 0
:browser
start "" "%ledgerPage%"
