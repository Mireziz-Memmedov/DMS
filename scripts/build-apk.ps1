$ErrorActionPreference = "Stop"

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
    throw "Keystore file not found: $env:DMS_ANDROID_KEYSTORE_FILE"
}

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
npm run sync:android
if ($LASTEXITCODE -ne 0) { throw "Android web asset sync failed with exit code $LASTEXITCODE" }

$drive = "R:"
if (Get-PSDrive -Name "R" -ErrorAction SilentlyContinue) {
    throw "R: drive is already in use; close it before building the APK."
}
subst $drive $root
try {
    $env:JAVA_HOME = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { "C:\Program Files\Android\Android Studio\jbr" }
    $env:ANDROID_HOME = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA "Android\Sdk" }
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
    Push-Location "R:\android"
    try {
        & ".\gradlew.bat" assembleRelease
        if ($LASTEXITCODE -ne 0) { throw "Gradle release APK build failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
} finally {
    subst $drive /d
}

$artifactDirectory = Join-Path $root "artifacts"
New-Item -ItemType Directory -Force -Path $artifactDirectory | Out-Null
$sourceApk = Join-Path $root "android\app\build\outputs\apk\release\app-release.apk"
$destinationApk = Join-Path $artifactDirectory "DMS-release.apk"
Copy-Item -LiteralPath $sourceApk -Destination $destinationApk -Force
Write-Output "Signed APK created: $destinationApk"
