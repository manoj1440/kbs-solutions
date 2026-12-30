# API conventions

Base path `/api/v1`. JSON only. OpenAPI generated from Zod schemas at `/api/docs` (dev only).

## Envelope
```json
// success
{ "data": { ... }, "meta": { "requestId": "…", "asOf": "2026-09-22T10:00:00Z" } }
// list
{ "data": [ ... ], "meta": { "requestId": "…", "page": 1, "pageSize": 50, "total": 1234 } }
// error
{ "error": { "code": "TRAINING_GATE_BLOCKED", "message": "Complete Module 3 to access the calling queue.", "details": {…} }, "meta": { "requestId": "…" } }
```
Error codes are an enum in `@kbs/shared` (`ErrorCode`). Messages are role-appropriate and never reveal whether another user/customer exists (REQ-23 §23.1).

## Auth
- `POST /auth/otp/request { mobile, purpose }` → `{ challengeId, expiresInSec, resendAfterSec }`
- `POST /auth/otp/verify { challengeId, code, platform, deviceId? }` → `{ accessToken, refreshToken, user, gates }` (mobile) or sets cookies (web when `platform=WEB`).
- `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` → user + `gates` object:
  ```json
  { "training": {"required":true,"passed":false,"deadlineAt":"…","currentModule":2},
    "network": {"required":true,"allowed":false,"reason":"OUTSIDE_OFFICE_NETWORK"},
    "onboarding": {"required":true,"complete":false,"step":"BANK_DETAILS"} }
  ```
  Clients route on `gates`; the server enforces the same gates on every protected endpoint.
- `GET /auth/me` also returns `account: { lastLoginAt, supportContact, accessExpiresInSec }` (F-804, optional in the contract).
- Web session lifecycle (F-804): the refresh cookie is `Path=/api/v1/auth` on the API, so web pages never see it. A protected web page without the access cookie goes to `/session?next=…`; that browser page calls `POST /auth/refresh` with credentials (cookie-only, no tokens in the body) and returns, or sends the user to `/login?reason=session-expired|deactivated|required&next=…`. Open web shells refresh two minutes before `accessExpiresInSec`. `POST /auth/logout-all` ends every session of the account.
- `GET /notifications/:id/target` → `{ entityType, entityId, targetRole }` after a scope re-check; `targetRole` is set for `User` targets so the web opens the Telecaller or Advisor page.

## Public endpoints (no auth)
- `GET /health` → `{ status, db, redis, queues, outbox, commit, time }`; `commit` is the deployed git SHA on Render (`RENDER_GIT_COMMIT`), `null` elsewhere — CD waits for it (F-907).
- `GET /app/version` → `{ android: { minVersion, latestVersion, downloadUrl }, ios: {…} }` from SystemConfig `app.<platform>.*` (F-819). The mobile `UpdateGate` blocks below `minVersion` and offers the update below `latestVersion`; unreachable/unset never blocks.
- Web deployments call the API same-origin: `NEXT_PUBLIC_API_URL=/api/v1` and Next rewrites `/api/v1/*` to `API_URL`, so the auth cookies are first-party on the web domain (F-907).

## Headers
`Authorization: Bearer <access>` (mobile) · cookie (web) · `Idempotency-Key: <uuid>` on POST/PUT that create side effects · `X-Request-Id` optional (echoed) · `X-Network-Ssid-Hint` optional (Telecaller mobile).

## Provenance on every status-bearing DTO
```ts
{ value: 'Decisioned Cases' | null, raw: '<exact cell text>' | null,
  provenance: 'BANK_MIS', asOf: '<lastMatchedAt>' , batchRef: 'KBS-B-…' | null,
  display: 'Decisioned Cases' | 'Not reported' | 'Awaiting MIS Update' }
```
`display` is computed server-side by one function in `@kbs/shared` so web and mobile never disagree (REQ-13 §13.6).

## Masking
Default responses mask `mobile` (`+91••••••1234`), `pan` (`•••••1234F`), bank account (last 4). A `?reveal=pan` query needs the `SENSITIVE_REVEAL` permission for that entity and writes `SensitiveAccessLog`. Payee bank for payment: `GET /payouts/requests/:id/payee?reveal=bank` (Accounts/Admin, dual-approved requests only; logged as `BANK_ACCOUNT` / `PAYOUT_PAYMENT`). Bank transfer references are masked to the last 4 in the Advisor receipt (`maskTransferReference`).

## Pagination & filtering
`?page=&pageSize=(≤200)&sort=field:asc|desc&filter[field]=value`. Filters are whitelisted per endpoint via Zod.

## Role scoping
Every list/get service takes `Actor` (`userId, role, teamUserIds[]`) and applies a scope `where` builder. Controllers never query Prisma directly.

## Long-running operations (F-508, ADR-013)
`POST /mis/batches/:id/preview` and `/apply` return the result directly for batches up to `mis.asyncRowThreshold` rows. Above it they return `201 { queued: true, alreadyRunning, batchId, stage, job }` and run in the background; poll `GET /mis/batches/:id/job` (`job.status` QUEUED → RUNNING → SUCCEEDED | FAILED, `job.progress {phase, done, total}`). Triggering again while a job is active returns the same job with `alreadyRunning: true`.

F-831: `GET /leads/:id/bank-match-correction?toLead=` (Admin, writes nothing) says what correcting a wrong bank match would change or why it is refused; `POST` the same path with `{ reason, toLead?, reference? }` does it. `reference` is needed when the lead carries more than one bank application. Refusals are `409 CONFLICT`.

F-809: `GET /mis/applications` + `/mis/applications/summary` list the cumulative bank-reported state per application (`BankStatusSnapshot` + lead, mobiles masked) with `bankId/q/stage/decision/activation` filters; `POST /mis/batches` accepts `profileId` optional — omitted resolves to the bank's latest APPROVED profile (the shared MIS layout).

F-816: `POST /mis/batches` needs only `{ bankId, fileId }`; a bank with no APPROVED profile gets one built from `STANDARD_MIS_FORMAT` (audited `misProfile.standard`), so `MIS_PROFILE_NOT_APPROVED` now appears only when a DRAFT `profileId` is passed explicitly. `POST /calling-list/batches` reads the fixed columns (NAME / MOBILE / Pincode, PAN optional) and returns the batch already `VALIDATED` with its report; a file without those columns is `400 VALIDATION_FAILED` and no batch is created. `PUT …/mapping` stays for batches left in `UPLOADED`. `POST /pincode-coverage { bankId, fileId }` imports a coverage list in `STANDARD_PINCODE_FORMAT` (header `Pincode`, case/alias tolerant) and makes it the bank's live list at once (`IMPORTED`, standard profile APPROVED, older profiles RETIRED); no Pincode column → `400` and nothing changes. `GET /pincode-coverage` lists each active bank's live list (rows, sourceable, file, uploader).

F-810: `GET /leads/summary` returns scope-aware cumulative buckets (`total/matched/awaitingMis/approved/declined/inProcess/cardsActive/cardsInactive/decisionBlank/activationBlank`) for the same actor scope as `GET /leads` — powers the compact leads tiles without an extra list fetch.

F-814: `GET /mis/freshness` (Admin only since F-826) → `{ banks: [{ bankCode, bankName, lastAppliedAt | null }], asOf }` for every active bank — the web shell's MIS clock; per bank, never one global status. `GET /dashboards/admin/home` with both `from` and `to` adds `previous` (same figures for the equal-length range just before; `null` otherwise). `GET /dashboards/admin/trend?from&to[&bucket=day|week]` (Admin) → per-IST-day/week `{ start, leads, approved, activated, payoutEarnedInr, calls, connected }`; range ≤ 366 days, default bucket day up to 92 days; buckets sum to `admin/home` for the same range. `GET /dashboards/admin/today` (Admin) → counts + up to 5 items for follow-ups due (incl. overdue), advisors awaiting review, payout requests awaiting the Admin, and unmatched/conflict MIS rows.

F-908 (data-principal rights; no `@RequireGates`, so a pending Advisor or a gated Telecaller can still use them): `POST /privacy/requests { type: ACCESS|CORRECTION|ERASURE|GRIEVANCE, details? }` (`PRIVACY_REQUEST_CREATE`, every role; `Idempotency-Key`; CORRECTION/GRIEVANCE need details ≥ 10 chars) → `DataRequestView` (`provenance: KBS_OPERATIONAL`, `asOf`); a second OPEN/IN_PROGRESS request of the same type is `409 CONFLICT`. `GET /privacy/requests/mine` → own requests (no staff note). `GET /privacy/me/export` → `PersonalDataExport` (`format: kbs-personal-data/v1`): profile with masked mobile, payee profile with bank last 4 only (never decrypted), consents (version, time, scopes; no IP hash), reporting history, own leads by reference/card/bank/bank-reported stage-decision-activation (no customer name, mobile or PAN), own payout requests, sessions (platform, user agent, active), own data requests; audited `privacy.export`. Admin (`PRIVACY_REQUEST_MANAGE`): `GET /privacy/requests?queue=open|closed&status&type&page&pageSize` (oldest `dueAt` first; `meta.counts {OPEN, IN_PROGRESS, COMPLETED, REJECTED, overdue}`), `GET /privacy/requests/:id`, `PATCH /privacy/requests/:id { status?, staffNote?, resolutionNote?, assignToMe? }` — OPEN → IN_PROGRESS → COMPLETED|REJECTED (OPEN may close directly), `resolutionNote` ≥ 10 chars required to close, closed is final (`409`), compare-and-set on status. Audited `privacy.request.create` / `privacy.request.update`.

F-908 onboarding consent: `PUT /onboarding/me/consent { privacyNoticeVersion, identityConsent: true, termsAccepted: true, scopes?: ['IDENTITY_VERIFICATION','PRIVACY_NOTICE_AND_TERMS'] }` — `scopes` is optional for app versions already installed (both scopes are then recorded); when sent it must name both.
