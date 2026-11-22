param(
  [switch]$NoOpen
)

$ErrorActionPreference = "Stop"
$AppRoot = Split-Path -Parent $PSScriptRoot
$AppRoot = (Resolve-Path $AppRoot).Path
$DataRoot = if ($env:LKS_HOME) { $env:LKS_HOME } else { Join-Path $env:LOCALAPPDATA "LiuKanshan" }
$DataDir = Join-Path $DataRoot ".data"
$LogDir = Join-Path $DataRoot "logs"
$StatusFile = Join-Path $DataRoot "welcome-status.html"
$PidFile = Join-Path $DataRoot "agent-core.pid"
$NodeExe = Join-Path $AppRoot "app\runtime\node.exe"
$ServerJs = Join-Path $AppRoot "app\agent-core\server.js"
$Template = Join-Path $AppRoot "app\welcome.html"

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Test-AgentHealth {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri "http://127.0.0.1:3210/health"
    return ($response.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Test-PortListening {
  try {
    $connection = Get-NetTCPConnection -LocalPort 3210 -State Listen -ErrorAction Stop
    return [bool]$connection
  } catch {
    return $false
  }
}

function Escape-Html([string]$value) {
  if ($null -eq $value) { return "" }
  return ($value -replace "&", "&amp;" -replace "<", "&lt;" -replace ">", "&gt;" -replace '"', "&quot;")
}

function Write-StatusPage([string]$state, [string]$message, [string]$nodeText) {
  $health = if (Test-AgentHealth) { "Agent Core 已运行（http://127.0.0.1:3210）" } else { "Agent Core 未运行" }
  $extensionDir = Join-Path $AppRoot "app\extension"
  $manifest = Join-Path $extensionDir "manifest.json"
  $extensionText = if (Test-Path $manifest) { "扩展文件已就绪（需在浏览器开发者模式中手动加载）" } else { "扩展文件缺失" }
  $modelsFile = Join-Path $DataDir "models.json"
  $modelText = if (Test-Path $modelsFile) { "已检测到模型配置" } else { "尚未配置模型，请在首次向导或模型中心配置" }
  $dataText = "数据目录：$DataRoot"
  $html = Get-Content -LiteralPath $Template -Raw -Encoding UTF8
  $html = $html.Replace("@@STATE@@", (Escape-Html $state))
  $html = $html.Replace("@@MESSAGE@@", (Escape-Html $message))
  $html = $html.Replace("@@HEALTH@@", (Escape-Html $health))
  $html = $html.Replace("@@NODE@@", (Escape-Html $nodeText))
  $html = $html.Replace("@@EXTENSION@@", (Escape-Html $extensionText))
  $html = $html.Replace("@@EXTENSION_DIR@@", (Escape-Html $extensionDir))
  $html = $html.Replace("@@MODEL@@", (Escape-Html $modelText))
  $html = $html.Replace("@@DATA@@", (Escape-Html $dataText))
  $html = $html.Replace("@@LOG@@", (Escape-Html $LogDir))
  $html = $html.Replace("@@APP@@", (Escape-Html $AppRoot))
  Set-Content -LiteralPath $StatusFile -Value $html -Encoding UTF8
}

function Open-StatusPage {
  if (-not $NoOpen -and (Test-Path $StatusFile)) {
    Start-Process -FilePath $StatusFile | Out-Null
  }
}

if (-not (Test-Path -LiteralPath $ServerJs)) {
  Write-StatusPage "错误" "找不到 Agent Core：$ServerJs" "未启动"
  Open-StatusPage
  exit 1
}

$nodeText = ""
if (Test-Path -LiteralPath $NodeExe) {
  $nodePath = $NodeExe
} else {
  $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $nodeCommand) {
    Write-StatusPage "错误" "未找到 Node.js。安装包应包含 runtime\node.exe，请重新安装。" "未找到"
    Open-StatusPage
    exit 1
  }
  $nodePath = $nodeCommand.Source
}

try {
  $versionText = (& $nodePath --version).Trim()
  $major = [int]($versionText.TrimStart("v").Split(".")[0])
  $nodeText = "Node $versionText（$nodePath）"
  if ($major -lt 20) {
    Write-StatusPage "错误" "Node.js 版本过低，需要 20 或更高版本。" $nodeText
    Open-StatusPage
    exit 1
  }
} catch {
  Write-StatusPage "错误" "无法运行 Node.js：$nodePath" "版本检测失败"
  Open-StatusPage
  exit 1
}

if (Test-AgentHealth) {
  Write-StatusPage "已运行" "Agent Core 已在 3210 运行，本次不会重复启动。" $nodeText
  Open-StatusPage
  exit 0
}

if (Test-PortListening) {
  Write-StatusPage "端口冲突" "端口 3210 已被其他程序占用。请关闭占用程序，或运行诊断查看详情。" $nodeText
  Open-StatusPage
  exit 1
}

$env:LKS_DATA_DIR = $DataDir
$env:PORT = "3210"
$stdout = Join-Path $LogDir "agent-core.out.log"
$stderr = Join-Path $LogDir "agent-core.err.log"

$migrationLog = Join-Path $LogDir "migration.log"
$migrationScript = Join-Path $AppRoot "app\agent-core\scripts\migrate-data.js"
try {
  $migrationOutput = & $nodePath "`"$migrationScript`"" --apply 2>&1
  $migrationCode = $LASTEXITCODE
  ($migrationOutput | Out-String) | Set-Content -LiteralPath $migrationLog -Encoding UTF8
  if ($migrationCode -ne 0) {
    Write-StatusPage "数据迁移失败" "检测到数据结构升级失败，原数据已保留。请查看日志：$migrationLog" $nodeText
    Open-StatusPage
    exit 1
  }
} catch {
  Write-StatusPage "数据迁移失败" "无法执行数据迁移：$($_.Exception.Message)" $nodeText
  Open-StatusPage
  exit 1
}

try {
  $process = Start-Process -FilePath $nodePath -ArgumentList @("`"$ServerJs`"") -WorkingDirectory $DataRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  Set-Content -LiteralPath $PidFile -Value $process.Id -Encoding ASCII
} catch {
  Write-StatusPage "启动失败" "无法启动 Agent Core：$($_.Exception.Message)" $nodeText
  Open-StatusPage
  exit 1
}

$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 1000
  if (Test-AgentHealth) {
    $healthy = $true
    break
  }
  if ($process.HasExited) { break }
}

if ($healthy) {
  Write-StatusPage "启动成功" "Agent Core 已启动。接下来请在浏览器扩展页手动加载扩展，并打开知乎验证桌宠。" $nodeText
  Open-StatusPage
  exit 0
}

$tail = ""
if (Test-Path -LiteralPath $stderr) {
  $tail = (Get-Content -LiteralPath $stderr -Tail 20 -ErrorAction SilentlyContinue) -join " / "
}
Write-StatusPage "启动失败" "Agent Core 未在 30 秒内就绪。错误日志：$LogDir。$tail" $nodeText
Open-StatusPage
exit 1
