param([switch]$InitializeSigning,[switch]$Offline,[switch]$KeyOnly)
$ErrorActionPreference="Stop"
$folder=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'DMS\Signing'
$store=Join-Path $folder 'dms-release.p12'
$sealed=Join-Path $folder 'password.dpapi'
$env:JAVA_HOME=if ($env:JAVA_HOME) {$env:JAVA_HOME} else {'C:\Program Files\Android\Android Studio\jbr'}
$keytool=Join-Path $env:JAVA_HOME 'bin\keytool.exe'
if (-not (Test-Path -LiteralPath $keytool)) { throw "JDK not found" }
$names=@("DMS_ANDROID_KEYSTORE_FILE","DMS_ANDROID_KEYSTORE_PASSWORD","DMS_ANDROID_KEY_ALIAS","DMS_ANDROID_KEY_PASSWORD")
$previous=@{}
foreach ($name in $names) {$previous[$name]=[Environment]::GetEnvironmentVariable($name)}
try {
    if ($InitializeSigning) {
        if (Test-Path -LiteralPath $folder) {throw 'Signing directory already exists. Never replace a signing identity.'}
        New-Item -ItemType Directory -Path $folder -ErrorAction Stop | Out-Null
        $owner=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl=Get-Acl -LiteralPath $folder
        $acl.SetAccessRuleProtection($true,$false)
        $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($owner,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
        $acl.SetAccessRule($rule)
        Set-Acl -LiteralPath $folder -AclObject $acl
        $bytes=New-Object byte[] 48
        $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $secret=ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
        [Array]::Clear($bytes,0,$bytes.Length)
        $secret | ConvertFrom-SecureString | Set-Content -LiteralPath $sealed -Encoding ASCII -NoNewline
        $secret.Dispose()
    }
    if (-not (Test-Path -LiteralPath $sealed)) {throw "Protected signing identity unavailable"}
    $secure=Get-Content -Raw -LiteralPath $sealed | ConvertTo-SecureString
    $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $env:DMS_ANDROID_KEYSTORE_PASSWORD=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        $env:DMS_ANDROID_KEY_PASSWORD=$env:DMS_ANDROID_KEYSTORE_PASSWORD
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
        $secure.Dispose()
    }
    $env:DMS_ANDROID_KEYSTORE_FILE=$store
    $env:DMS_ANDROID_KEY_ALIAS='dms-release'
    if ($InitializeSigning) {
        & $keytool -genkeypair -storetype PKCS12 -keystore $store -storepass:env DMS_ANDROID_KEYSTORE_PASSWORD -alias dms-release -dname 'CN=DMS Android Release' -keyalg RSA -keysize 3072 -validity 12000 -noprompt
        if ($LASTEXITCODE -ne 0) {throw 'Signing identity generation failed'}
    }
    & $keytool -list -keystore $store -storepass:env DMS_ANDROID_KEYSTORE_PASSWORD -alias dms-release | Out-Null
    if ($LASTEXITCODE -ne 0) {throw 'Signing identity verification failed'}
    Write-Output 'Protected signing identity verified'
    if (-not $KeyOnly) {
        & (Join-Path $PSScriptRoot 'build-apk.ps1') -Offline:$Offline
    }
} finally {
    foreach ($name in $names) {[Environment]::SetEnvironmentVariable($name,$previous[$name],'Process')}
}
