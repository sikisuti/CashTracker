<#
.SYNOPSIS
    Builds the folder CashTracker is installed from: target\dist\CashTracker, and a zip of it.

.DESCRIPTION
    Runs the Maven build (frontend included, tests included unless -SkipTests), trims a Java runtime
    out of the JDK with jlink, and puts the two beside the start and stop scripts and the
    installation's own config. The folder needs nothing else on the machine -- no Java, no Node.

    That folder is wiped by the next build, so the app is not meant to run from it: -InstallTo
    copies it to where it is to live, or the folder can be copied there by hand. The data is not in
    it either way: it lives in %USERPROFILE%\.cashtracker.

.PARAMETER JdkHome
    The JDK that builds the jar and whose jlink builds the runtime, and so the Java version the app
    will run on (25 or later, the release pom.xml compiles for). Defaults to JAVA_HOME; Maven is run
    with JAVA_HOME pointed at it, so the two cannot be different JDKs.

.PARAMETER SkipTests
    Passes -DskipTests to Maven.

.PARAMETER InstallTo
    After building, installs the result into this folder, e.g. C:\Apps\CashTracker: creates it if
    need be, or, if it holds an installation already, stops that one if it is running, replaces its
    program files and starts it again. Its config\ and logs\ are kept, and so is anything else in it
    the build did not put there. A folder holding something other than an installation is refused.
#>
param(
    [string] $JdkHome = $env:JAVA_HOME,
    [switch] $SkipTests,
    [string] $InstallTo
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path $PSScriptRoot -Parent
$DistRoot = Join-Path $RepoRoot 'target\dist'
$AppDir = Join-Path $DistRoot 'CashTracker'

# The <java.version> in pom.xml: the jar is compiled for that release, so neither the JDK building it
# nor the runtime linked to run it may be older.
$RequiredJavaMajor = 25

# What the app needs of the JDK: every module jdeps finds referenced from the jar's own classes and
# the libraries in BOOT-INF\lib, plus three it cannot see, being loaded as services or through the
# file system API rather than referenced. Re-run jdeps when a dependency is added (CLAUDE.md says
# how): a module left out shows only when the code needing it runs.
$Modules = @(
    'java.base',
    'java.compiler',
    'java.desktop',        # POI (java.awt for cell and font metrics), java.beans for Spring
    'java.instrument',
    'java.logging',
    'java.management',     # JMX, and Actuator
    'java.naming',         # Tomcat, Hibernate
    'java.net.http',
    'java.prefs',
    'java.rmi',
    'java.scripting',
    'java.security.jgss',
    'java.sql',
    'java.sql.rowset',
    'java.transaction.xa',
    'java.xml',
    'java.xml.crypto',     # POI's OOXML signatures
    'jdk.jfr',             # Spring's startup recording
    'jdk.management',
    'jdk.unsupported',     # sun.misc.Unsafe, for Hibernate's bytecode tooling and others
    # Not found by jdeps:
    'jdk.charsets',        # code pages beyond the handful java.base carries
    'jdk.localedata',      # Hungarian formats (POI formats cells in the default locale), see --include-locales
    'jdk.zipfs'            # zip file systems, which Spring Boot's jar handling may open
)
# Of jdk.localedata, only what this machine's locale and the fallback need; all of it is ~10 MB.
$Locales = 'en,hu'

# What an installation is made of, as against what it gathers while in use (config\, logs\, the PID
# file): the items -InstallTo replaces, and the only ones it ever deletes.
$ProgramItems = @(
    'runtime', 'cashtracker.jar', 'common.ps1', 'start.ps1', 'stop.ps1',
    'Start CashTracker.cmd', 'Stop CashTracker.cmd'
)

function Invoke-Native([string] $what, [scriptblock] $command) {
    & $command
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)." }
}

function Invoke-Script([string] $script) {
    Invoke-Native $script { powershell.exe -NoProfile -ExecutionPolicy Bypass -File $script }
}

# Whether the installation in $folder is running, asked of its own scripts -- they know how it
# records the process it started. In a child PowerShell, as dot-sourcing common.ps1 here would
# overwrite this script's own variables.
function Test-InstallationRunning([string] $folder) {
    $common = Join-Path $folder 'common.ps1'
    if (-not (Test-Path $common)) { return $false }
    $quoted = $common -replace "'", "''"
    powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ". '$quoted'; if (Get-AppProcess) { exit 3 } else { exit 0 }" |
        Out-Null
    return $LASTEXITCODE -eq 3
}

function Install-App([string] $from, [string] $to) {
    $wasRunning = Test-InstallationRunning $to
    if ($wasRunning) {
        Write-Host "Stopping the CashTracker running from $to..."
        Invoke-Script (Join-Path $to 'stop.ps1')
    }

    New-Item -ItemType Directory -Force -Path $to | Out-Null
    try {
        foreach ($item in $ProgramItems) {
            $path = Join-Path $to $item
            if (Test-Path $path) { Remove-Item $path -Recurse -Force }
        }
    } catch {
        throw "Could not clear the old program files out of ${to}: $($_.Exception.Message) " +
            "Is CashTracker still running from there? Stop it and run this again."
    }
    foreach ($item in $ProgramItems) {
        Copy-Item (Join-Path $from $item) $to -Recurse
    }

    # The installation's config is its own, perhaps edited by hand, so an existing one is kept.
    # When the build brings a different one, that is put beside it to be merged by hand.
    $config = Join-Path $to 'config\application.yml'
    $builtConfig = Join-Path $from 'config\application.yml'
    if (-not (Test-Path $config)) {
        New-Item -ItemType Directory -Force -Path (Split-Path $config) | Out-Null
        Copy-Item $builtConfig $config
    } elseif ((Get-FileHash $config).Hash -ne (Get-FileHash $builtConfig).Hash) {
        Copy-Item $builtConfig "$config.new"
        Write-Host "Kept the installed $config; this build's differs and is beside it as application.yml.new."
    }

    Write-Host "Installed to $to"
    if ($wasRunning) {
        Write-Host 'Starting it again...'
        Invoke-Script (Join-Path $to 'start.ps1')
    } else {
        Write-Host "Start it with '$(Join-Path $to 'Start CashTracker.cmd')'."
    }
}

# --- where to install, checked before anything is built ------------------------------------------
if ($InstallTo) {
    $InstallTo = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($InstallTo).TrimEnd('\')
    $targetDir = Join-Path $RepoRoot 'target'
    if ($InstallTo -eq $targetDir -or $InstallTo.StartsWith("$targetDir\", [StringComparison]::OrdinalIgnoreCase)) {
        throw "$InstallTo is inside target\, which every build deletes."
    }
    if (Test-Path $InstallTo) {
        if (-not (Test-Path $InstallTo -PathType Container)) { throw "$InstallTo is a file, not a folder." }
        $isInstallation = Test-Path (Join-Path $InstallTo 'cashtracker.jar')
        $isEmpty = -not (Get-ChildItem $InstallTo -Force | Select-Object -First 1)
        if (-not ($isInstallation -or $isEmpty)) {
            throw "$InstallTo holds something other than a CashTracker installation; not installing into it."
        }
    }
}

# --- the JDK -------------------------------------------------------------------------------------
if (-not $JdkHome) { throw 'No JDK: set JAVA_HOME or pass -JdkHome.' }
$Jlink = Join-Path $JdkHome 'bin\jlink.exe'
if (-not (Test-Path $Jlink)) { throw "No jlink.exe under $JdkHome -- is that a JDK?" }
$release = Get-Content (Join-Path $JdkHome 'release') -Raw
if ($release -notmatch 'JAVA_VERSION="(\d+)') { throw "Cannot tell the Java version of $JdkHome." }
$javaMajor = [int]$Matches[1]
if ($javaMajor -lt $RequiredJavaMajor) {
    throw "$JdkHome is Java $javaMajor; the app needs $RequiredJavaMajor or later."
}

# --- the jar -------------------------------------------------------------------------------------
# From the repo root, which is where .mvn\maven.config is read from, and on the JDK checked above:
# Maven runs on JAVA_HOME, which -JdkHome need not be.
Push-Location $RepoRoot
$previousJavaHome = $env:JAVA_HOME
try {
    $env:JAVA_HOME = $JdkHome
    $mavenArgs = @('clean', 'package')
    if ($SkipTests) { $mavenArgs += '-DskipTests' }
    Invoke-Native 'The Maven build' { mvn @mavenArgs }
} finally {
    $env:JAVA_HOME = $previousJavaHome
    Pop-Location
}
$builtJar = Get-ChildItem (Join-Path $RepoRoot 'target') -Filter 'cashtracker-*.jar' |
    Where-Object { $_.Name -notlike '*.original' } |
    Select-Object -First 1
if (-not $builtJar) { throw 'The Maven build produced no jar.' }
$version = $builtJar.BaseName -replace '^cashtracker-', ''

# --- the folder ----------------------------------------------------------------------------------
if (Test-Path $DistRoot) { Remove-Item $DistRoot -Recurse -Force }
New-Item -ItemType Directory -Path $AppDir | Out-Null

Write-Host "Linking a Java $javaMajor runtime..."
Invoke-Native 'jlink' {
    & $Jlink --add-modules ($Modules -join ',') --include-locales=$Locales `
        --strip-debug --no-header-files --no-man-pages --compress=zip-6 `
        --output (Join-Path $AppDir 'runtime')
}

Copy-Item $builtJar.FullName (Join-Path $AppDir 'cashtracker.jar')
foreach ($file in @('common.ps1', 'start.ps1', 'stop.ps1', 'Start CashTracker.cmd', 'Stop CashTracker.cmd')) {
    Copy-Item (Join-Path $PSScriptRoot $file) $AppDir
}
Copy-Item (Join-Path $PSScriptRoot 'config') $AppDir -Recurse

$zip = Join-Path $DistRoot "CashTracker-$version.zip"
Compress-Archive -Path $AppDir -DestinationPath $zip

Write-Host ''
Write-Host "Built $AppDir"
Write-Host "  and $zip"

if ($InstallTo) {
    Write-Host ''
    Install-App $AppDir $InstallTo
}
