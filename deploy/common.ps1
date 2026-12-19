# What start.ps1 and stop.ps1 share: where things are in the installed folder, and how to ask the
# running app whether it is up. Dot-sourced by both; not meant to be run on its own.
#
# Kept to plain ASCII: Windows PowerShell 5.1 reads a script without a byte order mark in the
# system's ANSI code page, so anything else would turn up mangled.

$ErrorActionPreference = 'Stop'

$AppDir = $PSScriptRoot
$Port = 8090
# The app listens on 127.0.0.1 only (server.address). The scripts address it by that and not by
# "localhost", which can resolve to ::1 first and find nothing listening there.
$BaseUrl = "http://127.0.0.1:$Port"
$BrowserUrl = "http://localhost:$Port/"

$Java = Join-Path $AppDir 'runtime\bin\java.exe'
$Jar = Join-Path $AppDir 'cashtracker.jar'
$LogDir = Join-Path $AppDir 'logs'
$PidFile = Join-Path $AppDir 'cashtracker.pid'

# Sends one request to the running app and answers with its status code and body, or $null if
# nothing answered. Goes through WebRequest rather than Invoke-WebRequest so that it can turn the
# proxy off: a system-wide (company) proxy has no business relaying a request to this machine, and
# Windows PowerShell 5.1's Invoke-WebRequest has no -NoProxy.
function Invoke-App {
    param(
        [Parameter(Mandatory)] [ValidateSet('GET', 'POST')] [string] $Method,
        [Parameter(Mandatory)] [string] $Path,
        [int] $TimeoutMs = 2000
    )
    $request = [System.Net.WebRequest]::Create("$BaseUrl$Path")
    $request.Method = $Method
    $request.Proxy = $null
    $request.Timeout = $TimeoutMs
    if ($Method -eq 'POST') { $request.ContentLength = 0 }
    try {
        $response = $request.GetResponse()
    } catch [System.Net.WebException] {
        # An error status (a health check answering DOWN with 503, say) still came from the app.
        $response = $_.Exception.Response
        if (-not $response) { return $null }
    }
    try {
        $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
        return [pscustomobject]@{ Status = [int]$response.StatusCode; Body = $reader.ReadToEnd() }
    } finally {
        $response.Close()
    }
}

# True once the app answers its health check with UP -- which it can only do once the context has
# started, Flyway included, since Spring Boot opens the port last.
function Test-AppUp {
    $answer = Invoke-App -Method GET -Path '/actuator/health'
    return [bool]($answer -and $answer.Status -eq 200 -and $answer.Body -match '"status"\s*:\s*"UP"')
}

# True if anything at all is listening on the app's port, whoever it is.
function Test-PortTaken {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $connect = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        if (-not $connect.AsyncWaitHandle.WaitOne(1000)) { return $false }
        $client.EndConnect($connect)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

# The process start.ps1 launched, if it is still running; otherwise $null. A process ID recorded
# in the PID file is only trusted while it still belongs to this folder's own java.exe: Windows
# reuses IDs, and the process that holds an old one now must not be mistaken for the app -- still
# less be killed as it.
function Get-AppProcess {
    if (-not (Test-Path $PidFile)) { return $null }
    $text = Get-Content $PidFile -Raw
    $id = 0
    if (-not $text -or -not [int]::TryParse($text.Trim(), [ref]$id)) { return $null }
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if (-not $process) { return $null }
    try { $path = $process.Path } catch { return $null }
    if (-not $path -or -not [string]::Equals($path, $Java, [StringComparison]::OrdinalIgnoreCase)) {
        return $null
    }
    return $process
}

# Names whatever is listening on the app's port, for an error message.
function Get-PortOwner {
    try {
        $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop |
            Select-Object -First 1
        $owner = Get-Process -Id $listener.OwningProcess -ErrorAction Stop
        return "$($owner.ProcessName) (PID $($owner.Id))"
    } catch {
        return 'another program'
    }
}
