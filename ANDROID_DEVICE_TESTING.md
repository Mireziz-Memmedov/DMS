# Android cihaz yoxlaması

Bu sənəd yoxlama addımlarını və gözlənən nəticələri müəyyən edir. Aşağıdakı yoxlamalar real cihazda hələ icra edilməyib.

## Bu versiyanı hazırlamaq

Kök qovluqda `npm.cmd ci`, `npm.cmd run build:web` və `node node_modules/@capacitor/cli/bin/capacitor sync android` işlədin. Android Studio JBR, Android SDK 36 və PowerShell ilə `.\scripts\build-apk.ps1 -DebugApk` çağırın. Hazır paket `artifacts\DMS-debug.apk` yoluna köçürülür. Keşdə artıq yüklənmiş Gradle asılılıqları ilə `-Offline` seçimi də işlədilə bilər.

APK-da API ünvanı mövcud Render servisidir. Hazırkı serverdə yeni sxem və API təsdiqlənənədək real hesabla sınaq aparmayın. Tətbiqi bağlamağı sistem parametrlərində məcburi dayandırma ilə qarışdırmayın. Bildiriş üçün birincini ayrıca yoxlayın. İkincidən sonra istifadəçi tətbiqi yenidən açana qədər zəngin çatmasına arxalanmayın.

## Debug APK-nı quraşdırmaq və açmaq

1. Telefonda Developer options və USB debugging-i aktiv edin, USB ilə qoşun və telefondakı RSA icazə sorğusunu təsdiqləyin.
2. PowerShell-də Android SDK alətlərini yoxlayın:

   ```powershell
   $adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
   & $adb devices -l
   ```

   Cihaz `device` kimi görünməlidir. `unauthorized` görünürsə, telefonda sorğunu təsdiqləyin; `offline` görünürsə, USB bağlantısını və ADB serverini yenidən başladın.

3. Debug APK-nı quraşdırın:

   ```powershell
   & $adb install .\artifacts\DMS-debug.apk
   & $adb shell monkey -p az.mireziz.dms 1
   ```

4. Başlanğıc xətalarını toplayın:

   ```powershell
   $appProcess = (& $adb shell pidof az.mireziz.dms).Trim()
   if ($appProcess) {
       & $adb logcat -d --pid=$appProcess AndroidRuntime:E '*:S' | Select-String 'FATAL EXCEPTION' | Measure-Object
   }
   ```

   Gözlənən: tətbiq prosesi açılır, crash/uncaught exception yoxdur. Bu, login və backend bağlantısının ayrıca işlədiyini təsdiqləmir.

## Native plugin qeydiyyatı

Yığma zamanı Java plugin-ləri kompilyasiya olunur. Telefonda işləmə vaxtı qeydiyyatı ayrıca yoxlanmalıdır:

- Açılışdan sonra `adb logcat`-da `Invalid plugin` və ya `Plugin ... not implemented` xətası olmamalıdır.
- Push icazəsini verib tətbiqin bildiriş ayarlarında DMS bildirişlərinin aktiv olduğunu yoxlayın.
- DMS-də bildiriş qeydiyyatını aktivləşdirin. Backend `PushDevice`-ə həmin Android cihaz üçün yeni FCM token yazmalıdır.
- Zəng ekranında native səs çıxışı siyahısı görünməlidir; `DMSCallAudio` metodları Android API cavabı ilə nəticələnməlidir.
- `az.mireziz.dms://call?...` linkini intent vasitəsilə açanda uyğun söhbət açılmalıdır:

  ```powershell
  & $adb shell am start -a android.intent.action.VIEW -d 'az.mireziz.dms://call?conversation=1&call_id=smoke&from_user_id=2&action=open' az.mireziz.dms
  ```

Bu yoxlamalar plugin API-sinin cavab verdiyini göstərir; audio marşrutunun fiziki səsini və FCM çatdırılmasını təkbaşına təsdiqləmir.

## Firebase-də çatışmayan konfiqurasiya

- Firebase Console-da `az.mireziz.dms` application ID-si ilə Android app yaradılmalıdır.
- Həmin app üçün yaradılmış `google-services.json` faylı `android/app/google-services.json` yoluna qoyulmalıdır. Fayl `.gitignore`-dadır və repoya commit edilməməlidir.
- Backend üçün Firebase service account JSON faylı və Firebase project ID lazımdır. Backend prosesində `FCM_SERVICE_ACCOUNT_FILE` həmin faylın yolunu, `FCM_PROJECT_ID` project ID-ni göstərməlidir.
- Firebase layihəsində Firebase Cloud Messaging API aktiv olmalıdır; service account FCM HTTP v1 mesaj göndərmək səlahiyyətinə malik olmalıdır.
- Android token qeydiyyatı backend-də görünmədən FCM sınağına keçməyin. JSON faylının olması çatdırılmanın işlədiyini sübut etmir.

## Gələn zəng sınaq matrisi

İki real istifadəçi və iki cihazla, eyni işlək backend/WebSocket konfiqurasiyasında yoxlayın. Hər sınaqdan əvvəl mövcud zəngin bitdiyini və şəbəkənin işlədiyini təsdiqləyin.

| Tətbiq vəziyyəti | Addım | Gözlənən nəticə |
| --- | --- | --- |
| Açıq, ön planda | Digər hesabdan zəng edin; qəbul edin, mikrofonu söndürüb yandırın, zəngi bitirin | Incoming UI, WebRTC bağlantısı və əməliyyatların qarşı tərəfə ötürülməsi; bunların hər biri ayrıca qeyd edilməlidir |
| Arxa planda | Home düyməsi ilə tətbiqi arxa plana alın, digər cihazdan zəng edin | Android zəng bildirişi görünür; toxunuş tətbiqi həmin söhbətdə açır və call action uyğun axına ötürülür |
| Son tətbiqlərdən bağlanıb (force-stop deyil) | Tətbiqi swipe edib bağlayın, zəng edin | FCM data message gələndə zəng bildirişi görünür, qəbul toxunuş deep link-ээр söhbəti açır |
| Force-stop | Settings → Force stop edin, sonra zəng edin | Android force-stopped app-ə push çatdırmaya bilər; bunu ayrıca qeyd edin. İstifadəçi tətbiqi yenidən açana qədər işləyəcəyini gözləməyin |
| Bildiriş icazəsi bağlı | Android ayarlarından söndürüb zəng edin | Bildiriş görünməməsi qeyd edilməli; tətbiq icazə bağlı olduğunu izah etməlidir |
| Full-screen intent icazəsi bağlı | Android-in xüsusi app access ayarından söndürüb zəng edin | Zəng adi yüksək prioritetli bildiriş kimi görünə bilər; avtomatik full-screen açılmağı təsdiqləməyin |
| Şəbəkə dəyişməsi | Zəng zamanı Wi-Fi-ni söndürüb mobil data-ya keçin və əksini edin | WebSocket/WebRTC bərpa nəticəsi, fasilə müddəti və ICE state ayrıca qeyd edilir |

Hər hal üçün: Android versiyası/modeli, tətbiq vəziyyəti, FCM server nəticəsi, cihazda bildiriş, zəngə cavab, audio, logcat və backend log nəticəsini qeyd edin. FCM TTL/priority və OS battery policy səbəbindən background nəticələri modelə görə dəyişə bilər.

## Audio marşrut sınağı

İki cihaz arasında aktiv zəngdə digər tərəfdən danışıq səsi göndərin və hər marşrutda həm eşidilməni, həm qarşı tərəfin eşidilməsini yoxlayın:

1. Başlanğıcda sistemin daxili receiver/earpiece marşrutu.
2. UI-dən xarici speaker seçin; səs həqiqətən speaker-dən gəlməli.
3. Naqilli qulaqlığı qoşun, sonra Bluetooth qulaqlığı qoşun; siyahıda marşrut görünüb seçilməlidir.
4. Hər marşrutda mute/unmute edin və zəngi bitirin; səs rejimi normal vəziyyətə qayıtmalıdır.
5. Qulaqlığı aktiv zəng zamanı çıxarın; sistem marşrutuna keçid və UI yenilənməsi ayrıca yoxlanmalıdır.

Qulaqlıq mövcud deyilsə həmin sətir “yoxlanmayıb” qalır. Sadəcə cihaz siyahısında görünməsi audio axının həqiqətən həmin çıxışa yönəldildiyini sübut etmir.

## Release APK signing

Signing məlumatlarını repoda saxlamayın. Keystore-u repozitoriyadan kənarda saxlayın və backup edin. Keystore/parol itərsə eyni Android application ID üçün gələcək update-lər imzalamaq mümkün olmaya bilər.

PowerShell sessiyasında parolları shell tarixçəsinə yazmamaq üçün secure prompt istifadə edin. Gradle-ə ötürülərkən parollar həmin PowerShell prosesinin environment-ində müvəqqəti plaintext olur:

```powershell
$env:DMS_ANDROID_KEYSTORE_FILE = 'C:\Users\<user>\.android\dms-release.jks'
$env:DMS_ANDROID_KEY_ALIAS = '<alias>'
$storePassword = Read-Host 'Keystore password' -AsSecureString
$keyPassword = Read-Host 'Key password' -AsSecureString
$storeBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($storePassword)
$keyBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($keyPassword)
try {
    $env:DMS_ANDROID_KEYSTORE_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($storeBstr)
    $env:DMS_ANDROID_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyBstr)
    .\scripts\build-apk.ps1
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($storeBstr)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyBstr)
    Remove-Item Env:DMS_ANDROID_KEYSTORE_PASSWORD,Env:DMS_ANDROID_KEY_PASSWORD -ErrorAction SilentlyContinue
}
```

Build skripti Android web asset-ləri sinxronlaşdırıb `assembleRelease` işlədir və APK-nı `artifacts\DMS-release.apk` yoluna köçürür. `artifacts/` və keystore faylları `.gitignore`-dadır. Build-dən sonra `apksigner verify --verbose` ilə imzanı, `aapt dump badging` ilə application ID və versiyanı yoxlayın.

Bu signing konfiqurasiyası hələ real release keystore ilə sınanmayıb.
