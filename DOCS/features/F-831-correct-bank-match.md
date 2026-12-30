# F-831 Correct a wrong bank match

- **Status:** IN REVIEW
- **Module:** MIS, payouts (API, web `/admin/leads/[id]`)
- **Depends on:** F-407, F-504, F-505, F-602, F-830

## Request

Owner, 2026-12-30: build the screen to correct a wrong bank match. Before this, a lead with a payout kept a wrong match for good: the bank reference could not be moved (F-830).

## What the Admin does

On a lead whose reference the bank confirmed, **Correct match** opens a window that shows what will change. The Admin gives a reason and, if known, the KBS Lead ID of the right lead. If the lead carries more than one bank application, the Admin also chooses the wrong one.

## Rules

- **Admin only** (`MIS_RESOLVE`). The reason is required and audited as `lead.bankMatchCorrected`, with the removed references, status values, value changes, bank row ids and payouts. The raw bank row is not copied: it holds another customer's details and stays in the upload.
- **The wrong lead** loses the reference, the bank status and its history. Its unpaid payouts, team share included, become Void. Its own reference can then be added and earns a new payout.
- **Two applications on one lead:** two reference numbers belong together when a bank row holds both. Only the chosen application goes; the other is applied again, so its status and payout come back.
- **The right lead**, when given, gets the reference; its bank rows are applied again through the normal apply, oldest report first, and create its status and payout. It must be of the same bank and have no confirmed match or payout.
- **Without a right lead** the number is free. Its real lead can add it and gets the status with the next upload. The Advisor of the wrong lead cannot type it back.
- **Refused** when a payout is paid (REQ-18 §18.3: a card reference is never unlinked from its completed claim), when one is in an open payout request (cancel that request first), and while a bank sheet of that bank is being processed.
- **INV-01 holds:** the correction only clears. Every bank value is still written by the apply.
- **Messages** to the Advisor, their Manager and the share holder say the status belonged to another application. They name no other lead, reference, sheet or reason (F-826).

## Safe when things happen at once

- The correction and the apply lock in the same order: reference, status, payout. A row whose reference left the lead since it was matched is not applied to it.
- A payout is created only while the lead still has a bank status, checked under a lock.
- The audit entry is saved in the same transaction: it is the only copy of what was removed.
- If the bank rows cannot be applied after the correction, the correction stands, the Admin is told, and the next upload of that bank applies them.

## API

- `GET /leads/:id/bank-match-correction?toLead=` shows what would change, or why it is refused. Writes nothing.
- `POST /leads/:id/bank-match-correction` `{ reason, toLead?, reference? }`, with an idempotency key.

A cancelled payout is left out of the lead's own payouts (`GET /leads/:id`), and every total already counted Void apart.

No database migration: Void and Rejected already existed and were unused.

## Files

- `apps/api/src/modules/mis/mis-match-correction.service.ts`, `mis-pipeline.service.ts`, `mis-pipeline.controller.ts`
- `apps/api/src/modules/payouts/eligibility.service.ts` (`voidForWrongMatch`, `wrongMatchBlock`)
- `apps/web/src/components/correct-bank-match.tsx`, `lead-detail.tsx`

## Checks

- API e2e `bank-match-correction` (15 tests) and web e2e `correct-bank-match` (desktop and phone).
- Live, 2026-12-30: refused on a dummy lead whose payouts are paid. Full correction done on dummy leads: `KBS-L-154X8RP6` (wrong) lost the reference, bank status and both unpaid payouts; `KBS-L-G7WN5369` (right) got them. The Advisor's app shows the same.

## Left open (owner)

- A wrong match whose payout is **already paid** stays as it is. Money that went to the wrong person has to be settled outside KBS. Changing this needs an owner decision, because REQ-18 forbids it today.
