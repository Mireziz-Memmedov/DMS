# DMS professional hardening plan

## Scope

Improve the current static JavaScript frontend and Django/Channels backend without changing production data or service configuration. Keep closed registration and existing Azerbaijani, Russian, and English UI support. Preserve all TURN values. Work on `codex/dms-modernization` in each repository; no production push or deploy is part of this plan.

## Phases and acceptance criteria

### 0. Baseline and safe test harness

- Record repository commits, runtime dependencies, current routes, deployment assumptions, and known production symptoms.
- Add isolated local test settings that use SQLite and an in-memory channel layer; never read production DB credentials during tests.
- Add tests for login, closed registration, conversation membership authorization, message idempotency, and WebSocket authentication/access.
- Add frontend unit tests for API refresh/logout behavior and safe message rendering using the existing JavaScript workflow.
- Acceptance: test commands run offline against isolated test data and document exact pass/fail status.

### 1. Security and backend correctness

- Replace permissive host defaults with explicit environment-driven allowed hosts and fail closed on missing production secret.
- Review CORS/CSRF, JWT lifetime/rotation/blacklisting, password policy, login throttling, and WebSocket origin/token handling.
- Enforce participant authorization consistently for every REST and WebSocket action; validate payloads and avoid leaking tokens or message text to logs.
- Add bounded pagination, database transactions, idempotency constraints scoped to sender/conversation, and safe retry behavior.
- Review file/avatar upload limits and content validation; keep uploaded chat media out of scope unless separately requested.
- Acceptance: negative authorization tests, input/security tests, migration drift check, and backend test suite pass.

### 2. Messaging and realtime

- Audit reply, copy, forward, edit, delete-for-me, delete-for-everyone, reactions, delivery/read receipts, message details, ordering, and reconnect behavior against actual frontend/backend contracts.
- Implement missing REST/WebSocket events with server-side permissions and transactional persistence.
- Add stable context menus for click and long press, keyboard access, optimistic state with rollback, and three-language translations.
- Acceptance: API and Channels tests cover two users, replay/idempotency, reload persistence, and unauthorized attempts.

### 3. Frontend UX, accessibility, and performance

- Fix identified responsive header overlap; add skeleton/empty/error states and accessible menu/dialog/focus behavior.
- Preserve AZ/RU/EN and light/dark themes. Use safe DOM text APIs for user content.
- Add cursor pagination, bounded caching, and predictable offline retry without duplicate sends.
- Acceptance: automated browser checks at desktop/tablet/mobile sizes and a documented manual browser matrix.

### 4. Calls and platform behavior

- Audit existing WebRTC signaling, lifecycle, permission handling, reconnect, audio routing, call history, and parallel call behavior.
- Keep TURN configuration unchanged. Test STUN/TURN-dependent network cases only where authorized and clearly mark unavailable cases.
- Add real two-session call tests where a safe test environment and accounts exist; never place calls to real users.
- Acceptance: deterministic signaling tests pass; physical-device and cross-network results are reported separately.

### 5. Push notifications and native apps

- Verify current Capacitor/native artifacts and decide whether to track/rebuild them or retain the browser app only.
- Implement FCM/APNs/Web Push only with real user-provided service configuration; no fake credentials.
- Verify token revocation, privacy preferences, deduplication, deep links, background behavior, and platform restrictions.
- Acceptance: browser tests plus Android device tests; iOS tests require macOS/Xcode and Apple signing resources.

### 6. Production readiness

- Inspect Render, Neon, Redis, Cloudinary, and TURN settings read-only when access is available; do not print secret values.
- Review migration SQL/plan, index lock risk, rollback strategy, and backup/PITR recovery evidence before any production migration.
- Run full tests/builds, inspect deploy logs, and prepare a release report. Production changes require explicit authorization after review.
- Acceptance: deployment target and backup/recovery are verified, critical tests pass, and external prerequisites are listed.

## External prerequisites

- Render and Neon read-only dashboard access for deployment and DB-target verification.
- Confirmed recovery/PITR procedure before any production migration.
- Firebase service configuration and FCM credentials for Android push.
- Apple Developer credentials, APNs setup, macOS/Xcode, and a signing identity for iOS.
- Redis endpoint/credentials if production Channels must use Redis; do not create paid infrastructure without authorization.
- Two disposable test accounts and an isolated test environment for end-to-end messaging/call tests.

## Current implementation status (2026-12-27)

- Phase 0: backend isolated test settings and 21 backend tests are in place; frontend browser test tooling is still absent.
- Phase 1: initial host/secret/CORS safeguards and the message idempotency privacy fix are implemented locally. The broader auth, rate-limit, dependency, and WebSocket-origin audit is still open.
- Phase 2: API and client actions for reply, edit, forward, hide/delete, reactions, read markers, and real-time message updates are implemented locally. Per-device delivered/read receipts remain open.
- Phases 3–6: not complete. UI browser verification, calls, push/native, production service review, and deployment readiness still require additional implementation and/or external access.
- Production migration execution is blocked: the current Git history contains earlier `0007`–`0013` migrations. Local `0014` has an introspection-based additive schema step for objects overlapping historical `0007`, but production migration recorder/schema, constraint names, and lock behavior still require read-only verification before execution.

## Current known risks

- The last live browser QA observed `500` responses for authenticated conversations and notification preferences before the rollback deployment was verified.
- Production `users` migration history was previously observed at migration 0006; migrations 0007-0013 were later reverted from code. Do not infer current DB state without a fresh read-only check.
- At baseline, the backend had no tests; the local machine still has no PostgreSQL server, so all current backend tests use isolated SQLite settings.
- Current frontend is static JavaScript with no tracked package manifest or test/build command.
- Access and refresh tokens remain in browser `localStorage`. New frontend code uses WebSocket subprotocol auth, while the backend temporarily accepts query-string tokens for older clients. The wildcard host setting has been removed, but Render environment values are not verified.
