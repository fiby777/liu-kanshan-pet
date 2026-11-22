param(
  [string]$Installer = "C:\Users\郑铄林\Desktop\liu-kanshan-pet\release\LiuKanshan-Setup-0.39.0-x64.exe",
  [string]$InstallDir = "C:\LKSTest\App",
  [string]$Log = "C:\LKSTest\install.log"
)
$ErrorActionPreference = "Stop"
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Installer
$psi.Arguments = "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR=`"$InstallDir`" /LOG=`"$Log`""
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
$process = [System.Diagnostics.Process]::Start($psi)
Write-Host "pid=$($process.Id)"
$process.WaitForExit()
Write-Host "exit=$($process.ExitCode)"
