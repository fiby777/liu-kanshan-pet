param(
  [string]$Uninstaller = "C:\LKSTest\App\unins000.exe"
)
$ErrorActionPreference = "Stop"
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Uninstaller
$psi.Arguments = "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART"
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$process = [System.Diagnostics.Process]::Start($psi)
$process.WaitForExit()
Write-Output "exit=$($process.ExitCode)"
