# DMS modernization progress

## 2026-12-26 — Baseline review

### Completed

- Confirmed both repositories are based on their rollback commits and created local-only `codex/dms-modernization` branches.
- Added a phased plan and explicit acceptance criteria in `PLAN.md`.
- Confirmed the frontend is a static JavaScript/Sass site and the backend is Django REST Framework + Channels.
- Reviewed current settings, REST authorization patterns, WebSocket JWT middleware, message model, frontend API wrapper, and call configuration references.
- Found no tracked backend test coverage (`users/tests.py` is absent in the current baseline) and no frontend package/test manifest.
- Recorded prior live-browser evidence: authenticated conversations and notification-preferences requests returned HTTP 500 before rollback; current rollback deployment has not yet been independently confirmed in Render.

### Current constraints

- No local PostgreSQL service is available. Tests must use an explicit isolated SQLite test settings module.
- Production Neon target, backup/recovery readiness, and current migration history have not been re-verified in this phase.
- Render Dashboard is not connected to the current tool session.
- No real FCM/APNs credentials, Apple signing setup, or two disposable E2E accounts are available here.
- Android/iOS/build outputs found in the workspace are untracked remnants from the reverted work; they have not been adopted or pushed.

### Next work

1. Add an isolated backend test settings module and baseline security/authorization tests.
2. Add frontend test tooling for pure API/UI helpers without introducing production credentials.
3. Fix verified local security defects behind tests; review migrations before implementation.
4. Re-run backend tests and frontend tests/build after each phase, updating this file with actual results.

### Test results

- Frontend production smoke test from prior turn: page HTTP 200; earlier version showed API 500 for two authenticated endpoints and 200 for employees. This is historical observation, not proof of current post-rollback health.
- Backend `manage.py check` on the rollback baseline: passed.
- Backend `makemigrations --check --dry-run`: no model changes detected; emitted a warning because local PostgreSQL is unavailable.
- Backend test command on the rollback baseline: found 0 tests and could not create a test database because no PostgreSQL configuration/service is available. Not a passing test result.
- Frontend syntax check: 8 tracked JavaScript files passed `node --check`.
- Frontend build/test: no tracked `package.json` or build/test script exists on the rollback baseline.

## 2026-12-26 — Initial backend security and WebSocket checks

### Completed

- Added `dms/test_settings.py`. It explicitly uses an in-memory SQLite database and Channels `InMemoryChannelLayer`; it does not connect to Neon or read PG* credentials.
- Replaced the empty backend test module with 9 tests covering closed registration, authentication, conversation membership, message creation, same-user idempotent retry, client ID collision privacy, WebSocket token requirement, WebSocket membership, and persisted WebSocket message delivery.
- Fixed a REST idempotency privacy defect: a globally colliding `client_id` no longer returns another user's message. The API now returns a generic `409`; same-user/same-conversation retries remain idempotent. The insert is transaction-wrapped and resolves a concurrent retry without exposing another row.
- Removed the wildcard `ALLOWED_HOSTS` setting. `DJANGO_ALLOWED_HOSTS` can override an explicit default containing the current Render backend hostname and local development hosts.
- Backend now fails at startup with `ImproperlyConfigured` when the existing `SECRET_KEY` variable is absent or empty. No real Render key was read or changed.
- `CORS_ALLOWED_ORIGINS` can be set as a comma-separated variable; the fallback retains the known GitHub Pages and Codespaces origins and includes Capacitor `https://localhost` and `capacitor://localhost` origins.

### Verification

- `manage.py test users.tests -v 1` with `DJANGO_SETTINGS_MODULE=dms.test_settings` and a temporary local-only `SECRET_KEY`: **9/9 passed**.
- `manage.py check` under isolated test settings: **passed**.
- `manage.py makemigrations --check --dry-run` under isolated test settings: **no changes detected**. No migration was created or run against production.
- `node --check` over the 8 tracked frontend JavaScript files: **passed**.
- `git diff --check`: **passed**.
- The configured local allowlist was inspected without printing any secrets: it includes the current Render backend hostname, local hosts, existing known web origins, and Capacitor localhost origins.

### Remaining work and limitations

- Messaging feature work remains incomplete: reply, edit, delete-for-me, delete-for-everyone, reactions, forward, message details, read/delivery receipts, and frontend context menus are not yet implemented in this phase.
- API-created messages are not yet confirmed to broadcast to connected WebSocket clients; the current test covers a message sent over WebSocket and persisted, not REST-to-WebSocket fanout.
- Full security review remains open: JWT storage/query-string exposure, WebSocket origin enforcement, rate limits, dependency audit, CORS/CSRF production review, upload review, and Redis-backed multi-worker channel delivery need work.
- Frontend tests/build are still unavailable because this branch has no tracked frontend package/test manifest. Untracked `node_modules`, Android/iOS, and `www` artifacts are not adopted as project configuration.
- No browser automation, two-user production-like E2E, WebRTC network test, Android device test, iOS test, FCM/APNs verification, or performance measurement was run.
- No Render, Neon, Redis, Cloudinary, or TURN settings were changed. No migration, push, merge, or deployment was performed.

## 2026-12-27 — Messaging actions and local integration

### Completed locally

- Added server models and an additive local migration for message edit metadata, reply/forward references, per-user hidden messages, emoji reactions, and per-user hidden conversations.
- Added authenticated API actions for edit, delete for me, delete for everyone (sender-only), reaction add/remove, forward to a conversation the sender belongs to, mark incoming messages read, and hide a conversation from the current user's list.
- Added participant checks on message actions and destination membership checks on forwarding. Deleting for everyone keeps a tombstone and removes its text from serialized output.
- Added WebSocket fanout for REST-created messages, edits, global deletion, reactions, forwarding, and read receipts. The chat client updates message rows and read markers from these events.
- Added an explicit WebSocket origin allowlist using the configured CORS origins. New chat/call clients send JWTs in the WebSocket subprotocol instead of the URL; legacy query-string auth remains temporarily accepted for compatibility.
- Added message length/client ID validation on REST and WebSocket paths, and made WebSocket client ID collisions return no event instead of allowing a database uniqueness exception to escape.
- Added click/right-click and touch long-press message menus, reply composer, copy, forward, edit, reaction, info, and delete actions. Message text and reaction labels are inserted via text APIs. Added AZ/EN/RU labels.
- Added optional `REDIS_URL` channel-layer selection. If it is set, Django Channels uses the installed Redis backend; without it the app keeps its in-memory fallback. This does not create Redis infrastructure or confirm a production Redis connection.
- Chose migration filename `0014_add_message_actions.py` to avoid reusing the old historical `0007` name. Its schema step checks columns, tables, and constraints before adding missing objects so an earlier application of the reverted `0007` does not cause duplicate-column/table failures.

### Verification

- Isolated backend test suite: **21/21 passed** after the idempotent migration correction. Django created a temporary SQLite schema and applied migration `0014` as part of the run.
- `manage.py makemigrations --check --dry-run`: **no changes detected**.
- `manage.py check`: **passed**.
- `manage.py migrate --plan` under isolated SQLite settings: plan lists the existing built-in migrations and the new local `users.0014_add_message_actions`; it was a plan only, and no production database was contacted.
- `node --check` across 8 tracked JavaScript files: **passed**.
- `git diff --check`: **passed**.

### Important migration blocker

- Git history contains earlier `users.0007`–`0013` files from the reverted commit. Historical `0007` already creates `deleted_for_everyone`, `HiddenMessage`, and `MessageReaction`; the local `0014` now checks for those objects and adds only missing fields/tables/constraints. The current production migration recorder/schema and lock behavior have not been checked in this task. Therefore this migration is **not approved for production execution** until the actual Neon history/schema and backup/recovery evidence are inspected. No migration was run against Neon.

### Still open

- Delivery receipts are not yet per recipient/device; the baseline boolean `is_read` remains and is insufficient for robust multi-device delivery/read status.
- Call lifecycle/signaling, background notifications, native Android/iOS integration, Web Push, service integration, frontend test harness, browser matrix, full performance/security/dependency audits, and physical device tests remain incomplete.
- The context-menu UI was syntax-checked but not run in a browser automation or real device. The repository still lacks tracked package/test tooling; untracked `node_modules` was not adopted.
- Current production Render/Neon/Redis settings and backup/recovery are unverified. No production changes, push, merge, or deployment occurred.

## 27 dekabr 2026 — 1. Panellər

Neon Console-da dms / production / neondb seçilib. django_migrations cədvəlində 24 sətir, users üçün son qeyd 0006. Bərpa pəncərəsi 6 saat, 1 snapshot, cədvəl üzrə avtomatik snapshot yoxdur. Bərpa sınağı edilməyib. Render DMS_BE Free, main, Live e4cfdb9, pip install -r requirements.txt, pre-deploy boş, Daphne ASGI. PGDATABASE, PGHOST, PGPORT, PGUSER, PGPASSWORD, PGSSLMODE, PGCHANNELBINDING, REDIS_URL, SECRET_KEY və Cloudinary adları görünür. Push açarları görünmür. Maskalanmış dəyərlər açılmadı, Render-in Neon hədəfi təsdiqlənmədi. Deploy zamanı sxem avtomatik yenilənmir.

## 2. PostgreSQL
Lokal PostgreSQL 17.12 klasterində 0006 → 0013 → 0014 keçdi. Məlumat, gizlətmə qeydi, reaksiya və indeks yoxlanıldı, gözləyən əməliyyat yoxdur. 21 test keçdi. Köhnə 0007–0013 faylları Git tarixçəsindən dəyişdirilmədən götürüldü. İlkin lokal 0014 əvəz olundu. Əvvəlki təcrübə 0014-ü ilə yaradılmış lokal bazaları bu qrafa qoşmayın. 0008 indeksinin qurulması yazıları gözlədə bilər. Production üçün ölçü, lock müddəti, bərpa nöqtəsi və hədəf yenidən yoxlanmalıdır. Production-a tətbiq edilmədi.

## 3. Real brauzer
Yerli Daphne, ayrıca SQLite və Playwright Chrome sınağı keçdi. Leyla və Murad arasında mətn, XSS üçün literal mətn, reply, clipboard, məlumat, oxunma, redaktə, reaksiya əlavə/silmə, Aysel söhbətinə yönləndirmə, iki növ silmə, yenidən açılma və 768/390 px yoxlanıldı. İlkin sınaqda iki giriş və söhbət 4821 ms, göndərmə və digər brauzerdə görünmə 539 ms. Bu bir lokal avtomatlaşdırma ölçümüdür. Əvvəlki qeyddəki iddianı düzəldərək chat.js-də qalmış query tokeni bu mərhələdə çıxardım. Sınaqlar DMS_BE/qa_browser.py və tests/browser.cjs ilə aparılır.

## 4. Təhlükəsizlik
İzolyasiya edilmiş yenilənmiş asılılıqlarla python -S rejimində 24/24 test keçdi. npm audit 0, pip-audit ilkin 203 qeyd / 13 paket, sonda 66 quraşdırılmış paket üzrə 0 məlum problem. İstifadəsiz Pillow çıxarıldı. JWT müddəti, logout blacklist, API throttling, WebSocket Origin, aktiv hesab və müddət yoxlaması, CSP, yerli JS/fontlar, hesaba görə ayrılmış keş, avatar ölçüsü/tipi yoxlanır. Chat fayl göndərmir. Qeydiyyat bağlıdır. Query ilə köhnə WS auth standart halda bağlıdır. Brauzer tokenləri hələ localStorage-dədir. XSS zamanı risk qalır. 0007–0014 ilə yanaşı token_blacklist sxemi də tələb olunur. Render TLS/proxy, Redis və runtime yoxlaması edilməyib. Edge-də Chrome mesaj ssenariləri keçdi.

## 5. İnterfeys və performans
Açıq və tünd rejimlər, mobil giriş sahəsi, sabit başlıq, dialoq, reaksiya paneli, oxunmamış sayğacı, skeleton və klaviatura idarəsi yeniləndi. Söhbət siyahısı üçün iştirakçılar və son görünən mesajlar toplu sorğu ilə gəlir, səhifə 20 mesajdır. WebKit 390/768/1280 px ssenarisi keçdi, mobil və planşet görüntüləri yoxlanıldı. WebKit Safari cihaz testi deyil. WebKit lokal çatdırılma ölçümü 357 ms. Render və Neon gecikmələri bu ölçüyə daxil deyil.

## 6. WebRTC
Chrome-da iki ayrı profildə real RTCPeerConnection və sınaq mikrofonları ilə zəng rəddi, qəbul, hər iki istiqamətdə alınan audio RTP baytları, mikrofonun açılıb bağlanması, müddət və bitirmə keçdi. Sınaq xarici ICE serverlərinə çıxmır. Əsas ICE bloku olduğu kimi saxlanılıb. Zəng sessiyası, iki cihazın eyni zəngə cavab verməsinə qarşı tranzaksiya, buraxılmış və rədd edilmiş zəng qeydləri, ICE restart və gözləyən təkliflər əlavə edildi. Wi-Fi/mobil keçid, fiziki səs çıxışı, kilidli ekran və TURN sınağı açıqdır. İlk Chrome sınağında iki ehtiyat TTF üçün 404 alındı, çatışmayan fontlar əlavə edildi.

## 7. Arxa fon bildirişləri

- Cihaz qeydiyyatı, çıxışda deaktivləşdirmə, söhbət üzrə səssiz rejim, məxfi önizləmə, bildirişə toxunuş, Web Push, FCM və APNs göndəriş məntiqi qoşuldu. Eyni hadisə üçün göndəriş qeydiyyatı təkrarı məhdudlaşdırır.
- SQLite ilə backend testləri 28/28 keçdi. Sınaqlarda provayder cavabları simulyasiya edildi. Real açarlar və hədəf cihaz olmadan bildirişin çatması təsdiqlənməyib.

## 8. Android və iOS

Capacitor sync android və sync ios keçdi. Hər iki layihədə App 8.1.3 və PushNotifications 8.1.4 aşkarlandı. Android üçün DMSCallAudio, aktiv zəng üçün mikrofon xidməti, müddətli və tətbiqdaxili təsdiqi olan zəng əmrləri, ehtiyat nüsxə və açıq HTTP məhdudiyyəti əlavə edildi. Tam ekran bildirişi zəngi avtomatik qəbul etmir. Firebase olmadıqda tətbiq qeydiyyatı dayandırır. iOS üçün APNs, PushKit, CallKit, AVAudioSession və SPM faylları hazırlandı. macOS, Xcode, Apple imzası və iPhone olmadan iOS kompilyasiyası və zəng sınağı aparılmayıb.

## 9. Android APK və bərpa

- Gradle 9.5.0, müvəqqəti yığım qovluğu və Android SDK 36 ilə 156 tapşırıq keçdi. artifacts/DMS-debug.apk ölçüsü 7 486 115 bayt, SHA-256 6D2F529C513B5B0DBA1BC98EE4F97F360D4A4DC0C16C99C848AE288EE605F70C. apksigner v2, bir imzalayan, min SDK 24, target 36. Debug imzasıdır.
- API 37 müvəqqəti emulyatorunda ADB quraşdırması keçdi. İlk açılış Pixel Launcher problemi zamanı timeout verdi. Təkrar soyuq açılış 8328 ms, arxa plandan qayıdış 1682 ms, proses eyni qaldı. Azərbaycan dilində giriş ekranı, dil menyusu, tünd rejim və App, PushNotifications, DMSCallAudio qeydiyyatı yoxlandı. Firebase başlatma uğursuz oldu, google-services.json yoxdur. Backend köhnə olduğu üçün Android-də real istifadəçi ilə giriş və zəng yoxlanmadı. Fiziki cihaz bağlı deyildi.
- Sessiya bərpa olunandan sonra hər iki repoda bəzi Git və kod faylları itkin idi. Səbəb müəyyən edilməyib. İstifadəçinin təsdiqi ilə yalnız çatışmayan 6 frontend və 17 backend faylı, Git obyektləri, əsas göstəricilər və indeks GitHub-dakı ee995ae və e4cfdb9 əsasında bərpa edildi. git fsck keçdi. Orijinal reflog, GitHub-a göndərilməmiş mümkün digər ref-lər və köhnə staging vəziyyəti təsdiqlənmir. Əvvəlki venv tam deyil, yoxlamalar ayrıca asılılıqlarla aparılır. APK və iOS-da olan 30 veb faylı www ilə eynidir. Cari mənbədə style.css menyu fonunun fallback dəyəri və formatı ilə fərqlənir. Mövcud faylların üzərinə yazılmadı.

## 10. Yekun lokal yoxlama

- Hər iki layihə codex/dms-modernization branch-indədir. Əsas versiyalar DMS ee995ae9a98c874352a97341dcebf542c615efe5, DMS_BE e4cfdb9b854aaa17b0788426e581dfa635b061db. main və origin/main bu SHA-lardadır. Tam Git tarixçəsində müvafiq olaraq 94 və 42 commit görünür. origin/codex/pro-hardening-phase1 mövcud GitHub göstəricilərindən bərpa olundu. Hər iki git fsck keçdi. İzlənən fayllardan itkin yoxdur. Staging boşdur. Git diff --check backend-də təmizdir, frontend index.html 194-cü sətirdə artıq boşluq bildirir. Mövcud mənbə faylları istifadəçinin göstərişinə görə bərpa zamanı dəyişdirilmədi. Arxivlə müqayisədə yalnız bu jurnal artırılıb.
- PostgreSQL 17.12 üzərində ayrıca sıfırdan test bazası və 0006 → 0013 → 0014 yüksəlişi keçdi. 0007–0013 faylları 8d2b76c ilə bayt səviyyəsində eynidir. 28/28 PostgreSQL, 28/28 SQLite. Django check və makemigrations --check --dry-run keçdi. Əvvəlki venv natamam qaldığından .qa/python/Scripts/python.exe ayrıca .qa/updated asılılıqları ilə yoxlandı.
- Hazırkı mənbədən .qa/current-check daxilində web build keçdi. Node testləri 8/8. Chrome, Edge, Firefox, WebKit mesajlaşma ssenariləri keçdi. Sınaq qovluğunda brauzer paketlərinin yolu düzəldildi. Windows WebKit-də RTCPeerConnection olmadığından orada sınaq mikrofonunu yaradan hissə keçildi. Əsas tests/browser.cjs faylına bu düzəliş köçürülməyib.
- Standart SQLite ilə paralel zəng sınağında database is locked baş verdi. Ayrı .qa/current-check/DMS_BE/sqlite_browser.py sınaq mühitində IMMEDIATE tranzaksiyaları və 15 saniyə gözləmə ilə keçdi. .qa/current-check/DMS_BE/pg_browser.py ilə müvəqqəti PostgreSQL və Chrome sınağı da keçdi. Bu iki sınaq həmin andakı kodun ayrıca surəti üzərindədir, əsas faylların sonrakı redaktələrini avtomatik götürmür. Zəng rəddi, iki istiqamətli RTP, mikrofon, müddət, bitirmə, iki oflayn mesajın düzgün sıra ilə bir dəfə çatması, paralel token yeniləməsi və çıxış təsdiqləndi. Çıxışda əvvəl qeydiyyatdan keçməyən bildiriş cihazının silinməsi 404 verdi, hesabdan çıxış tamamlandı.
- Göndərmədən ikinci pəncərədə görünməyə qədər tək ölçümlər SQLite ilə Chrome 371 ms, Edge 281 ms, Firefox 436 ms, WebKit 405 ms, PostgreSQL ilə Chrome 2093 ms. PostgreSQL-də iki giriş və söhbətin açılması 7821 ms oldu. Bunlar lokal, fərqli yüklə aparılmış tək sınaqlardır. Production performansını göstərmir.
- APK debug imzası ilə sınaq üçündür. Production API ünvanına yönəlir. Köhnə server ilə yeni tətbiqin tam uyğunluğu təsdiqlənməyib. Secret, TURN, production DB, Render parametrləri dəyişdirilmədi. Push, merge, deploy və production migration edilmədi.
- Açıq qalanlar arasında Render–Neon hədəfi, aktiv bərpa nöqtəsi, 0008 indeksinin yazıları gözlətmə müddəti, Redis-in real bağlantısı, JWT-nin localStorage-də saxlanması, fiziki audio marşrutu, real FCM/APNs/Web Push, iOS build, release imzası və şəbəkələrarası zəng sınaqları var. Xarici konfiqurasiyalar üçün LOCAL_QA.md və ANDROID_DEVICE_TESTING.md sənədlərinə baxın.

## Yekun mərhələ 1–2. Yenilənmiş canlı yoxlama

- Neon Console dms / production / neondb. Yalnız metadata SELECT. django_migrations 24 qeyd, users son 0006. users_message 327680 bayt, 9 sütun, 5 indeks, client_id unikaldır. 0007–0014 və token_blacklist cədvəlləri görünmür. 6 saatlıq bərpa pəncərəsi və bir snapshot var. Bərpa sınağı aparılmadı. Canlı migration edilmədi.
- Render DMS_BE Free, main, e4cfdb9 Live, pip install və Daphne ASGI, Pre-Deploy boş, health check path boşdur. Son 24 saatın görünən loglarında HTTP 200, WSCONNECT və WSDISCONNECT görünür. Görünən hissədə Traceback və 500 tapılmadı. PG* parametrləri, SECRET_KEY, REDIS_URL və Cloudinary adları var. Firebase, APNs və VAPID adları görünmür. Dəyərlər açılmadı. PGHOST hədəfi və Redis bağlantısı hələ təsdiqlənmir.

## Yekun mərhələ 3–6. Auth, bildiriş, zəng, interfeys

- İlk release üçün imza açarı Windows hesabı ilə qorunan, repo xaricindəki qovluqda yaradıldı. Hər iki Capacitor sync və 8 Node testi keçdi. Android FCM məlumat mesajlarını hesab və aktiv söhbət üzrə süzür, zəng və buraxılmış zəng ayrıca işlənir. Firebase faylı və telefon yoxdur. APNs payload yeniləndi. Real çatdırılma açıqdır.
- Access token login sessiyasına bağlandı. Çıxış həmin sessiyanın yenilənmiş tokenlərini və açıq socket-lərini də ləğv edir. Digər sessiya qalır. Brauzerdə standart saxlama sessionStorage oldu. Yadda saxla seçimi və native tətbiq davamlı yaddaş istifadə edir. Giriş, gecikmə xəbərdarlığı, şifrə yardımı, sorğu birləşdirməsi və fokus üslubu dəyişdirildi. Zəng tarixçəsi və buraxılmış zəng artıq serverdə hazırlanır.
- npm audit və pip-audit məlum zəiflik bildirmədi. dms_preflight əmri hədəfi, cədvəl, indeks, migration tarixçəsi, kilid və Redis PING yoxlayır. Lokal 24 migration başlanğıcında 20 gözləyən addım, sonda 0. 35 PostgreSQL testi keçdi. İlk sınaqda standart Django migration-larının test bazasında çatışmadığı müəyyən edildi və başlanğıc düzəldildi. İstifadəçi və mesaj qeydinin saxlanması yoxlandı. Silməyə ehtiyac olmadı.

## Yekun mərhələ 7–10. Release və lokal son yoxlama

- [DMS_BE/DEPLOYMENT.md](DMS_BE/DEPLOYMENT.md) əlavə edildi. Sənəddə Render start qaydası, məcburi `SECRET_KEY`, şərti `REDIS_URL`, migration preflight, lock timeout, backup/PITR şərti və rollback qaydası yazılıb. Production migration və push aparılmayıb.
- Müvəqqəti Android API 37 emulyatorunda imzalanmış `artifacts/DMS-release.apk` ADB ilə quraşdırıldı. Tətbiq prosesinin aktiv qalması və Azərbaycan dilində giriş ekranının açılması təsdiqləndi. Sistem launcher xəbərdarlıqları DMS qəzası deyildi. Sınaqdan sonra emulyator bağlandı.
- Release APK `apksigner verify` ilə yoxlanıldı: v2 imzası keçdi, bir imzalayan var. Fayl ölçüsü 3,468,265 bayt, SHA-256 `F84EC1985E28513232C80967D70E2759B51E477B6C9CCA64ECC33087A0709495`.
- Backend izolyasiya edilmiş PostgreSQL 17.12 mühitində `36/36` test keçdi. `0007–0014` planı ardıcıl tətbiq edildi, sonra `showmigrations users` bütün migration-ları tətbiq olunmuş göstərdi, `makemigrations --check --dry-run` dəyişiklik tapmadı və Django system check keçdi.
- Frontend Node testləri `8/8`, `npm run build:web` keçdi. `npm run build` adlı script yoxdur, buna görə layihənin faktiki build script-i olan `build:web` işlədildi.
- Neon production bazasında migration, məlumat silinməsi, Render restart/deploy, GitHub push və əsas branch merge edilmədi. Köhnə mesajların silinməsinə ehtiyac yaranmadı.

### Açıq production məsələləri

- Render-in maskalanmış `PGHOST` və `REDIS_URL` dəyərləri paneldə açılmadan tam hədəf kimi təsdiqlənməyib. Redis PING yalnız trusted Render runtime-da aparıla bilər.
- Neon-da migration history `0006` səviyyəsində müşahidə olunub və PITR imkanları görünür, amma restore sınağı aparılmayıb. Buna görə production migration hələ bloklanır.
- Firebase layihəsi, `google-services.json`, FCM service account, APNs və fiziki Android cihazı yoxdur. Real arxa fon bildirişi və cihazlararası zəng təsdiqlənməyib.
- iOS build üçün macOS/Xcode və Apple imzası yoxdur. TURN konfiqurasiyasına toxunulmayıb.

## Production sıfırlama və canlı yoxlama — 27 dekabr 2026

- İstifadəçinin açıq təsdiqi ilə yalnız Neon `dms / production / neondb` bazasının `public` sxemi sıfırlandı. Başqa layihə, branch və baza dəyişdirilmədi.
- Render `DMS_BE` servisi `99ee86e7f3ed8f6ff9e06328aa6dd89c7f28db35` commit-indən uğurla deploy oldu. Start command migration, `dms_preflight` və Daphne ASGI-ni ardıcıl işlədir.
- Render logunda `users.0007`–`users.0014` daxil olmaqla bütün migration-lar `OK`, `Pending: 0`, PostgreSQL preflight `OK`, Redis `PING OK` və Daphne listener görünür.
- Neon read-only yoxlaması: database `neondb`, `users` üçün 14 migration, son migration `0014_add_message_actions`, 24 public cədvəl, `users_message` və `users_devicereceipt` mövcuddur.
- Production health endpoint `/healthz/` `200 application/json` qaytardı. Frontend GitHub Pages URL-i `200` qaytardı.
- Yeni `admin` superuser hesabı yaradıldı və production API login real olaraq `200` qaytardı. Authenticated `/api/employees/` və `/api/conversations/` endpoint-ləri `200` qaytardı.
- Administrator parolu repoya və loglara yazılmadı; Windows istifadəçisinə bağlı DPAPI qorunan faylda repo xaricində saxlanılır: `%LOCALAPPDATA%\DMS\initial-admin-password.xml`.
- Lokal son Git yoxlaması: frontend `main` `a684603f4a123877345ecee7e61674d8e32294f3`, backend `main` `99ee86e7f3ed8f6ff9e06328aa6dd89c7f28db35`; hər iki iş ağacı təmizdir.

### Qalan məhdudiyyətlər

- Real FCM/APNs cihaz çatdırılması, fiziki Android audio marşrutu, iOS build və TURN-a bağlı zəng sınağı aparılmayıb. TURN konfiqurasiyasına toxunulmayıb.
- Render Free planında interaktiv Shell yoxdur; Redis yoxlaması deploy preflight logundakı `PING OK` nəticəsi ilə təsdiqlənib.
- Neon backup/PITR imkanları mövcuddur, lakin restore sınağı aparılmayıb. Baza artıq istifadəçi təsdiqi ilə təmiz qurulduğundan əvvəlki production məlumatları bərpa edilməyib.
