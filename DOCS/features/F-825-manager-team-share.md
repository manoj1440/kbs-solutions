# F-825 A Manager's share when their Advisor's card is activated, paid through KBS

Status: IN_PROGRESS (2026-12-19, session 32). Owner request: "are we also having the share that is earned when his/her
advisor earns money? … even an advisor can share his code and a manager also shares his/her code, so think in that way".
Replaces the F-822 decision of 2026-11-15 ("the Manager's share is settled outside KBS"). Not in the PRD (REQ-02 §2.2
lists upline commissions as out of scope): an owner extension, like F-823 and F-824. Reverse any rule below by saying so.

## What was already there
- Advisor → Advisor: done (F-824). One level, a payable item of its own, requested, approved, priced and paid like a card.
- Manager → Advisor: nothing. `EligibilityService.ensureReferral` skipped every lead whose Advisor reported to a Manager.
- A Manager already has a code (issued by the Admin), bank-details onboarding, a ledger and payout requests (F-823).

## Rules
| Topic | Rule |
|---|---|
| Who earns | The person the lead's Advisor reported to **when the lead was created**, when that person is an Advisor (F-824) or a **Manager** (new). The Admin gets none. Telecallers do not create leads or payouts (INV-05). |
| Levels | One level only, unchanged. Manager → Arjun → Bina: on Bina's card the share is Arjun's, not the Manager's. On Arjun's card it is the Manager's. Never more than one share per card. |
| Amount | No rate or percentage exists. The Admin sets the amount when approving the request, as for every payout. |
| Approval | A Manager's request has no Manager step (F-823): the Admin alone approves, then Accounts pays. |
| Bank details | A Manager cannot request a payout before their own identity and bank details are approved, or Accounts would have nobody to pay. The share waits; it is not lost. |
| Reversals, moves, double runs | As F-824: follows the bank with the card's own payout; fixed at lead creation; one per card. |
| Who sees it | The Manager and the Admin (Accounts once approved). The Advisor never sees the Manager's share. |
| Start date | Only leads created on or after the setting `payouts.managerShareFrom` (default 2026-12-19, India time) give a Manager a share. Earlier ones were settled outside KBS under F-822, so creating a share for them could pay twice. The Admin can change the date in Settings; a far-off date switches the share off. Advisor shares (F-824) have no start date, as before. |

## Where
- **API.** `EligibilityService.ensureReferral` + `managerShareApplies`; `PayoutRequestsService.create` (`GATE_ONBOARDING_INCOMPLETE` for a Manager without approved bank details); `LeadsService` detail shows a Manager only their own and their team's payable items; `PayoutDashboardService.advisorScope` and the per-person tables include the Manager's own items; `ConfigService.update` checks the date. No migration: a Manager's share is a `PayoutEntitlement` with `kind = REFERRAL`.
- **App.** Manager home: "My earnings" (paid, to claim, how many from the team), shown before bank details are given. Earnings: "Team shares" summary and wording for a Manager. Profile: "Share my code". A lead notice opens the lead.
- **Web.** My team shows the Manager's code; Team payouts has a "My earnings" view (requests are made in the app). Totals across people read "Eligible payouts" instead of "Eligible card events", because one activated card can now carry two payouts.

## Checks
API e2e `referral-share` (Manager share, bank-details block, approval and price, privacy, move to another Manager, start date) and
`multi-user-day` (two Managers claim 12 Advisors' shares from two tabs while approvals and payments race; totals match to the paisa).
