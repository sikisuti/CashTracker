<#
.SYNOPSIS
    Stops the CashTracker that start.ps1 started.

.DESCRIPTION
    Asks the app to shut down (POST /actuator/shutdown), which lets Spring close down in order, and
    waits for the process to end. Only if it is still there after $ShutdownTimeoutSeconds is it
    killed -- on Windows that skips every shutdown hook, though SQLite still rolls back whatever
    transaction it cuts short.

    Exits with 1 when the app could not be stopped.
#>

. (Join-Path $PSScriptRoot 'common.ps1')

$ShutdownTimeoutSeconds = 20

$process = Get-AppProcess
$up = Test-AppUp

if (-not $process -and -not $up) {
    Remove-Item $PidFile -ErrorAction SilentlyContinue
    Write-Host 'CashTracker is not running.'
    exit 0
}

if ($up) {
    Write-Host 'Asking CashTracker to shut down...'
    $answer = Invoke-App -Method POST -Path '/actuator/shutdown' -TimeoutMs 5000
    if (-not $answer -or $answer.Status -ne 200) {
        Write-Host 'CashTracker did not accept the shutdown request.'
    }
}

$deadline = (Get-Date).AddSeconds($ShutdownTimeoutSeconds)
if ($process) {
    if (-not $process.WaitForExit($ShutdownTimeoutSeconds * 1000)) {
        Write-Host "Still running after $ShutdownTimeoutSeconds seconds; ending the process."
        Stop-Process -Id $process.Id -Force
        $process.WaitForExit(5000) | Out-Null
    }
} else {
    # Up, but not started from this folder (or its PID file is gone): nothing here may be killed,
    # so all there is to do is wait for the shutdown to take.
    while ((Test-PortTaken) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
    if (Test-PortTaken) {
        Write-Host "CashTracker did not stop, and it was not started from $AppDir, so it is left alone."
        exit 1
    }
}

Remove-Item $PidFile -ErrorAction SilentlyContinue
Write-Host 'CashTracker stopped.'
exit 0
