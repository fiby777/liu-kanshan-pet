param(
  [switch]$NoOpen
)

$ErrorActionPreference = "SilentlyContinue"
$AppRoot = Split-Path -Parent $PSScriptRoot
$AppRoot = (Resolve-Path $AppRoot).Path
$DataRoot = if ($env:LKS_HOME) { $env:LKS_HOME } else { Join-Path $env:LOCALAPPDATA "LiuKanshan" }
$DataDir = Join-Path $DataRoot ".data"
$LogDir = Join-Path $DataRoot "logs"
$Output = Join-Path $DataRoot "diagnostics.txt"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("刘看山 AI 桌宠 - 诊断报告")
$lines.Add("生成时间: $(Get-Date -Format s)")
$lines.Add("程序目录: $AppRoot")
$lines.Add("数据目录: $DataRoot")
$lines.Add("")

$windows = Get-CimInstance Win32_OperatingSystem
$lines.Add("系统: $($windows.Caption) $($windows.Version)")
$lines.Add("PowerShell: $($PSVersionTable.PSVersion)")
$lines.Add("架构: $env:PROCESSOR_ARCHITECTURE")

$nodeExe = Join-Path $AppRoot "app\runtime\node.exe"
if (Test-Path -LiteralPath $nodeExe) {
  $nodeVersion = (& $nodeExe --version 2>$null)
  $lines.Add("Node: $nodeVersion ($nodeExe)")
} else {
  $systemNode = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($systemNode) {
    $lines.Add("Node: $(& $systemNode.Source --version) ($($systemNode.Source)) - 未找到随包 Runtime")
  } else {
    $lines.Add("Node: 未找到")
  }
}

$healthText = "失败"
try {
  $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri "http://127.0.0.1:3210/health"
  if ($response.StatusCode -eq 200) { $healthText = "正常: $($response.Content)" }
} catch {
  $healthText = "失败: $($_.Exception.Message)"
}
$lines.Add("Agent Core /health: $healthText")

$portText = "未知"
try {
  $connections = Get-NetTCPConnection -LocalPort 3210 -State Listen -ErrorAction Stop
  $portText = ($connections | Select-Object -First 3 | ForEach-Object { "$($_.OwningProcess)" }) -join ","
} catch {
  $portText = "未监听"
}
$lines.Add("3210 监听 PID: $portText")

$extensionDir = Join-Path $AppRoot "app\extension"
$manifest = Join-Path $extensionDir "manifest.json"
$extensionCount = 0
if (Test-Path -LiteralPath $extensionDir) {
  $extensionCount = (Get-ChildItem -LiteralPath $extensionDir -Recurse -File | Measure-Object).Count
}
$lines.Add("扩展目录: $extensionDir (文件数: $extensionCount)")
$lines.Add("扩展 manifest: $([bool](Test-Path -LiteralPath $manifest))")

$dataWritable = $false
try {
  $probe = Join-Path $DataDir ".write-test"
  New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
  Set-Content -LiteralPath $probe -Value "ok" -Encoding ASCII
  $dataWritable = Test-Path -LiteralPath $probe
  Remove-Item -LiteralPath $probe -Force
} catch {}
$lines.Add("数据目录可写: $dataWritable")
$lines.Add("models.json: $([bool](Test-Path -LiteralPath (Join-Path $DataDir 'models.json')))")
$lines.Add("credentials.json: $([bool](Test-Path -LiteralPath (Join-Path $DataDir 'credentials.json')))")

$lines.Add("")
$lines.Add("最近 launcher 日志:")
if (Test-Path -LiteralPath (Join-Path $LogDir "agent-core.err.log")) {
  Get-Content -LiteralPath (Join-Path $LogDir "agent-core.err.log") -Tail 30 | ForEach-Object { $lines.Add($_) }
} else {
  $lines.Add("(无 agent-core.err.log)")
}

$lines | Set-Content -LiteralPath $Output -Encoding UTF8
Write-Host "诊断报告已生成: $Output"
Write-Host "报告不包含模型 Key、聊天正文、知识库正文或浏览器 Cookie。"
if (-not $NoOpen) { Start-Process -FilePath $Output | Out-Null }
