# F-828 Cleaner layouts, cards, tables and rows for every role

Status: IN REVIEW (2026-12-19, session 35; live on `e3d5160`). Owner request: "improve the UI, layouts, cards, tables and rows so it will look clean and
intuitive … first think how it can be improved across all roles and then implement it".

Every web page (1440 and 390 px) and every app screen was photographed for each role before and after. Colours, fonts, wording of bank values, routes, permissions and API calls did not change.

## What was wrong
| Problem | Where |
|---|---|
| Six to eight separate white boxes for the page's figures, each with a decorative dot; labels and numbers on different lines | all list pages, dashboards, app home screens |
| Grey header band, permanent vertical lines and sort arrows on every column | all tables |
| White panels stretched to the bottom of the screen under two rows | most list pages |
| Phone rows were one long column, or labels cut off | all tables on phones |
| Status pills wrapped to three lines, so rows had different heights | leads (web and app), bank uploads |
| Columns cut off or run together ("Eligible 2 (₹2,500.50) · approved unpaid 0 · …") | entitlement ledger, Advisors in the app |
| Requirement numbers such as "(REQ-09 §9.1)" in text staff read | nine pages and Configuration |
| "Team activity" squeezed to a thin line on desktop | Manager, Team calling |

## Rules
**Figures.** Related figures share one card divided by hairlines: `StatStrip` and `TileGroup` on web, `FigureGrid` in the app. Label, number and note line up across the card. A dot appears only for good, attention or problem. On the operations dashboard the source and date basis are said once per group when all its figures share them, otherwise under each figure; they are never dropped.

**Large numbers.** Web: `Figure` shrinks a long amount to its box. App: `numberOfLines={1}` with `adjustsFontSizeToFit`. An amount is never cut.

**Tables.** White header, one line under it. A pinned column shows an edge only while there is something to scroll to (browsers without scroll-state queries show none). Sort arrows appear on hover, on keyboard focus and on the sorted column; touch screens always show them. Panels are as tall as their rows and scroll inside when the list is long.

**Phone rows.** The first cell is the heading, the details follow two per line, actions come last. A column with a long value sets `meta: { wide: true }`.

**Status.** The bank's own words are a coloured dot and dark text. "Awaiting bank update" and "Not reported" are not bank values, so they are grey and have no dot. KBS's own workflow states stay pills. Stage, Decision and Activation are always three separate labelled values (INV-01 to INV-03).

**App screens.** The bar of a detail screen names the kind of page ("Lead", "Advisor"); the card under it names the person.

**Text.** No requirement numbers on screen. The configuration catalogue keeps them in code for developers; the page removes them.

## Checks
- Web: 52 pages photographed at two widths with no sideways overflow; dark mode looked at on six pages. Measured text contrast passes AA on eight pages in light and dark, and the figure cards have no empty cells on 23 pages at seven widths from 700 to 1536 px.
- `apps/web/test/status-components.test.tsx` covers the quiet state; `filter-skeletons` (F-827) passes on the new layout.
- The app has no automated screen test; its screens were compared by photo, built for the browser.
- `card-modal` (web e2e) checks that the Edit card dialog is centred, labels line up with their fields, and fields in one row start at the same height.
- `figures-fit` (web e2e) checks that amounts up to crores stay on one line inside a narrow card.
