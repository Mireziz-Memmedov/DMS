param([switch]$DebugApk, [switch]$Offline)
$ErrorActionPreference = "Stop"

if (-not $DebugApk) {
$required = @(
    "DMS_ANDROID_KEYSTORE_FILE",
    "DMS_ANDROID_KEYSTORE_PASSWORD",
    "DMS_ANDROID_KEY_ALIAS",
    "DMS_ANDROID_KEY_PASSWORD"
)
$missing = @($required | Where-Object { [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($_)) })
if ($missing.Count -gt 0) {
    throw "Release APK signing is not configured. Set these environment variables: $($missing -join ', ')"
}
if (-not (Test-Path -LiteralPath $env:DMS_ANDROID_KEYSTORE_FILE -PathType Leaf)) {
    throw "Keystore file not found."
}
}

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $root
try { npm.cmd run sync:android } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw "Android web asset sync failed with exit code $LASTEXITCODE" }

# Keep Gradle outputs away from OneDrive file locks and non-ASCII workspace paths.
$stage = Join-Path ([IO.Path]::GetTempPath()) ("dms-build-" + [guid]::NewGuid().ToString("N"))
foreach ($dir in @("android", "node_modules\@capacitor\android", "node_modules\@capacitor\app", "node_modules\@capacitor\push-notifications")) {
    $source = Join-Path $root $dir
    $destination = Join-Path $stage $dir
    robocopy $source $destination /E /XJ /XD build .gradle .idea .git /XF local.properties *.jks *.keystore release-keystore.properties /R:1 /W:1 /NFL /NDL /NJH /NJS
    if ($LASTEXITCODE -ge 8) { throw "Could not stage Android sources: $dir" }
}
$variant = if ($DebugApk) { "debug" } else { "release" }
$task = if ($DebugApk) { "assembleDebug" } else { "assembleRelease" }
$gradleArgs = @($task, "--no-daemon", "--max-workers=2")
if ($Offline) { $gradleArgs += "--offline" }
    $env:JAVA_HOME = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { "C:\Program Files\Android\Android Studio\jbr" }
    $env:ANDROID_HOME = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA "Android\Sdk" }
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
    Push-Location (Join-Path $stage "android")
    try {
        & ".\gradlew.bat" @gradleArgs
        if ($LASTEXITCODE -ne 0) { throw "Gradle $variant APK build failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }

$artifactDirectory = Join-Path $root "artifacts"
New-Item -ItemType Directory -Force -Path $artifactDirectory | Out-Null
$sourceApk = Join-Path $stage "android\app\build\outputs\apk\$variant\app-$variant.apk"
$destinationApk = Join-Path $artifactDirectory "DMS-$variant.apk"
Copy-Item -LiteralPath $sourceApk -Destination $destinationApk -Force
Write-Output "Signed APK created: $destinationApk"
