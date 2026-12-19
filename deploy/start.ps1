<#
.SYNOPSIS
    Starts CashTracker in the background and opens it in the default browser.

.DESCRIPTION
    Runs the jar on the Java runtime bundled beside it, with no window of its own, waits until the
    app answers its health check and then opens the main page. Pressing it while the app is
    already up only opens the page.

    Before starting a jar it has not started before, it copies the database to
    %USERPROFILE%\.cashtracker\backups: a new version may bring a Flyway migration, and those only
    go forward. The newest $KeepBackups copies are kept.

    Exits with 1 when the app could not be started, so that the .cmd that runs it can keep its
    window open on the message.
#>

. (Join-Path $PSScriptRoot 'common.ps1')

$StartupTimeoutSeconds = 90
$KeepBackups = 10

# Where the app keeps its data: ${user.home}/.cashtracker in application.yml. Outside this folder on
# purpose, so that an upgrade replaces the folder without touching the data.
$DataDir = Join-Path $env:USERPROFILE '.cashtracker'
$Database = Join-Path $DataDir 'cashtracker.db'
$BackupDir = Join-Path $DataDir 'backups'
$LastJarFile = Join-Path $DataDir 'last-started-jar.sha256'

# What the JVM writes before Spring's own logging is up (or instead of it, when the JVM itself
# fails). The app's log proper is logs\cashtracker.log, see config\application.yml.
$StdOutFile = Join-Path $LogDir 'console.out.log'
$StdErrFile = Join-Path $LogDir 'console.err.log'
$AppLogFile = Join-Path $LogDir 'cashtracker.log'

function Open-App {
    Start-Process $BrowserUrl
}

# Says why the start went wrong. The JVM's own complaints (stderr) come whole; from the app's log
# only the last error, which is what failed this start since the log is kept across starts, and
# without its stack frames: what is left is Spring's failure report or the chain of "Caused by"
# messages, the last of which names the actual cause.
function Show-StartupFailure {
    if ((Test-Path $StdErrFile) -and (Get-Item $StdErrFile).Length -gt 0) {
        Write-Host ''
        Write-Host "--- $StdErrFile ---"
        Get-Content $StdErrFile -Tail 20 | Write-Host
    }
    if (-not (Test-Path $AppLogFile)) { return }
    $lines = @(Get-Content $AppLogFile)
    $lastError = -1
    for ($i = $lines.Count - 1; $i -ge 0; $i--) {
        # Case-sensitive: an exception message reading "...Exception: Error creating bean" would
        # pass for the level otherwise.
        if ($lines[$i] -cmatch '^\S+\s+ERROR\s') { $lastError = $i; break }
    }
    Write-Host ''
    if ($lastError -ge 0) {
        Write-Host "--- last error in $AppLogFile ---"
        $lines[$lastError..($lines.Count - 1)] |
            Where-Object { $_ -notmatch '^\s+at ' -and $_ -notmatch '^\s+\.\.\. \d+ ' } |
            Select-Object -First 30 |
            Write-Host
    } else {
        Write-Host "--- last lines of $AppLogFile ---"
        $lines | Select-Object -Last 15 | Write-Host
    }
}

# Copies the database aside when the jar about to start is not the one started last time. Nothing
# to copy on a first start; a jar nobody has a record of counts as new.
function Backup-DatabaseIfNewJar {
    $jarHash = (Get-FileHash $Jar -Algorithm SHA256).Hash
    $lastHash = ''
    if (Test-Path $LastJarFile) {
        $text = Get-Content $LastJarFile -Raw
        if ($text) { $lastHash = $text.Trim() }
    }
    if ($jarHash -eq $lastHash) { return }

    if (Test-Path $Database) {
        New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
        $backup = Join-Path $BackupDir ('cashtracker-{0:yyyyMMdd-HHmmss}.db' -f (Get-Date))
        Copy-Item $Database $backup
        Write-Host "New version: database backed up to $backup"
        # Named by timestamp, so the name sorts by age.
        Get-ChildItem $BackupDir -Filter 'cashtracker-*.db' |
            Sort-Object Name -Descending |
            Select-Object -Skip $KeepBackups |
            Remove-Item
    }
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    Set-Content -Path $LastJarFile -Value $jarHash -Encoding Ascii
}

function Wait-ForApp([System.Diagnostics.Process] $process) {
    Write-Host -NoNewline 'Waiting for CashTracker to start'
    $deadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-AppUp) {
            Write-Host ' up.'
            return $true
        }
        if ($process.HasExited) {
            # No exit code: a process Start-Process hands back after redirecting its output keeps
            # none, and what the log says is the more useful half anyway.
            Write-Host ''
            Write-Host 'CashTracker stopped while starting.'
            Remove-Item $PidFile -ErrorAction SilentlyContinue
            Show-StartupFailure
            return $false
        }
        Write-Host -NoNewline '.'
        Start-Sleep -Milliseconds 500
    }
    Write-Host ''
    Write-Host "CashTracker did not come up within $StartupTimeoutSeconds seconds."
    Write-Host "It is still running (PID $($process.Id)); stop it with 'Stop CashTracker'."
    Show-StartupFailure
    return $false
}

if (Test-AppUp) {
    Write-Host "CashTracker is already running at $BrowserUrl"
    Open-App
    exit 0
}

# Pressed again while an earlier start is still on its way up: wait for that one.
$process = Get-AppProcess
if (-not $process) {
    if (Test-PortTaken) {
        Write-Host "Port $Port is taken by $(Get-PortOwner), so CashTracker cannot start."
        exit 1
    }
    foreach ($required in @($Java, $Jar)) {
        if (-not (Test-Path $required)) {
            Write-Host "Missing $required -- this folder is not a complete CashTracker build."
            exit 1
        }
    }

    Backup-DatabaseIfNewJar

    New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
    # java.exe rather than javaw.exe, in a hidden console: a JVM that fails before Spring's logging
    # starts still has its error written to the redirected stderr. Start-Process hands the files
    # to the child as its own handles, so the app goes on writing to them after this script ends.
    # Native access is granted to the SQLite driver, which loads its own DLL: without it, Java 22+
    # warns on every start, and a later release is to refuse the load outright.
    $process = Start-Process -FilePath $Java `
        -ArgumentList @('--enable-native-access=ALL-UNNAMED', '-jar', "`"$Jar`"") `
        -WorkingDirectory $AppDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $StdOutFile `
        -RedirectStandardError $StdErrFile `
        -PassThru
    Set-Content -Path $PidFile -Value $process.Id -Encoding Ascii
}

if (-not (Wait-ForApp $process)) { exit 1 }

Write-Host "CashTracker is running at $BrowserUrl"
Open-App
exit 0
