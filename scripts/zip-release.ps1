param(
  [Parameter(Mandatory = $true)][string]$SourceDir,
  [Parameter(Mandatory = $true)][string]$Destination
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (Test-Path -LiteralPath $Destination) {
  Remove-Item -LiteralPath $Destination -Force
}

$source = (Resolve-Path -LiteralPath $SourceDir).Path.TrimEnd('\')
$parent = Split-Path -Parent $source
$rootName = Split-Path -Leaf $source
$archive = [System.IO.Compression.ZipFile]::Open(
  $Destination,
  [System.IO.Compression.ZipArchiveMode]::Create
)

try {
  Get-ChildItem -LiteralPath $source -Recurse -File | ForEach-Object {
    $full = $_.FullName
    $relative = $full.Substring($source.Length).TrimStart('\').Replace('\', '/')
    $entryName = "$rootName/$relative"
    $entry = $archive.CreateEntry($entryName, [System.IO.Compression.CompressionLevel]::Optimal)
    $entry.LastWriteTime = $_.LastWriteTime
    $input = [System.IO.File]::Open(
      $full,
      [System.IO.FileMode]::Open,
      [System.IO.FileAccess]::Read,
      [System.IO.FileShare]::ReadWrite
    )
    try {
      $output = $entry.Open()
      try {
        $input.CopyTo($output)
      } finally {
        $output.Dispose()
      }
    } finally {
      $input.Dispose()
    }
  }
} finally {
  $archive.Dispose()
}

Write-Output "ZIP_OK $Destination"
