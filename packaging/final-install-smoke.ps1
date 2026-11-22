$ErrorActionPreference = "Stop"
$launcher = "C:\LKSTest\App\scripts\launcher.ps1"
& $launcher -Quiet
Start-Sleep -Seconds 4
$pid1 = Get-Content "$env:LOCALAPPDATA\LiuKanshan\agent-core.pid" -ErrorAction Stop
$health1 = (Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:3210/health" -TimeoutSec 10).Content
& $launcher -Quiet
Start-Sleep -Seconds 3
$pid2 = Get-Content "$env:LOCALAPPDATA\LiuKanshan\agent-core.pid" -ErrorAction Stop
Write-Output "HEALTH=$health1"
Write-Output "PID1=$pid1"
Write-Output "PID2=$pid2"
if ($pid1 -ne $pid2) { throw "duplicate launcher changed PID" }
& "C:\LKSTest\App\scripts\stop.ps1" -Quiet
Start-Sleep -Seconds 2
if (Get-Process -Id $pid2 -ErrorAction SilentlyContinue) { throw "stop did not stop process" }
Write-Output "STOPPED=$pid2"
