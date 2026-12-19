# F-827 Skeletons while filtered results load

Status: IN REVIEW (2026-12-19, session 34; live on `79c9650`). Owner request: "when applying filters everywhere on any role in app or web I
want skeleton loading so someone knows data is coming".

## Rules
- Choosing a filter, search, tab, period or page shows placeholders at once, until the results for that choice arrive. Old rows are never shown under a new filter.
- The filter controls stay on screen, so the choice can be seen and changed.
- Pulling to refresh, or choosing the same filter again, keeps the rows: they are already the right ones.
- Lists that filter data already loaded (for example My stats in the app) change immediately and need no placeholder.
- If loading fails, the app shows the error with "Retry" instead of placeholders that never end.

## Web: one place for every page
Next.js shows `loading.tsx` for a new page, not for a new query on the same page. `useResultsLoading` (`apps/web/src/lib/results-loading.ts`) sits in `WorkspaceShell`, so it covers every Admin, Manager and Accounts page: it notices a same-page link or `next/form` filter and sets `data-results="loading"` on `<main>` until the address changes, which Next.js does when the new content is ready.

`globals.css` then draws the placeholders over the existing layout, so nothing jumps:
- table cells, `MiniStat`, `StatCard`, `EmptyState` and pagination: automatic;
- anything else that shows results: add `data-skeleton="text"` (a figure or line) or `data-skeleton="block"` (a chart or list).

Screen readers get `aria-busy` and "Loading results…". Reduced motion stops the pulse. After 90 seconds (longer than the API needs to wake up) without an answer the last results come back.

## App: the four lists that filter on the server
My leads, Cards, the calling queue and Payout approvals remember which filter their rows belong to (`shown`) and show `SkeletonList` until it equals the chosen one. An answer to an earlier filter that arrives late is dropped; before, My leads and Cards could show it under the new filter.

## Checks
`apps/web/e2e/filter-skeletons.spec.ts` filters 22 pages at 1280 and 390 px with the answer held back: placeholders appear, no old figure can be read, they stay inside their tile, the page height stays the same, and they go when the results arrive. Figures that do not depend on the filter (Today, team size, all-time calling records) stay. The Accounts pages use the same components but are not in this test. `apps/web/test/results-loading.test.ts` covers which links count as a filter.
