# F-826 MIS stays in the Admin panel

Status: IN REVIEW (2026-12-19, session 33). Owner request: "a lot of places including managers, advisors I see the MIS
match … we dont want to tell them how we are populating the results, so they should be able to see the status of that
lead only and everything related to the lead. MIS is only for the admin panel where he uploads MIS so all the leads can
be updated".

Owner deviation from the PRD: REQ-11 §11.8–§11.10 (Advisor sees "MIS update history", MIS filters, raw values) and
REQ-15 §15.2 (Manager sees "matched in MIS" and MIS recency). `DOCS/requirements/` is not edited; this file wins.

## Rules
| Who | Reads |
|---|---|
| Admin, under `/admin` | Everything as before: batch, uploader, upload time, raw file columns, evidence, integrity pages. |
| Manager, Advisor, Telecaller, Accounts | The lead's stage, decision, activation, remarks, KYC information, application number, dates, what changed and when, payouts. Nothing about a file, a batch, matching, who uploaded or when a bank was last uploaded. |
| Admin on a `/manager` page | What the Manager reads. |

- The cut is in the API, so the data is not sent, not only hidden. One switch: `seesMisSource(actor)` in `apps/api/src/common/mis-source.ts`. Use it for any new response that carries a batch or a file column.
- Status words are the same for every role: "Awaiting bank update" (was "Awaiting MIS Update"), "Bank" as the source label, "Bank status updated for KBS-L-…" in notifications. They live in `@kbs/shared`; the web-only layer `lib/bank-text.ts` (F-816) is gone.
- Fields keep their names and come back `null` or empty (`batchRef`, `publicRef`, `uploaderRole`, `raw`), because installed apps read them. Enum keys such as `BANK_MIS` stay: no screen shows them.
- `GET /mis/freshness` is Admin only. The Manager home no longer shows upload ages.
- Migration `20261219120000_plain_bank_status_text` rewords notifications and payout review reasons stored earlier. Bank values inside them are kept.

## Not changed
- The privacy notice says "bank report (MIS) rows". It is a legal disclosure in draft; changing it needs a new version and a new acceptance by every Advisor (F-908).
- Audit log and config descriptions: Admin only.

## Checks
API e2e `mis-admin-only` reads the screens' endpoints as each role and fails on the word MIS, a `KBS-M-` reference or a batch id;
checks that the status itself still arrives; that the Admin keeps everything; and that the migration rewords old messages.
