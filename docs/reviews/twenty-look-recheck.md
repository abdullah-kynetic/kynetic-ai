# Twenty-look recheck of PR #453

Date: 2026-12-29. Linear: KOS-13. Notes only. No portal code was changed and PR #453 was not touched.

- PR: #453 "Twenty look demo: clients board and client detail (do not merge)", draft, head `design/twenty-demo` at `fd84fde`, 56 files changed.
- Compared against: `origin/main` (`git diff origin/main...origin/design/twenty-demo`), root `DESIGN.md` (warm cream and orange contract), and the PR's own rules in `docs/design/DESIGN-SYSTEM.md` and `docs/design/TWENTY-STUDY.md`.
- How: read every changed UI file and the tokens. Looked at the two light-mode "after" screenshots stored in the PR. Did not run the app or the tests (see "Not verified").

## Recommendation for Abdullah

**Merge PR #453 as it stands? No (recommended).**

The look itself is a sound, consistent Twenty-style restyle of the clients area, and its contrast test is a real strength. But the PR is not ready to merge, for five reasons:

1. It is not look-only. It changes the default clients view, removes the stat tiles and the "Open client" link, renames the "Board" tab, and moves tabs into a "More" menu. This breaks the PR's own "look only" rule.
2. It conflicts with `DESIGN.md`, which stays the rule for the rest of the portal. The result is two design systems, and the sidebar and controls visibly change when you leave the clients area.
3. The branch history still contains the 18 Twenty doc images that the audit flagged. They were deleted only in the last commit.
4. `AGENTS.md` and `CLAUDE.md` are edited so every agent follows the Twenty look, before you have approved it.
5. The stored screenshots and the table row height do not match what the rules promise.

Suggested next step if you want to keep the look: a clean branch from `main` containing only the look, with the behavior changes split into a separate PR you can approve on its own (details under "Fixes before merge"). Starting that needs your yes.

## License note

The audit in kynetic-brain PR #15 (branch `audit/twenty-agpl-pr453`) was **not readable from this session** (no access to that repository), so its text is not confirmed here. What the PR branch itself says about it:

- `docs/design/TWENTY-STUDY.md` section 10 states that the audit on 2026-12-25 found 18 images in `docs/design/assets/twenty/` that were copies of files in Twenty's docs folder, which is AGPL-3.0 licensed. It cites `Research/twenty-agpl-audit-pr453.md`.
- Commit `fd84fde` deletes those 18 images, adds `THIRD-PARTY-NOTICES.md`, and states that color, shadow and tag values in `ds-look.css` come from the MIT-licensed `packages/twenty-ui` theme (Twenty commit `2e68c63`). The MIT notice is included. No AGPL Twenty source file is said to be copied.

My reading of the diff agrees with that: no Twenty component code appears in the changed files, and the remaining PNGs are screenshots of our own portal. Open points:

- **History:** `git log origin/main..origin/design/twenty-demo --diff-filter=D` shows the 18 images were added in `db4a432`-era commits and removed in `fd84fde`. They remain in the branch history. Our rules require merge commits (no squash), so merging this branch would carry them into `main`. The repo is public, and the branch is already pushed, so they are already reachable on GitHub. Whether that matters is a legal call, not confirmed here: ask counsel, or rebuild the branch without them.
- **MIT values:** the notice file is present. That covers the display-p3 values. It does not cover "layout rules copied from AGPL source", and the study says none were. Not independently verified against Twenty's source.
- **Claim to confirm against the brain audit:** that the 18 files are AGPL and nothing else in the tree is derived. Not confirmed.

## Changed UI files, and what each does

| File | Change |
|---|---|
| `crm/src/styles/themes/ds-look.css` (new, 402 lines) | All tokens and the scoped overrides, under `html[data-look='ds']` |
| `crm/src/styles/globals.css`, `theme.css` | Adds the `ds:` variant and imports the new theme file |
| `crm/src/components/layout/look-scope.tsx` (new) | Sets `data-look="ds"` on `<html>` when the clients area mounts |
| `crm/src/components/layout/area-layout.tsx` | Shared by every area. Adds `ds:` classes, a "More" tab menu, and a `detailPattern` that hides the area title and tabs on a record page |
| `crm/src/components/layout/page-header.tsx`, `stat-tiles.tsx` | `ds:` size variants only |
| `crm/src/components/ui/status-pill.tsx` | Adds `data-slot='status-pill'` only |
| `crm/src/config/area-nav.ts` | Renames "Board" to "All clients", adds `more` flag to six tabs |
| `crm/src/app/admin/clients/layout.tsx` | Mounts `LookScope`, passes `detailPattern` |
| `crm/src/app/admin/clients/page.tsx` | Table becomes the default view, board moves to `?view=board`, stat tiles removed |
| `crm/src/app/admin/clients/board.tsx` | Tag-style column headers, 200px columns, card click opens client, "Open client" link removed |
| `crm/src/app/admin/clients/client-list.tsx`, `clickable-row.tsx` (new) | Row click opens the client, optional hidden heading |
| `crm/src/app/admin/clients/[tenantId]/page.tsx` | Two-column record page, underline tabs, denser cards |
| `crm/src/app/admin/clients/[tenantId]/a2p-card.tsx`, `guarantee-form.tsx` | Padding and heading size only |

Everything else in the PR is tests (15 e2e specs, `server.ts`, one unit test), docs, `AGENTS.md`, `CLAUDE.md`, `THIRD-PARTY-NOTICES.md`, and screenshots.

## Findings per screen

### 1. Clients board (`?view=board`)

Matches the design rules:
- Columns 200px minimum with a 1px left divider, 8px padding, no column fill. Cards: 1px border, radius 8, 8px padding, no shadow at rest, `--ds-shadow-strong` while dragging. Stage name is a 20px tinted tag with a count. These all follow DESIGN-SYSTEM.md section 3.2.
- Drag still works, and a drag no longer triggers the card click (`justDragged` guard). Keyboard users keep a button with updated screen-reader text.

Does not match, or is a risk:
- **Status colors differ from `DESIGN.md` tokens.** Stage tags use Twenty's gray, blue, orange, green, red and purple pairs (`STAGE_TAG`). `DESIGN.md` allows only four meanings: alert `#C2255C`, gain `#1E7A46`, attention `#8A5A06`, neutral `#5C5650`, and says color is for meaning, never decoration. Blue (Building) and purple (Demo) have no meaning in `DESIGN.md`. Orange (Testing) overlaps "attention". Red (At risk) is Twenty's red, not the alert pink-red. The stage dot plus the word keeps it from being color-only, which is good.
- **Behavior changed:** the board is no longer the default view, the five stat tiles ("Clients in numbers") and the "N clients across the lifecycle" line are gone, and the "Open client" link is removed. The study says "look only", so these should be a separate, approved change.
- The stored `after4-clients-board-*` screenshots show the old board with stat tiles, "Open client" links and fixture names like "Tenant B", so they do **not** show `fd84fde`. They were not refreshed after the last two commits.
- Dev-tools badge visible in the screenshot corner. Retake without it.

Recommendation: keep the column and card styling. Map stage tags to the four `DESIGN.md` meanings, or get a written decision to extend them. Move the view and stat-tile changes into their own PR.

### 2. Clients table (default view, `client-list.tsx`)

Matches: row click opens the client, name stays a real link for keyboard users, heading kept for screen readers, view switch above the list.

Does not match:
- **Row height is not Twenty's 32px.** `table.tsx` is untouched: cells are `h-10` (40px), the header is `h-9` (36px), and the name link keeps `min-h-11` (44px). Rows therefore render at least 44px, not the 32px that DESIGN-SYSTEM.md section 3.1 requires. The `ds-look.css` 32px rule only targets `[data-slot='button']` and inputs.
- The "View as client" button stays a solid control in every row, which section 3.1 says to avoid ("never a 40px solid button inside a row"). It shrinks to 32px with a mouse only.
- No "Showing 1 of N" footer, and the health legend line below the table is unchanged. Minor.
- Status uses `StatusPill` for stage and health, restyled to 4px-radius tags. Health green, yellow and red still use the old tone mapping, so the same pill component now reads in two palettes depending on the page.

Recommendation: either make the rows 32px (shorter cells and a non-44px link under `@media (pointer: fine)`) or change the rule to say tables stay at 40px. Do one, then verify in a browser.

### 3. Client detail (`[tenantId]/page.tsx`)

Matches: underline tabs (no filled pills), a 340px left column with a 100px label column, sections as bordered 8px cards with 12px/500 headers and no shadow, and touch devices keep 44px targets (`pointer: coarse`). All existing sections, forms and actions are present in the diff, so the restyle looks content-preserving.

Does not match:
- The Spend cap and AI spend cap inputs and buttons still use `min-h-11` and `rounded-xl`, so they look like the old portal inside the new frame.
- The A2P card keeps its own inner layout (Brand and Campaign rows with selects) and was only given smaller padding and a smaller heading. It looks the least converted of the cards.
- The tab row has "Offboard" in `text-alert` on the right. Fine, but it is the only place the `DESIGN.md` alert color appears in a screen that is otherwise blue-accented.
- On a record page the area title and tabs are hidden by `detailPattern` (a regex on the URL). That is a navigation change, not just a look change, and it is brittle if the route shape changes.
- The two stored `after4-client-detail-*` screenshots are older than the last commits and still show "E2E Book Demo".

Recommendation: finish converting the cap forms and the A2P card, then retake screenshots from `fd84fde`.

### 4. Shell: sidebar, top bar, frame (`area-layout.tsx`, `look-scope.tsx`, `ds-look.css`)

Matches: 220px sidebar on a gray page, white content card with a 1px border and radius 8, 48px top bar, 28px nav rows, 24px header icon buttons. These follow section 2 of the PR's own rules.

Concerns:
- **Two systems side by side.** `LookScope` is mounted only in the clients layout. Moving from Clients to Today or Sales swaps the whole shell (220px gray and blue accent to 264px cream and orange focus ring). `DESIGN-SYSTEM.md` says this is intended during the demo, but it must not ship that way.
- **Possible flash of the old look.** `data-look` is set in a layout effect after hydration, so server-rendered HTML arrives without it. A hard load of a clients page may paint the old look first. Not confirmed, because the app was not run.
- `area-layout.tsx` is shared by all areas. The `ds:` classes are inert outside the look, and the "More" menu only activates when a tab has `more: true`, so other areas should be unaffected. This is by reading the diff, not by running their tests.
- 13px root size makes `text-xs` about 11px. That is small for counts and tag text. The AA test checks color only, not size.
- Contrast: the PR darkens tertiary text and two tag colors for AA, and says so (section 13). It also knowingly keeps input borders at about 1.2:1, which fails WCAG 1.4.11 (3:1), and placeholder and disabled text uses `--ds-text-light` (about 2.3:1 by my reading of the value; not measured). Decide before rollout.
- The accent is Twenty blue. `DESIGN.md` makes burnt orange the brand and the focus ring `#A8461A`. This is the biggest brand decision in the PR and is listed under "Open items" in the PR's own doc.

Recommendation: do not extend `LookScope` to other areas until the palette decision is made.

### 5. Design docs, `AGENTS.md`, `CLAUDE.md`

- `DESIGN-SYSTEM.md` and `TWENTY-STUDY.md` are thorough, and section 13 lists every deliberate difference. Good.
- `DESIGN-SYSTEM.md` says root `DESIGN.md` stays in force for unconverted pages, and `DESIGN.md` itself is untouched. So there are two normative documents with opposite rules (orange vs blue, 40px vs 32px, 20px vs 8px radius, full-round pills vs 4px tags, 264px vs 220px sidebar, 36px KPI vs 24px).
- `AGENTS.md` and `CLAUDE.md` each gain a line saying UI work must follow the Twenty look. That tells every agent to restyle toward a look you have not approved. Remove those two lines from this PR.

### 6. Tests and fixtures (15 e2e files, `server.ts`, `ds-look-contrast.test.ts`)

- The unit test `DS-LOOK-A1..A3` reads the shipped CSS and checks 4.5:1 for text and tag colors in light and dark. This is a good guard. It does not cover input borders, placeholders, or text size.
- `crm/tests/e2e/server.ts` is shared by all e2e specs. The PR renames seeded tenants (for example "Tenant C" to "Bayou Home Remodeling (demo)"), rewrites owner emails and inserts lifecycle rows, then edits 14 specs to match. That is demo polish in the shared fixture, not part of a look change, and it makes later merges and unrelated tests more fragile.
- New tests `CLIENTS-TABLE-A1` and `A2` lock in the changed default view and the removed "Open client" link, so the behavior change becomes the tested behavior.
- Five unrelated files under `docs/screenshots/batch-3/` were re-exported (binary churn).

## Fixes before merge

1. Create a clean branch from `main` with the look only (tokens, `LookScope`, restyled components). Leave out the 18 old images, the `AGENTS.md` and `CLAUDE.md` lines, and the `docs/screenshots/batch-3` changes.
2. Move the behavior changes into a separate PR: table as default, stat tiles removed, "Open client" removed, tab rename and "More" menu, hidden area header on record pages, fixture renames.
3. Decide the palette: Twenty blue and tags, or keep orange and the four `DESIGN.md` meanings. Then either update `DESIGN.md` or map the stage tags to it.
4. Make table rows 32px, or change the rule. Convert the spend-cap inputs and the A2P card.
5. Retake all before and after screenshots from the final commit, light and dark, at 1440 and 390 wide, without the dev badge.
6. Check for a flash of the old look on a hard load.
7. Decide on the 1.2:1 input border and the placeholder contrast.

## Not verified

- I did not run the app or the e2e and unit tests, so row heights, the flash of old look, dark mode, and the 390px layout are judged from the code and two stale screenshots, not from rendering.
- I did not read the brain PR #15 audit (no access). The license note relies on what the PR branch says about it.
- I did not check whether the 18 removed images are in fact AGPL. I report the audit's claim.
- I did not check any area outside `crm/src/app/admin/clients` for visual regressions from the shared layout change.
