param(
  [switch]$Quiet
)

$ErrorActionPreference = "SilentlyContinue"
$AppRoot = Split-Path -Parent $PSScriptRoot
$AppRoot = (Resolve-Path $AppRoot).Path
$DataRoot = if ($env:LKS_HOME) { $env:LKS_HOME } else { Join-Path $env:LOCALAPPDATA "LiuKanshan" }
$PidFile = Join-Path $DataRoot "agent-core.pid"
$LogFile = Join-Path $DataRoot "logs\stop.log"
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $LogFile) | Out-Null

function Write-Note([string]$text) {
  if (-not $Quiet) { Write-Host $text }
  Add-Content -LiteralPath $LogFile -Value ("{0} {1}" -f (Get-Date).ToString("s"), $text) -Encoding UTF8
}

if (-not (Test-Path -LiteralPath $PidFile)) {
  Write-Note "Agent Core 未运行（未找到 PID 文件）。"
  exit 0
}

$processId = (Get-Content -LiteralPath $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1).Trim()
if (-not $processId) {
  Remove-Item -LiteralPath $PidFile -Force
  Write-Note "PID 文件为空，已清理。"
  exit 0
}

$processInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction SilentlyContinue
if (-not $processInfo) {
  Remove-Item -LiteralPath $PidFile -Force
  Write-Note "进程 $processId 已不存在，已清理 PID 文件。"
  exit 0
}

$expectedNode = Join-Path $AppRoot "app\runtime\node.exe"
$isOwnNode = $processInfo.ExecutablePath -and ($processInfo.ExecutablePath -ieq $expectedNode)
$isOurServer = $processInfo.CommandLine -and ($processInfo.CommandLine -match "app[\\/]+agent-core[\\/]+server\.js")
if (-not ($isOwnNode -and $isOurServer)) {
  Write-Note "PID $processId 不属于本应用，未停止。"
  exit 1
}

Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500
Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
Write-Note "Agent Core 已停止（PID $processId）。"
exit 0
