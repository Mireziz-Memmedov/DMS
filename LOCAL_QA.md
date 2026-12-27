# DMS lokal sınaq qaydası

Hər iki layihədə `codex/dms-modernization` istifadə olunur. Nümunələr Windows PowerShell, Node.js, Python 3.14 və kök qovluqda yerləşən `DMS_BE` üçündür. Bu addımlar Neon və Render-də əməliyyat aparmır.

## İlkin quraşdırma

Yeni mühitdə asılılıqları ayrıca yaradın. Hazır mühitdə işləyən proseslər varsa `npm ci` çağırmadan əvvəl onları dayandırın.

```powershell
npm.cmd ci
npm.cmd install --prefix .qa --no-save playwright@1.66.1 @embedded-postgres/windows-x64@17.12.0-beta.19
$env:PLAYWRIGHT_BROWSERS_PATH = (Resolve-Path .qa).Path
& .\.qa\node_modules\.bin\playwright.cmd install firefox webkit
py -3.14 -m venv .qa\python
& .\.qa\python\Scripts\python.exe -m pip install -r DMS_BE\requirements.txt
```

## Lokal sınaqlar

```powershell
$python = (Resolve-Path .qa\python\Scripts\python.exe).Path
npm.cmd test
npm.cmd run build:web
Push-Location DMS_BE
try {
    & $python manage.py test users --settings=dms.test_settings
    & $python qa_postgres.py
} finally {
    Pop-Location
}
foreach ($engine in @("chrome","msedge","firefox","webkit")) {
    $env:DMS_BROWSER = $engine
    & $python DMS_BE\qa_browser.py
    if ($LASTEXITCODE -ne 0) { throw "Browser test failed ($engine)" }
}
```

Brauzerlər eyni portlardan istifadə etdiyi üçün ardıcıl başladılır. Chrome və Edge sistemdə quraşdırılmalıdır. Daphne və statik server yalnız 127.0.0.1 ünvanında 18764 və 18765 portlarını dinləyir. Hesablar, şifrələr və SQLite bazası hər icrada müvəqqəti yaradılır. Brauzer testi xarici ICE serverlərini çağırmır. PostgreSQL sınağı ayrıca müvəqqəti klaster istifadə edir. `dms.test_settings` yalnız test üçündür.

## Platformalar

Android üçün [cihaz sınağı](ANDROID_DEVICE_TESTING.md) sənədinə baxın. macOS-da Xcode ilə iOS layihəsini açmazdan əvvəl `npm run build:web` və `npx cap sync ios` icra olunur. Cihazda yoxlama üçün Apple imzası, Push Notifications və Background Modes tələb olunur.

## Xarici inteqrasiyalar

- Android tətbiqinə `az.mireziz.dms` paketinə uyğun Firebase konfiqurasiyası lazımdır. `android/app/google-services.json` Git-ə əlavə edilmir. Serverdə `FCM_SERVICE_ACCOUNT_FILE` qorunan fayla işarə edir. Lazım gələrsə `FCM_PROJECT_ID` ayrıca verilir.
- Apple üçün `APNS_TEAM_ID`, `APNS_KEY_ID`, `APNS_AUTH_KEY_PATH`, `APNS_BUNDLE_ID` və mühitə uyğun `APNS_USE_SANDBOX` istifadə olunur.
- Brauzer üçün `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_PUBLIC_KEY` və `WEB_PUSH_SUBJECT` eyni VAPID konfiqurasiyasına aid olmalıdır.
- Redis üçün mövcud `REDIS_URL` bağlantısı ayrıca yoxlanmalıdır. Bu sınaqların standart kanalı yaddaşdadır.

Məxfi açarları bu fayla və ya Git-ə yazmayın. Canlı verilənlər bazasının ünvanını test mühitinə əlavə etməyin.
