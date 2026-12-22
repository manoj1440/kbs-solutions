# F-829 Business overview redesign (Admin home)

- **Status:** IN REVIEW
- **Module:** Cross-cutting (web, `/admin`)
- **Depends on:** F-812, F-827, F-828

## Request

The owner asked for a better, business-focused Business overview, then shared a cleaner reference design. The first draft (dark hero, lead ribbon, extra cards) was dropped for this simpler page.

## Design plan

- **Colours:** existing tokens only. Canvas `#F4F2F0`, white cards, ink `#15110E`, orange `#F05A28`, teal `#0D9488` for paid money.
- **Type:** Manrope. Page title 24 px, payout 32 px, other figures 28 px, card titles 14 px, notes 12 px.
- **Principles:** every figure appears once; one message and one primary button; cards share one border, no shadow; no decoration.

```
Title and date                      Period | Choose dates
[ The one thing to do now                       Button ]
[ Payout earned ] [ Leads | Approved   ] [ Leads and   ]
[ paid / asked  ] [ Active | Connected ] [ approvals   ]
[ Waiting for   ] [ Calling performance] [ All time    ]
[ Recent leads                      Search | All leads ]
```

## Rules

- The message at the top shows the first that applies: payout requests to approve, advisors to approve, people not called yet. With nothing waiting it is not shown.
- The page opens on the last 30 days (it was Today, which is usually all zeros). Today, This week, Last 30 days, Last 90 days and Choose dates change it.
- For Today the chart shows the last 14 days and says so.
- Approved and activated are each a share of leads, never of each other: the bank reports them separately (INV-01..03).
- The payout parts always add up to the total. Money still in its holding period counts as "Not requested yet".
- Past 45 days the chart shows weeks. When the last week is cut short by today, the note says how many days it covers. Axis numbers are always round.
- The opened follow-ups list shows the 5 oldest and says so when there are more.
- A change against the previous period is shown only when that period had a figure.
- Cards by leads and the caller list are not repeated here; they stay on Bank / card mix and Caller performance.

## Files

- `apps/web/src/app/(admin)/admin/page.tsx`, `recent-leads-table.tsx`
- `apps/web/src/lib/admin-overview.ts` (default period)
- `apps/web/src/components/ui/charts.tsx` (`StackedBars`: thinner bars, short axis numbers)

No API change.

## Checks

- Web e2e 122 passed, 2 skipped; web unit tests, types and lint pass.
- Looked at with sparse, normal and very large figures, at 390, 768, 1024, 1280, 1440 and 1536 px, and in dark mode at 1280 px. No text runs outside its card.
- Busy data: a throwaway local database with 9,017 leads, 2,987 payouts, 25,015 calling records, 27,149 calls and 200 extra people. 84 figures over four periods equalled separate SQL counts, and the four queue counts matched. The page loaded in 0.5 to 0.8 seconds on a local machine.
