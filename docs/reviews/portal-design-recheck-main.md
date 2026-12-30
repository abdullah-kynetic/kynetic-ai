# Portal design recheck on main

Date: 2026-12-30. Linear: KOS-218. Written review only. No application code was changed and nothing was merged or deployed.

- Reviewed: `origin/main` at `328852bb73a5cda234b4ac460122435a7b9501b4`.
- Compared against: root `DESIGN.md` (the normative contract on main).
- Follow-up to: KOS-13, `origin/t3/twenty-look-recheck:docs/reviews/twenty-look-recheck.md` (reviewed PR #453, the Twenty-look demo, against `DESIGN.md`).
- Method: read `DESIGN.md`, the token file, the shared UI components and the layouts and pages named below. I did not run the app, the tests or a browser (see "Not verified"). Every "matches" and "differs" line below is a reading of source, with the file cited.

## Summary

Main is mostly honest to `DESIGN.md` on **color meaning, status pills, type scale on page headers, focus ring, and the Today page**. It is **not** close on **sizes**: card and control corner radius, button and input height, card padding, KPI size and page background all differ from the numbers in `DESIGN.md`. Those differences are systemic (they come from the shared tokens and the shadcn components), so they show on every screen at once. The Clients board and table additionally use older, denser patterns than the contract describes.

Whether the contract or the code should move is a decision for Abdullah. Nothing here changes either.

## How the KOS-13 findings carry over

PR #453 is not merged, so main still has the pre-Twenty look. The KOS-13 findings about the PR itself do not apply to main. The findings that were about the contract versus the base portal do.

| KOS-13 finding | Still applies on main? |
|---|---|
| PR is not look-only (default view, stat tiles, "Open client", "Board" tab changed) | **Not applicable to main.** Main still has all of those: board default, stat tiles, "Open client" link, "Board" tab (`crm/src/app/admin/clients/page.tsx:32`, `board.tsx:70-75`, `area-nav.ts:25`). Those are what the PR would change. |
| Two design systems side by side if the look is scoped to Clients | **Not applicable to main** (no `LookScope` on main). It becomes true again only if #453 merges. |
| 18 AGPL doc images in branch history | **Not applicable to main.** Not in main's tree; unchanged by this review. Not re-checked against history. |
| `AGENTS.md`/`CLAUDE.md` edited to enforce Twenty look | **Not applicable to main** (not merged). |
| Stage colors on the board differ from the four `DESIGN.md` meanings | **No longer an issue on main.** Main's `StatusPill` uses only alert, attention, gain, neutral (`status-pill.tsx:6-17`) and `client-list.tsx` maps stages to those tones (`stageTone`). The Twenty-palette problem exists only in the PR. |
| Table rows are not 32px | **Reframed.** `DESIGN.md` never specifies a row height. Main's rows are 40px (`table.tsx:93`, `h-10`), plus a header at 36px (`table.tsx:80`). The 32px target came from the PR's own doc, not from `DESIGN.md`. |
| Record-page forms and A2P card still look old | **Applies, in a different sense.** On main the whole client page is the base look, so the comparison is to `DESIGN.md`, not to the PR (see Client detail below). |
| Input border 1.2:1 and placeholder contrast risk | **Does not apply to main.** Main sets `--input: #857d72` "3:1 against the surface" (`kynetic.css:28-29`), which is the same value as `border-strong` in `DESIGN.md`. This is a point in main's favor. |
| 13px root text makes `text-xs` about 11px | **Does not apply.** Main keeps 12px for captions and uses 14px body, matching `DESIGN.md` (`status-pill.tsx:24`, `stat-tiles.tsx:46`). |
| Stale screenshots, dev badge | **Not applicable** (this review has no screenshots). |
| Palette decision (blue vs orange) is open | **Applies as a standing open question only if #453 moves forward.** Main is orange-and-near-black, consistent with `DESIGN.md`. |

## Systemic differences from DESIGN.md (affect every screen)

| Item | `DESIGN.md` | Main | Evidence |
|---|---|---|---|
| Page background | `background #FAF8F5` warm off-white, cards white | `--background: #ffffff`, `--card: #ffffff`. Page and cards are the same white; cards separate by `ring-1 ring-foreground/10` | `kynetic.css:4,7`; `card.tsx` class string |
| Card corner radius | 20px (`xl`) | `rounded-xl` = `--radius` 0.375rem + 4px = **10px** | `kynetic.css:48,185`; `card.tsx` |
| Card padding | 24px | `--card-spacing` = 4 units = **16px** (12px for `size=sm`) | `card.tsx` |
| Button and input corner radius | 12px | `rounded-lg` = 6px (buttons), `rounded-md` = 4px (inputs) | `button.tsx:7`, `input.tsx:12`, `kynetic.css:182-185` |
| Button height | 40px | **44px** (`h-11`, `min-h-11` on sm and xs) | `button.tsx:23-31` |
| Input height | not stated (inherits 40px control) | 44px (`h-11`) | `input.tsx:12` |
| Secondary button | light warm gray fill, no outline | white fill with a 3:1 outline (`border-input bg-card`) | `button.tsx:13-14` |
| KPI number | 36px, tabular | `text-2xl/8` = **24px**, tabular | `stat-tiles.tsx:41` |
| Stat tile padding and radius | card rules (24px, 20px) | `p-3 sm:p-4` (12 to 16px), `--radius-card` 0.5rem (8px) | `stat-tiles.tsx:37`, `kynetic.css:73` |
| Sidebar width | 264px | 16rem = **256px** | `sidebar.tsx:26` |
| Page wrapper | single column to 1280px | `max-w-7xl` (1280px) | `page-container.tsx:62`. **Matches.** |
| Shadow | none or 0 1px 2px at 6% ink | tokens set to `none`, except `shadow-md`..`2xl` which are all `0 1px 2px` at **12%** | `kynetic.css:55-62`. Close; opacity is double the contract. |
| Label size | 13px | `text-sm` 14px and `text-[0.8rem]` (12.8px) on `sm` buttons | `button.tsx:25` |
| Font | Inter in the portal; serif only on marketing and sign-in | Inter body. One serif use inside the portal: `font-display` on a figure in the company detail page | `dashboard/companies/[id]/page.tsx:87`. **Differs.** |
| Mono "ticket-meta" for IDs, dates and counts | not in `DESIGN.md` | used on board cards and column counts | `globals.css` `@utility ticket-meta`, `board.tsx:63,98`. **Not covered by the contract.** |

What does match, with evidence:
- All color tokens (`primary`, `secondary`, `brand-text`, `alert`, `gain`, `attention`, `neutral`, soft fills, `focus-ring`) match hex for hex (`kynetic.css:11-30,64-71`). Dark tokens exist and match.
- Focus ring: 2px ring in `#a8461a` with 2px offset (`button.tsx:7`).
- `StatusPill`: soft fill, colored text, dot, fully round, 12px caption, `px-2.5 py-0.5` (`status-pill.tsx:22-30`). Matches the pill spec exactly.
- Page header: 24px headline, muted subtitle, actions on the right (`page-header.tsx:18-30`). Matches (22px on phones, an unstated but reasonable step).
- Motion: only `animate-pulse` skeletons, each with `motion-reduce:animate-none` (`page-container.tsx:10`, `dashboard/pipeline/loading.tsx:9`). Matches.
- No gradients found in `crm/src/app/admin`, `crm/src/app/dashboard` or `crm/src/components/layout` by text search.

## Screens

### 1. Clients board (`/admin/clients`)
Files: `crm/src/app/admin/clients/page.tsx`, `board.tsx`, `crm/src/components/layout/stat-tiles.tsx`.

- Row spacing, the `DESIGN.md` example check: **`DESIGN.md` gives no board or row spacing**, only the 4px scale and 24px card padding, so there is nothing exact to match. On main: cards are stacked at `space-y-2.5` (10px), columns are `w-64` (256px) with `p-2.5` (10px) and a 16px gap (`board.tsx:94,155`). 10px is not on the 4px scale (8 or 12). Recorded as a difference from the 4px base.
- Column fill: `bg-secondary/30` with `rounded-xl` (10px), not a hairline card. Differs from "cards separate by hairline".
- Stat tiles above the board: five tiles at 24px numbers, 12 to 16px padding (differs from 36px KPI, 24px padding). `DESIGN.md` says to show three to five numbers, so the count of five matches.
- Headline: page opens with "N clients across the lifecycle" in muted 15px, not a plain-English conclusion title. `DESIGN.md` wants a conclusion title ("Where the profit went"). Differs.
- Action: "Onboard a client" is the one primary button. Matches the one-primary rule (height 44px, not 40px).
- Card: mono meta line with dashed rule and a separate underlined "Open client" link (`board.tsx:63,70-75`). Not in `DESIGN.md`.
- Drag target ring uses `ring-primary` (near-black); fine.
- Empty state exists ("No clients yet", `page.tsx:34-42`) but is a one-off box, not the shared `EmptyState` used elsewhere (`dashboard/pipeline/page.tsx:2,45`). Error state exists for failed moves (`board.tsx:140-146`) and uses `destructive`, not the `alert` token; its red `#b3261e` differs from `alert #C2255C`. **Differs: two reds** (see Cross-cutting).
- Loading state: none for this route (no `loading.tsx` under `admin/` or `admin/clients/`). `DESIGN.md` requires all three states. Differs.

### 2. Client lists: Live, Demo, Churned, Archived, Operations (`client-list.tsx`)
- Rows 40px, header 36px (`table.tsx`). Status uses `StatusPill` with the four tones (`client-list.tsx` `stageTone`, health tone map). Matches the pill contract; words and dots back the color.
- Filter controls are raw `<select>` and `<button>` elements at 36px (`h-9`), `rounded-md`, with a solid near-black "Filter" button (`client-list.tsx` around the search form). They bypass `Button` (44px, 6px radius) and `Input`, so they match neither the contract nor the shared components. Differs.
- Section heading is a plain `h2 text-xl` (20px), not the 18px `title` or 24px headline in `DESIGN.md`. Differs by 2px from `title`.

### 3. Client detail (`/admin/clients/[tenantId]`)
- Not opened line by line in this review beyond the file list; it uses the same `Card`, `Button` and `Input`, so all systemic differences above apply (16px padding, 10px radius, 44px controls). Per-section detail is **not confirmed**.

### 4. Admin Today (`/admin`, `crm/src/app/admin/page.tsx`)
- Headline: a plain-English conclusion ("N things need you today", "Everything is on track today") at 28px phone and 40px desktop with tight tracking (`page.tsx:73-77`). **Matches the display style and the "conclusion as title" rule.** Best match in the portal.
- Subtitle muted 15px (`page.tsx:80`). Matches the `subtitle` token.
- KPI strip uses `TodayKpis` with tone and word pairs (alert, attention, gain) so color is never alone. Matches. KPI numeric size in `TodayKpis` was **not checked**; `StatTiles` used elsewhere is 24px.

### 5. Admin navigation and sidebar (`area-nav.ts`, `app-sidebar.tsx`, `ui/sidebar.tsx`)
- Admin areas on main: Today, Clients, Prospecting, Sales, Money, then more (`area-nav.ts`). `DESIGN.md` lists "Today, Prospecting, Sales, Clients, Money, Settings". **Order differs** (Clients is second on main, fourth in the contract). Whether Settings is in the primary list was not confirmed (list cut off in my read).
- Sidebar width 256px vs 264px contract. Light warm panel in light theme (`--sidebar #faf9f6`), which is close to the contract's `surface-sunken #F4F0EA` but not equal. Differs slightly.
- Workspace card, Cmd-K search, section labels and the user card: **not verified** in this review.

### 6. Client portal pages (`/dashboard/*`: leads, pipeline, calls, reviews, money, and others)
- Sampled `dashboard/leads/page.tsx` (uses `StatTiles`) and `dashboard/pipeline/page.tsx` (uses the shared `EmptyState`). Both use the shared components, so they inherit all systemic differences and nothing page-specific was found.
- `dashboard/loading.tsx` and the pipeline `loading.tsx` give loading states for those routes. The admin side has none (see Clients board).
- `dashboard/companies/[id]/page.tsx:87` uses the serif display face on a number inside the portal, against the typography rule.
- The other roughly 40 `/dashboard` pages were not opened one by one. **Not confirmed.**

### 7. Not reviewed
Money, Sales, Prospecting pages, Settings, public pages (`/book`, `/q`, `/i`, `/b`, `/u`), sign-in and sign-up, field app, `/dev/*`. Listed here so the gap is visible.

## Cross-cutting

- **Two reds.** `--destructive #b3261e` (buttons, error banners) and `--alert #C2255C` (pills, KPI deltas) both exist (`kynetic.css:19,64`). `DESIGN.md` says alert is the single alert accent. Error banners on the board use destructive.
- **Interactive size vs contract.** 44px controls are a deliberate accessibility choice (touch target) but conflict with the 40px written in `DESIGN.md`. The Twenty demo's 32px rows and the contract's 40px both disagree with main's 44px. This needs one written decision.
- **Tokens ahead of pages.** `kynetic.css:63` says the meaning tokens are "additive: nothing existing reads them until pages are restyled". `StatusPill` and Today read them; many older areas still use `destructive`, `success`, `warning`.

## Recommended changes (proposals only, not applied)

Each needs Abdullah's yes before anyone builds it. None were made in this branch.

1. **Decide which side moves: the contract or the code.** Radius (10px vs 20px), card padding (16 vs 24), button and input height (44 vs 40), KPI size (24 vs 36) and page background (white vs `#FAF8F5`) are all system-wide. Proposal: update `DESIGN.md` to the 44px touch size and the radii main actually ships, and bring only the page background and KPI size to the contract. One decision removes most of the list above.
2. **Proposal: merge the two reds.** Point error banners and destructive buttons at `alert`, or document `destructive` as the form-error color in `DESIGN.md`.
3. **Proposal: restyle the Clients board to the contract.** Conclusion headline instead of a count line, spacing on the 4px scale (8 or 12 instead of 10), hairline-bordered columns, and the shared `EmptyState`. Keep the stat tiles; add a `loading.tsx` for `/admin` and `/admin/clients`.
4. **Proposal: replace the raw filter controls in `client-list.tsx`** with `Input`, `Button` and a shared select, so they follow whichever size decision is made in (1).
5. **Proposal: fix the admin nav order and confirm Settings** against `DESIGN.md` (Today, Prospecting, Sales, Clients, Money, Settings), or update the contract to the current order.
6. **Proposal: remove or document the serif figure** in `dashboard/companies/[id]/page.tsx:87` and the `ticket-meta` mono style.
7. **Proposal: before any look change from PR #453 goes further,** answer the open KOS-13 questions first (palette, 32px rows, behavior changes in a separate PR). Main is a cleaner base for that than the PR branch.
8. **Proposal: a browser pass** (light and dark, 1440 and 390 wide, with screenshots) over the screens in "Not reviewed", so the next recheck can check rendered values, not source.

## Not verified

- No app run, no browser, no screenshots, no tests. Heights, spacing and radii are computed from class names and tokens (for example `h-11` = 44px, `--radius` 0.375rem), and could differ if a page overrides them with a more specific class.
- The 40 plus `/dashboard` pages, the Money, Sales, Prospecting and Settings screens, and sign-in were not read.
- Client detail was not read section by section.
- KOS-13 was read only through its committed review file. PR #453 was not re-opened, and the brain-repo license audit is still not accessible from here.
- The sidebar's workspace card, search, section labels and user card were not checked.
- Dark mode was not inspected beyond confirming its tokens exist.
