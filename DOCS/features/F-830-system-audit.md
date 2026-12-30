# F-830 Whole-system audit before real customers

- **Status:** IN REVIEW
- **Module:** Cross-cutting (API, web, app, database, jobs, CI)
- **Depends on:** F-908

## Request

The owner asked on 2026-12-29 for one more audit of the complete system, so that production has no surprises. Load assumed: about 150 staff, 50,000 calling customers, 10,000 leads.

## Rules added

**Bank references and payouts**
- A reference typed after its bank sheet was applied is matched on the next apply of that bank, oldest report first. Saving a reference alone shows nothing, so nobody can test-guess bank numbers.
- A replaced reference the bank never confirmed is free for another lead. The audit log keeps `freedFromLeadId`.
- A confirmed reference cannot leave a lead that has a payout that is not void. One bank card is paid once.
- After payment, each new bank reversal raises "Correction after payment". A repeated one does not.
- Uploading the file of a part-applied FAILED batch again returns that batch.
- Excel date cells are read as Indian time; a date that does not exist is left empty.
- `mis.asyncRowThreshold` is 25 (was 2000): larger sheets run in the background, away from the proxy's time limit.

**Calling**
- A do-not-contact list is saved whole or fails. An outcome and its do-not-contact entry are saved together.
- Two customer lists confirmed at the same moment accept a shared customer once.
- Moving an Advisor whose own Advisors have leads needs the Admin.
- The app asks for a call's state every 5 seconds (was 2).

**Lost replies (web and app)**
- One idempotency key per unsaved content (`createKeyKeeper`), so pressing the button again after a lost reply does not repeat the call, lead, card, setting or payment.
- A failed sign-out says so and keeps the person signed in.
- Once the server has refused a web session, the open page does not ask for a new token again until the person comes back to the tab. Every refresh by an open workspace goes through `refreshOnce` in `client-api.ts`.
- A web page nobody is looking at does not poll or renew the session. It does both once when the person comes back.

**Server**
- Token rotation is one transaction. The 30-second rule of ADR-015 is unchanged.
- Scheduled jobs are registered at start and every 5 minutes, because the free Redis can lose them.
- Names and mobiles typed in a search are redacted in request logs.
- Telecaller and Advisor reports use one read per figure for the whole group, not several per person.
- Patched versions of body-parser, multer, zod and Next.

## Left open

- Exotel: state of a call Exotel does not know, matching by custom field, and stale calls. Needs real calls. The login Exotel refused (401) on 2026-12-19 went to `api.in.exotel.com`; the account is in Singapore, so `EXOTEL_HOST` on Render became `api.exotel.com` on 2026-12-30. The key and token are not proven until the first call. The owner still has to finish Exotel's business verification and clear the negative credits of the trial account.
- ~~No retry when a recording download fails; the provider's id is kept.~~ Done in F-832.
- ~~No screen to undo a wrongly matched reference once it has a payout.~~ Built in F-831 for payouts that are not paid yet.
- ~~A lifted do-not-contact entry leaves the customer hidden from the calling queue.~~ Done in F-832.
- ~~The Managers report still reads the figures of each Manager separately.~~ Done in F-832.
- ~~`JWT_REFRESH_SECRET` is required by the environment check but not used.~~ Done in F-832.
- A renewal whose reply is lost still ends the session when the old token returns after 30 seconds (ADR-015). It happened live on 2026-12-30 after a laptop slept: macOS wakes for about 5 seconds at a time, which fits a renewal cut off half way; the lost request itself was not captured. Hidden pages no longer renew, which should prevent most cases; this is tested with a simulated hidden page, not yet with a real closed lid. Accepting the old token for longer while its successor is unused would remove the rest, but a stolen token would then also work for longer: an owner decision.
- ~~The app download link in the settings expires on 2027-01-12 (build 0.3.0 (18)). It needs a new build or a permanent home before then.~~ Done in F-832.
- Owner decisions and providers: runbook 08 and `pnpm release:check`.

## Checks

- API e2e 254, web e2e 134 passed and 2 skipped; unit, database, type and lint checks pass.
- Live, 2026-12-29: a dummy 30-row bank sheet ran in the background in 5 seconds. One lead moved to "Card Delivered", 29 rows had no KBS lead, and the lead's two paid payouts stayed as they were.
- Two faults were found by that live check and fixed, each with a browser test that failed first: the upload page kept saying "Updating leads" after the job had finished, and a page left open after its session ended asked for a new token every minute (163 `auth.refresh.reuse` audit entries from 3 sessions).
- Live again, 2026-12-30, after the fix: a second 30-row sheet finished, the message went away by itself, and the page showed 1 lead unchanged and 29 rows with no KBS lead.
