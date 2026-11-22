Add-Type -AssemblyName System.Windows.Forms
$ErrorActionPreference = "Stop"
$AppRoot = Split-Path -Parent $PSScriptRoot
$AppRoot = (Resolve-Path $AppRoot).Path
$ExtensionDir = @(
  (Join-Path $AppRoot "app\extension"),
  (Join-Path $AppRoot "extension")
) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1

if (-not $ExtensionDir) {
  [System.Windows.Forms.MessageBox]::Show("扩展目录不存在。请重新安装刘看山 AI 桌宠。", "刘看山 AI 桌宠")
  exit 1
}
Start-Process -FilePath explorer.exe -ArgumentList $ExtensionDir

$chrome = @(
  (Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"),
  (Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe"),
  (Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe")
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

$edge = @(
  (Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"),
  (Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe")
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

if ($chrome) {
  Start-Process -FilePath $chrome -ArgumentList "chrome://extensions/"
} elseif ($edge) {
  Start-Process -FilePath $edge -ArgumentList "edge://extensions/"
} else {
  Write-Host "未检测到 Chrome/Edge。请手动打开浏览器扩展页。"
}

Write-Host "请在浏览器扩展页开启开发者模式，选择“加载已解压的扩展”，目录："
Write-Host $ExtensionDir
Start-Sleep -Seconds 3
