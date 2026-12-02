param(
  [switch]$SkipInstaller,
  [switch]$SkipNpm
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$Root = $Root.Path
$BuildRoot = Join-Path $PSScriptRoot "build"
$Staging = Join-Path $BuildRoot "staging"
$InstallerOut = Join-Path $BuildRoot "installer"
$Release = Join-Path $Root "release"
$Cache = Join-Path $PSScriptRoot "cache"
$NodeZip = Join-Path $Cache "node-v20.20.2-win-x64.zip"
$Iscc = "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"

function Fail([string]$message) {
  Write-Error "[build-windows] $message"
  exit 1
}

function Copy-Tree([string]$source, [string]$destination, [string[]]$excludeNames = @()) {
  New-Item -ItemType Directory -Force -Path $destination | Out-Null
  foreach ($entry in Get-ChildItem -LiteralPath $source -Force) {
    if ($entry.Name -in $excludeNames) { continue }
    if ($entry.Extension -eq ".log") { continue }
    $target = Join-Path $destination $entry.Name
    if ($entry.PSIsContainer) {
      Copy-Tree $entry.FullName $target $excludeNames
    } else {
      Copy-Item -LiteralPath $entry.FullName -Destination $target -Force
    }
  }
}

function Copy-FileIfExists([string]$source, [string]$destination) {
  if (Test-Path -LiteralPath $source) {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination -Force
  }
}

function Assert-NoForbidden([string]$directory) {
  $forbidden = @(".env", ".data", "credentials.json", "api-token", "node_modules")
  foreach ($entry in Get-ChildItem -LiteralPath $directory -Recurse -Force -File) {
    if ($entry.Name -in @(".env", "credentials.json", "api-token")) {
      Fail "Forbidden file in staging: $($entry.FullName)"
    }
    if ($entry.Name -eq ".env.example") { continue }
    if ($entry.FullName -match "\\\.data\\") {
      Fail "Forbidden data dir in staging: $($entry.FullName)"
    }
  }
}

$manifest = Get-Content -LiteralPath (Join-Path $Root "manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$backend = Get-Content -LiteralPath (Join-Path $Root "agent-core\package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$versionInfo = Get-Content -LiteralPath (Join-Path $Root "version.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$version = [string]$manifest.version
if ($version -ne [string]$backend.version) {
  Fail "Version mismatch: manifest=$($manifest.version), backend=$($backend.version)"
}
foreach ($field in @("softwareVersion", "agentCoreVersion", "extensionVersion", "installerVersion")) {
  if ([string]$versionInfo.$field -ne $version) {
    Fail "Version mismatch: version.json.$field=$($versionInfo.$field), expected=$version"
  }
}
if (-not (Test-Path -LiteralPath $NodeZip)) {
  Fail "Missing Node archive: $NodeZip"
}
if (-not (Test-Path -LiteralPath $Iscc) -and -not $SkipInstaller) {
  Fail "Inno Setup not found: $Iscc"
}

Write-Host "[build-windows] Building $version"
Remove-Item -LiteralPath $BuildRoot -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $Staging, $InstallerOut, $Release | Out-Null

# 1. Extension
$extension = Join-Path $Staging "app\extension"
New-Item -ItemType Directory -Force -Path $extension | Out-Null
foreach ($file in @("manifest.json", "background.js", "COPYRIGHT.md", "README.md")) {
  Copy-FileIfExists (Join-Path $Root $file) (Join-Path $extension $file)
}
foreach ($dir in @("css", "js", "shared")) {
  Copy-Tree (Join-Path $Root $dir) (Join-Path $extension $dir)
}
Copy-Tree (Join-Path $Root "assets\character") (Join-Path $extension "assets\character")

# 2. Backend source (production dependencies installed later)
$backendOut = Join-Path $Staging "app\agent-core"
$backendExclude = @("node_modules", ".data", "test", ".git", ".env", "agent-core", "nohup.out")
Copy-Tree (Join-Path $Root "agent-core") $backendOut $backendExclude
Copy-Tree (Join-Path $Root "shared") (Join-Path $Staging "app\shared")

# 3. Node runtime
$nodeTemp = Join-Path $BuildRoot "node-runtime"
Expand-Archive -LiteralPath $NodeZip -DestinationPath $nodeTemp -Force
$nodeDir = Get-ChildItem -LiteralPath $nodeTemp -Directory | Select-Object -First 1
if (-not $nodeDir) { Fail "Node archive did not contain a directory" }
$runtime = Join-Path $Staging "app\runtime"
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
Copy-Item -LiteralPath (Join-Path $nodeDir.FullName "node.exe") -Destination (Join-Path $runtime "node.exe") -Force
Copy-FileIfExists (Join-Path $nodeDir.FullName "LICENSE") (Join-Path $Staging "LICENSES\Node.js-LICENSE.txt")

# 4. Scripts and first-run assets
Copy-Tree (Join-Path $PSScriptRoot "app\scripts") (Join-Path $Staging "scripts")
Copy-Item -LiteralPath (Join-Path $PSScriptRoot "app\welcome.html") -Destination (Join-Path $Staging "app\welcome.html") -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot "app\README_INSTALL.md") -Destination (Join-Path $Staging "README_INSTALL.md") -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot "app\README_DATA.txt") -Destination (Join-Path $Staging "README_DATA.txt") -Force
foreach ($doc in @("VERSIONING.md", "DATA_MIGRATION.md", "UPGRADE_GUIDE.md", "ROLLBACK_GUIDE.md")) {
  $docSource = Join-Path (Join-Path $Root "docs") $doc
  if (-not (Test-Path -LiteralPath $docSource)) { $docSource = Join-Path $Root $doc }
  if (-not (Test-Path -LiteralPath $docSource)) { Fail "Missing delivery doc: $doc" }
  Copy-Item -LiteralPath $docSource -Destination (Join-Path $Staging $doc) -Force
}
Copy-Item -LiteralPath (Join-Path $Root "version.json") -Destination (Join-Path $Staging "version.json") -Force
Copy-Item -LiteralPath (Join-Path $Root "version.json") -Destination (Join-Path (Join-Path $Staging "app") "version.json") -Force

$notices = @(
  "LiuKanshan AI Pet - Third Party Notices",
  "",
  "Node.js 20.20.2 - MIT-style license; see LICENSES/Node.js-LICENSE.txt",
  "Express 4.22.x - MIT",
  "dotenv 18.x - BSD-2-Clause",
  "p-queue 8.x - MIT",
  "",
  "Full dependency license texts are distributed by the npm packages in app/agent-core/node_modules."
) -join [Environment]::NewLine
Set-Content -LiteralPath (Join-Path $Staging "LICENSES\THIRD_PARTY_NOTICES.txt") -Value $notices -Encoding UTF8

# 5. Production dependencies
if (-not $SkipNpm) {
  $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if (-not $npm) { $npm = Get-Command npm -ErrorAction SilentlyContinue }
  if (-not $npm) { Fail "npm not found; cannot install production dependencies" }
  Push-Location $backendOut
  try {
    & $npm.Source ci --omit=dev --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { Fail "npm ci failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

Assert-NoForbidden $Staging

# 6. Extension ZIP
Add-Type -AssemblyName System.IO.Compression.FileSystem
$extensionZip = Join-Path $Release "LiuKanshan-Extension-$version.zip"
Remove-Item -LiteralPath $extensionZip -Force -ErrorAction SilentlyContinue
[System.IO.Compression.ZipFile]::CreateFromDirectory($extension, $extensionZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

if ($SkipInstaller) {
  Write-Host "[build-windows] Staging ready at $Staging"
  Write-Host "[build-windows] Extension ZIP: $extensionZip"
  exit 0
}

# 7. Inno Setup
$outputBase = "LiuKanshan-Setup-$version-x64"
& $Iscc "/DAppVersion=$version" "/DSourceDir=$Staging" "/DOutputDir=$InstallerOut" "/DOutputBaseFilename=$outputBase" (Join-Path $PSScriptRoot "installer.iss")
if ($LASTEXITCODE -ne 0) { Fail "ISCC failed with exit code $LASTEXITCODE" }

$setup = Join-Path $InstallerOut "$outputBase.exe"
if (-not (Test-Path -LiteralPath $setup)) { Fail "Installer output missing: $setup" }
$setupRelease = Join-Path $Release "$outputBase.exe"
Copy-Item -LiteralPath $setup -Destination $setupRelease -Force
Copy-Item -LiteralPath (Join-Path $Staging "README_INSTALL.md") -Destination (Join-Path $Release "README_INSTALL.md") -Force

$hashes = @()
foreach ($path in @($setupRelease, $extensionZip)) {
  $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
  $hashes += "$hash  $([System.IO.Path]::GetFileName($path))"
}
$hashes | Set-Content -LiteralPath (Join-Path $Release "SHA256SUMS.txt") -Encoding ASCII

$size = (Get-Item -LiteralPath $setupRelease).Length
Write-Host "[build-windows] OK"
Write-Host "Version: $version"
Write-Host "Installer: $setupRelease"
Write-Host "Installer bytes: $size"
Write-Host "Extension ZIP: $extensionZip"
$joinedHashes = $hashes -join ' | '
Write-Host "SHA256: $joinedHashes"
