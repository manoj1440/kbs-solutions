# F-832 What the audit left open

- Group: Cross-cutting · Status: **IN REVIEW** · Depends on: F-830
- Owner request, 2026-12-30: fix the remaining items that need no owner decision.

## Rules

1. **Lifting do-not-contact** (F-306): a customer hidden by do-not-contact alone returns to the calling list. If the customer asked for it on a call, that answer had closed the record as declined, so it returns as a follow-up. Records that were declined, completed, excluded or restricted for their own reason stay hidden and show that reason again. The lift and the records are saved together.
2. **Recordings** (CALL-02): a recording whose download failed is fetched again every hour for 3 days after the call. Links the adapter refused are not tried. One download may take 30 seconds and one run about a minute, because the other background jobs wait for it.
3. **Managers report**: one read per figure for all teams together. Each row equals that Manager's own dashboard for the same filters.
4. **Session page**: while the server is starting, the page says so, waits up to 2.5 minutes and continues by itself. It asks `/health` first and sends one renewal only, because a renewal whose reply is lost ends the session later (ADR-015).
5. **Failure texts**: the calls overview gives Managers plain words; only the Admin sees the provider's own text.
6. **App download**: the APK is in the GitHub release `app-v0.3.0`: https://github.com/manoj1440/kbs-solutions/releases/download/app-v0.3.0/kbs-solutions-0.3.0.apk. It works while the repository is public.
7. `JWT_REFRESH_SECRET` is no longer read. The value on Render can stay; an older version of the code needs it.

## Left open

Owner decisions and outside work: the 30-second rule of ADR-015, a bank reversal after approval (warns Accounts only), "No answer" clearing a follow-up, correcting a match that is already paid (F-831), Exotel, and the providers in runbook 08.

## Checks

- Type and lint checks pass. API e2e 271 passed, web e2e 142 passed and 2 skipped.
- Live, 2026-12-30: on a made-up customer do-not-contact was added and lifted, and the customer is callable again. The live Managers report equals the Manager's own dashboard. The download link gives the 108 MB APK. The recording retry is proven by tests only: no real call has been made yet.
