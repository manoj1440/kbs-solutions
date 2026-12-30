# Features index and roadmap

Each feature file is the unit of work: small enough for one session, fully traceable to `REQ-xx` sections and QA ids. Statuses: `PLANNED` → `IN_PROGRESS` → `DONE`; `BLOCKED` = cannot proceed until a business/legal OPEN item is resolved (see `DOCS/analysis/01-gap-analysis.md`).

## Build order (roadmap)

1. **Foundation** F-001 → F-006 (this is the 'core' that must exist before anything else).
2. **Core services** F-107, F-109, F-103, F-104, F-101, F-102, F-110, F-108, F-111, F-105, F-106.
3. **Shells** F-803, F-801, F-802, F-804 (login + role routing on both platforms).
4. **Vertical slice 1 — Telecaller lifecycle**: F-201, F-202, F-203, F-204, F-205, F-301, F-302.
5. **Vertical slice 2 — Calling desk**: F-306, F-304, F-303, F-305, F-403, F-404, F-308, F-307, F-312, F-309, F-310, F-311, F-313, F-314.
6. **Vertical slice 3 — Advisor**: F-401, F-402, F-405, F-406, F-407, F-315.
7. **Vertical slice 4 — MIS**: F-501, F-502, F-504, F-503, F-505, F-506, F-408, F-409, F-410, F-507.
8. **Vertical slice 5 — Payouts**: F-601, F-602, F-603, F-604, F-605, F-606.
9. **Cross-cutting**: F-701, F-702, F-703, F-704.
10. **Hardening/release**: F-901 → F-906.

## Index

| File | Title | Group | Status | Depends on |
|---|---|---|---|---|
| [F-001-monorepo-tooling.md](./F-001-monorepo-tooling.md) | F-001 Monorepo tooling | Foundation | DONE | — |
| [F-002-infra-and-env.md](./F-002-infra-and-env.md) | F-002 Local infrastructure and environment files | Foundation | DONE | F-001 |
| [F-003-app-scaffolds.md](./F-003-app-scaffolds.md) | F-003 Application scaffolds (api, web, mobile) | Foundation | DONE | F-001, F-002 |
| [F-004-shared-package.md](./F-004-shared-package.md) | F-004 `@kbs/shared` contracts package | Foundation | DONE | F-001 |
| [F-005-database-schema.md](./F-005-database-schema.md) | F-005 `@kbs/db` Prisma schema — full domain | Foundation | DONE | F-001, F-002, F-004 |
| [F-006-ui-tokens.md](./F-006-ui-tokens.md) | F-006 `@kbs/ui-tokens` design tokens | Foundation | DONE | F-001 |
| [F-101-otp-authentication.md](./F-101-otp-authentication.md) | F-101 OTP-only authentication and sessions | Core | DONE | F-003, F-004, F-005, F-109 |
| [F-102-rbac-and-scoping.md](./F-102-rbac-and-scoping.md) | F-102 RBAC, permissions matrix and data scoping | Core | DONE | F-101 |
| [F-103-audit-and-logging.md](./F-103-audit-and-logging.md) | F-103 Audit log, sensitive-access log, request ids, redacted logging | Core | DONE | F-003, F-005 |
| [F-104-system-config.md](./F-104-system-config.md) | F-104 SystemConfig with history and launch-gate checklist | Core | DONE | F-005, F-102, F-103 |
| [F-105-user-administration.md](./F-105-user-administration.md) | F-105 User administration and lifecycle | Core | DONE | F-101, F-102, F-103 |
| [F-106-reporting-hierarchy-agent-codes.md](./F-106-reporting-hierarchy-agent-codes.md) | F-106 Reporting hierarchy and Agent Codes | Core | DONE | F-105 |
| [F-107-common-http-conventions.md](./F-107-common-http-conventions.md) | F-107 Common HTTP conventions: envelope, errors, pagination, idempotency | Core | DONE | F-003, F-004 |
| [F-108-files-module.md](./F-108-files-module.md) | F-108 Files: upload, storage port, scan status, presigned access | Core | DONE | F-102, F-103, F-109 |
| [F-109-provider-ports.md](./F-109-provider-ports.md) | F-109 Provider ports and mock adapters | Core | DONE | F-003 |
| [F-110-jobs-and-outbox.md](./F-110-jobs-and-outbox.md) | F-110 Background jobs (BullMQ), worker mode and outbox | Core | DONE | F-002, F-003 |
| [F-111-access-gates.md](./F-111-access-gates.md) | F-111 Access gates (training / network / onboarding) in `/auth/me` and guards | Core | DONE | F-101, F-102, F-104 |
| [F-201-manager-creates-telecaller.md](./F-201-manager-creates-telecaller.md) | F-201 Manager creates Telecaller (name + mobile) with employee code | Training | DONE | F-105, F-106 |
| [F-202-training-content-admin.md](./F-202-training-content-admin.md) | F-202 Training content administration (modules, videos, MCQs, thresholds) | Training | DONE | F-104, F-108 |
| [F-203-training-enrollment-and-gate.md](./F-203-training-enrollment-and-gate.md) | F-203 Training enrollment, 72-hour window, sequential modules, assessment | Training | DONE | F-111, F-201, F-202 |
| [F-204-training-expiry-and-reactivation.md](./F-204-training-expiry-and-reactivation.md) | F-204 Deadline expiry deactivation and Manager reactivation | Training | DONE | F-110, F-203 |
| [F-205-training-visibility.md](./F-205-training-visibility.md) | F-205 Training progress visibility for Manager and Admin | Training | DONE | F-203, F-204 |
| [F-301-office-network-policy.md](./F-301-office-network-policy.md) | F-301 Office-network policy, WFH exceptions and network gate | Telecaller ops | DONE | F-104, F-111 |
| [F-302-mobile-secure-screens.md](./F-302-mobile-secure-screens.md) | F-302 Android protected screens (FLAG_SECURE) and residual-risk documentation | Telecaller ops | IN_PROGRESS | F-802 |
| [F-303-customer-list-import.md](./F-303-customer-list-import.md) | F-303 Admin customer calling-list import | Telecaller ops | DONE | F-108, F-110, F-104, F-306 |
| [F-304-pincode-master.md](./F-304-pincode-master.md) | F-304 Pincode master reference and location resolution | Telecaller ops | DONE | F-108 |
| [F-305-automatic-allocation.md](./F-305-automatic-allocation.md) | F-305 Automatic allocation of accepted records to trained Telecallers | Telecaller ops | DONE | F-303, F-203, F-104 |
| [F-306-contact-suppression.md](./F-306-contact-suppression.md) | F-306 Contact suppression (do-not-contact) enforcement | Telecaller ops | DONE | F-005, F-103 |
| [F-307-calling-queue.md](./F-307-calling-queue.md) | F-307 Telecaller calling queue, follow-ups, hidden history | Telecaller ops | DONE | F-111, F-305, F-306, F-802 |
| [F-308-card-lookup-by-pincode.md](./F-308-card-lookup-by-pincode.md) | F-308 Card lookup by customer pincode (sourceability ∩ publication) | Telecaller ops | DONE | F-403, F-404, F-307 |
| [F-309-call-initiation-and-recording.md](./F-309-call-initiation-and-recording.md) | F-309 In-app call initiation via telephony port, provider events, recordings | Telecaller ops | DONE | F-109, F-307, F-108 |
| [F-310-call-outcomes-and-interest.md](./F-310-call-outcomes-and-interest.md) | F-310 Call outcomes, operational remarks, follow-up/hide, calling interest | Telecaller ops | DONE | F-309, F-306 |
| [F-311-whatsapp-sharing.md](./F-311-whatsapp-sharing.md) | F-311 WhatsApp sharing: benefit PDF, official ID, application link | Telecaller ops | DONE | F-109, F-308, F-312, F-403 |
| [F-312-official-id-card.md](./F-312-official-id-card.md) | F-312 Official Telecaller ID card | Telecaller ops | DONE | F-201, F-108 |
| [F-313-manager-team-operations.md](./F-313-manager-team-operations.md) | F-313 Manager team operations views | Telecaller ops | DONE | F-205, F-305, F-309, F-310, F-311 |
| [F-314-communications-oversight.md](./F-314-communications-oversight.md) | F-314 Telephony, WhatsApp delivery and recording oversight (org-wide) | Telecaller ops | DONE | F-309, F-310, F-311, F-313 |
| [F-401-advisor-onboarding.md](./F-401-advisor-onboarding.md) | F-401 Advisor self-registration and verified onboarding | Advisor | DONE | F-101, F-108, F-109, F-111 |
| [F-402-agent-code-in-onboarding-and-profile.md](./F-402-agent-code-in-onboarding-and-profile.md) | F-402 Agent Code in signup and profile (Advisor-facing) | Advisor | DONE | F-106, F-401 |
| [F-403-card-catalogue-admin.md](./F-403-card-catalogue-admin.md) | F-403 Bank and credit-card catalogue administration | Advisor | DONE | F-108, F-104 |
| [F-404-bank-pincode-profiles-and-import.md](./F-404-bank-pincode-profiles-and-import.md) | F-404 Bank-specific pincode profiles, import and sourceability | Advisor | DONE | F-108, F-110, F-403 |
| [F-405-advisor-catalogue-browse.md](./F-405-advisor-catalogue-browse.md) | F-405 Advisor card discovery: catalogue, categories, search, filters, detail | Advisor | DONE | F-403, F-404, F-802 |
| [F-406-advisor-create-lead.md](./F-406-advisor-create-lead.md) | F-406 Advisor creates customer operational lead (multi-step) | Advisor | DONE | F-405, F-304, F-109, F-107 |
| [F-407-link-initiation-and-bank-reference.md](./F-407-link-initiation-and-bank-reference.md) | F-407 Application-link initiation and bank reference linkage | Advisor | DONE | F-406, F-311, F-403 |
| [F-408-my-leads-and-lead-detail.md](./F-408-my-leads-and-lead-detail.md) | F-408 My Leads list, search, filters and lead detail with MIS history | Advisor | DONE | F-407, F-506 |
| [F-409-pending-actions-and-followup-tasks.md](./F-409-pending-actions-and-followup-tasks.md) | F-409 Pending Actions and operational follow-up tasks | Advisor | DONE | F-408, F-701 |
| [F-410-advisor-profile-and-support.md](./F-410-advisor-profile-and-support.md) | F-410 Advisor profile and support | Advisor | DONE | F-401, F-402 |
| [F-315-manager-advisor-drilldown.md](./F-315-manager-advisor-drilldown.md) | F-315 Manager Advisor team drill-down (web + mobile) | Advisor | DONE | F-106, F-408, F-506, F-603, F-604, F-702 |
| [F-316-telecaller-application-reference-and-performance.md](./F-316-telecaller-application-reference-and-performance.md) | F-316 Telecaller application reference → MIS status + own performance | Telecaller ops | DONE | F-310, F-311, F-505, F-903, F-313 |
| [F-501-mis-import-profiles.md](./F-501-mis-import-profiles.md) | F-501 MIS import profiles (bank/version) with HDFC v1 seed | MIS | DONE | F-104, F-403 |
| [F-502-mis-upload-parse-map.md](./F-502-mis-upload-parse-map.md) | F-502 MIS upload, parse and map stages (raw preservation) | MIS | DONE | F-501, F-108, F-110 |
| [F-503-mis-preview.md](./F-503-mis-preview.md) | F-503 MIS preview and anomaly report | MIS | DONE | F-502, F-504 |
| [F-504-mis-matching-and-quarantine.md](./F-504-mis-matching-and-quarantine.md) | F-504 Deterministic MIS matching, quarantine and Admin resolution | MIS | DONE | F-502, F-407 |
| [F-505-mis-apply-snapshot-history.md](./F-505-mis-apply-snapshot-history.md) | F-505 MIS apply: snapshot, change history, delta/full semantics, idempotency | MIS | DONE | F-504, F-110 |
| [F-506-status-display-dtos-and-components.md](./F-506-status-display-dtos-and-components.md) | F-506 Status display: DTO shaping, web table, mobile row, badges | MIS | DONE | F-505, F-803 |
| [F-507-mis-integrity-dashboard.md](./F-507-mis-integrity-dashboard.md) | F-507 MIS integrity and freshness dashboard, unmatched cases | MIS | DONE | F-505, F-504 |
| [F-508-mis-background-jobs.md](./F-508-mis-background-jobs.md) | F-508 MIS preview/apply as background jobs with progress | MIS | DONE | F-503, F-505, F-110, F-905 |
| [F-601-payout-rules-and-rates.md](./F-601-payout-rules-and-rates.md) | F-601 Payout rules and rate tables (versioned, per bank) | Payouts | DONE | F-104, F-403 |
| [F-602-entitlement-evaluation.md](./F-602-entitlement-evaluation.md) | F-602 Entitlement evaluation from applied MIS batches | Payouts | DONE | F-601, F-505, F-106 |
| [F-603-advisor-payout-request-and-reservation.md](./F-603-advisor-payout-request-and-reservation.md) | F-603 Advisor payout ledger and request creation with atomic reservation | Payouts | DONE | F-602, F-107 |
| [F-604-dual-approval.md](./F-604-dual-approval.md) | F-604 Dual approval (Manager + Admin), rejection and release | Payouts | DONE | F-603 |
| [F-605-accounts-payment-recording.md](./F-605-accounts-payment-recording.md) | F-605 Accounts queue, external payment record, proof and paid state | Payouts | DONE | F-604, F-108 |
| [F-606-payout-reconciliation-and-exceptions.md](./F-606-payout-reconciliation-and-exceptions.md) | F-606 Payout reconciliation views and exception handling | Payouts | DONE | F-605, F-602 |
| [F-701-notifications.md](./F-701-notifications.md) | F-701 Notifications: outbox fan-out, in-app centre, push, dedupe, deep links | Dashboards & notifications | DONE | F-110, F-109, F-102 |
| [F-702-manager-dashboard.md](./F-702-manager-dashboard.md) | F-702 Manager dashboard | Dashboards & notifications | DONE | F-313, F-408, F-602, F-604 |
| [F-703-admin-dashboards.md](./F-703-admin-dashboards.md) | F-703 Admin dashboards (executive, telecaller, manager, advisor, bank/card mix, payouts) | Dashboards & notifications | DONE | F-702, F-507, F-606 |
| [F-704-audit-dashboard.md](./F-704-audit-dashboard.md) | F-704 Data and permissions audit dashboard | Dashboards & notifications | DONE | F-103, F-104 |
| [F-801-web-shell.md](./F-801-web-shell.md) | F-801 Web shell: layout, navigation, OTP login, role routing | UX shells | DONE | F-003, F-006, F-101, F-111 |
| [F-802-mobile-shell.md](./F-802-mobile-shell.md) | F-802 Mobile shell: Expo Router, OTP login, gates routing, base components | UX shells | DONE | F-003, F-006, F-101, F-111 |
| [F-803-status-and-provenance-components.md](./F-803-status-and-provenance-components.md) | F-803 Shared status/provenance component set (web + mobile) | UX shells | DONE | F-006, F-004 |
| [F-804-web-session-and-account-screens.md](./F-804-web-session-and-account-screens.md) | F-804 Web session continuity and shared account screens (REQ-25 §25.1) | UX shells | DONE | F-101, F-701, F-801 |
| [F-805-mobile-ui-revamp.md](./F-805-mobile-ui-revamp.md) | F-805 Mobile UI revamp: premium design system + every screen | UX shells | DONE | F-802, F-803 |
| [F-806-web-admin-ui-revamp.md](./F-806-web-admin-ui-revamp.md) | F-806 Web Admin UI revamp: rich design system + every Admin page | UX shells | DONE | F-801, F-803, F-804 |
| [F-807-admin-nav-and-business-home.md](./F-807-admin-nav-and-business-home.md) | F-807 Admin navigation by responsibility + business-first home | UX shells | DONE | F-806, F-703 |
| [F-808-admin-calling-records-and-caller-performance.md](./F-808-admin-calling-records-and-caller-performance.md) | F-808 Admin Calling: one records page + one caller performance page | Telecaller ops | DONE | F-303, F-305, F-307, F-313, F-314 |
| [F-809-admin-mis-business-view.md](./F-809-admin-mis-business-view.md) | F-809 Admin MIS: business-first records view | MIS | DONE | F-501–F-505, F-507, F-808 |
| [F-810-leads-browser-compact.md](./F-810-leads-browser-compact.md) | F-810 Leads: compact browser + summary tiles | Leads | DONE | F-408, F-809 |
| [F-811-compact-list-pattern-everywhere.md](./F-811-compact-list-pattern-everywhere.md) | F-811 Compact list/table pattern on every Admin + Manager page | Web UX | DONE | F-806, F-808, F-809, F-810 |
| [F-812-admin-home-business-numbers.md](./F-812-admin-home-business-numbers.md) | F-812 Admin home: business numbers only (`/dashboards/admin/home`) | Web UX | DONE | F-808, F-809, F-810, F-811 |
| [F-813-common-data-table.md](./F-813-common-data-table.md) | F-813 Common DataTable (TanStack v9) for all web tables | Web UX | DONE | F-806, F-811 |
| [F-814-web-ui-v2.md](./F-814-web-ui-v2.md) | F-814 Web UI v2: refined navy + teal, page by page (+ admin trends, dark mode) | Web UX | IN_PROGRESS | F-806, F-811, F-812, F-813 |
| [F-815-mobile-home-agenda.md](./F-815-mobile-home-agenda.md) | F-815 Mobile: Today agenda + MIS freshness on role homes (keeps indigo + gold) | UX shells | DONE | F-805, F-814 |
| [F-816-mis-as-business-rule.md](./F-816-mis-as-business-rule.md) | F-816 Web: MIS is a business rule, not the centre of the app (fixed upload formats) | Web UX | DONE | F-809, F-814, F-303 |
| [F-817-web-reference-redesign.md](./F-817-web-reference-redesign.md) | F-817 Web: reference redesign (neutral canvas, black primary, orange accent, top pill nav + rail) | Web UX | DONE | F-814, F-813, F-816 |
| [F-818-mobile-glass-web-palette.md](./F-818-mobile-glass-web-palette.md) | F-818 Mobile: glass UI + the web palette (cream, near-black, orange, teal) | UX shells | DONE | F-805, F-817 |
| [F-819-app-updates-ota-and-forced.md](./F-819-app-updates-ota-and-forced.md) | F-819 Mobile app updates: automatic OTA + forced native update | UX shells | DONE | F-818, F-104 |
| [F-820-mobile-redesign.md](./F-820-mobile-redesign.md) | F-820 Mobile redesign: flat canvas, borderless cards, Manrope, orange primary, auto-verify OTP, bottom bar | UX shells | DONE | F-818, F-805 |
| [F-821-web-redesign.md](./F-821-web-redesign.md) | F-821 Web redesign: flat canvas, labelled sidebar, orange primary, status dot, ink hero, Manrope | Web UX | DONE | F-817, F-820 |
| [F-822-manager-leads-per-advisor.md](./F-822-manager-leads-per-advisor.md) | F-822 Manager: every lead per Advisor with full detail (Manager share: see F-825) | Manager | DONE | F-315, F-408 |
| [F-823-manager-sells.md](./F-823-manager-sells.md) | F-823 A Manager also sells: same lead flow as an Advisor, paid through KBS (Admin alone approves) | Manager | DONE | F-822, F-401, F-603 |
| [F-824-advisor-referral-codes.md](./F-824-advisor-referral-codes.md) | F-824 An Advisor's own Agent Code: Advisors who join with it report to that Advisor, who reads their leads (share settled outside KBS) | Hierarchy | DONE | F-106, F-822 |
| [F-825-manager-team-share.md](./F-825-manager-team-share.md) | F-825 A Manager's share when their Advisor's card is activated, paid through KBS (one level, start date) | Payouts | DONE | F-823, F-824 |
| [F-826-mis-admin-only.md](./F-826-mis-admin-only.md) | F-826 MIS stays in the Admin panel: every other role reads the lead's status, never its source | Cross-cutting | DONE | F-408, F-816 |
| [F-827-filter-skeletons.md](./F-827-filter-skeletons.md) | F-827 Skeletons while filtered results load, on every web page and app list | Cross-cutting | IN REVIEW | F-806, F-811 |
| [F-828-cleaner-layouts.md](./F-828-cleaner-layouts.md) | F-828 Cleaner layouts, cards, tables and rows for every role | Cross-cutting | IN REVIEW | F-806, F-827 |
| [F-829-business-overview-redesign.md](./F-829-business-overview-redesign.md) | F-829 Business overview redesign (Admin home) | Cross-cutting | IN REVIEW | F-812, F-827, F-828 |
| [F-830-system-audit.md](./F-830-system-audit.md) | F-830 Whole-system audit before real customers | Cross-cutting | IN REVIEW | F-908 |
| [F-831-correct-bank-match.md](./F-831-correct-bank-match.md) | F-831 Correct a wrong bank match | MIS / Payouts | IN REVIEW | F-505, F-602, F-830 |
| [F-832-audit-leftovers.md](./F-832-audit-leftovers.md) | F-832 What the audit left open | Cross-cutting | IN REVIEW | F-830 |
| [F-901-ci-and-e2e.md](./F-901-ci-and-e2e.md) | F-901 CI hardening and end-to-end suites | Hardening | DONE | F-801, F-802 |
| [F-902-malware-scanning.md](./F-902-malware-scanning.md) | F-902 Malware scanning adapter (ClamAV) | Hardening | DONE | F-108 |
| [F-903-db-level-bank-status-protection.md](./F-903-db-level-bank-status-protection.md) | F-903 Database-level protection of bank-status tables | Hardening | DONE | F-505 |
| [F-904-data-retention.md](./F-904-data-retention.md) | F-904 Data retention and deletion authority (BLOCKED) | Hardening | BLOCKED (structure built, fails closed) | F-104 |
| [F-905-performance-acceptance.md](./F-905-performance-acceptance.md) | F-905 Performance acceptance harness | Hardening | DONE | F-505, F-307 |
| [F-906-android-release.md](./F-906-android-release.md) | F-906 Android APK build and release checklist | Hardening | DONE | F-802, F-302 |
| [F-907-staging-deploy-cicd.md](./F-907-staging-deploy-cicd.md) | F-907 Staging deployment on free tiers + CI/CD | Hardening | DONE | F-901, F-906, F-819 |
| [F-908-launch-audit-hardening.md](./F-908-launch-audit-hardening.md) | F-908 Launch audit: security, polish, DPDP | Hardening | DONE (owner facts pending) | F-904, F-907 |
