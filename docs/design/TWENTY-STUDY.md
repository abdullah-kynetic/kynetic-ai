# Twenty CRM design study

Dated 2026-12-24. Reference only. We copy the look, never the code: Twenty's app source is AGPL-3.0, so no code from it is copied or translated line by line. Many color and shadow values come from the MIT-licensed twenty-ui theme; the MIT notice is in `THIRD-PARTY-NOTICES.md` at the repo root. No Twenty image is stored here. Every value below is a fact about a visual design, rebuilt in our own tokens in `DESIGN-SYSTEM.md`.

## How this was studied, and what could not be

| Source | What it gave | Limit |
|---|---|---|
| Twenty's open-source theme (`packages/twenty-ui/src/theme`, `components`, commit `2e68c63`, read from a sparse local clone) | Exact color, type, spacing, radius, shadow, animation and component values | twenty-ui is MIT licensed. Color, tag and shadow values are reused in `ds-look.css` with the MIT notice kept. Sizes read from `twenty-front` (AGPL) are plain numbers only; no code copied. |
| Twenty's public docs (docs.twenty.com) | Product screenshots, viewed online. **None is stored in this repo** (see section 10). | Docs show a subset of screens. |
| Twenty's marketing site and demo | Context only | The live app (`app.twenty.com`) and the demo need a Google, Microsoft or email sign-in. I did not create an account, so **I could not click through the live app**. Kanban, filter, dropdown and command-menu looks come from the source and the docs images, not from a live session. |
| Public Figma | Not found | None used. |

Items marked **(source)** come from Twenty's theme files. Items marked **(docs image)** were read off a screenshot on docs.twenty.com and are approximate. The numbers after "docs image" are the numbers in the section 10 list. Anything marked **(not verified)** is a gap to check when we have live access.

## 1. Page frame

- Page background is `gray3` (display-p3 0.976, about #F9F9F9), the viewport color in `DefaultLayout`. The navigation drawer has no background of its own, so it sits on that gray. **(source)**
- The main area is a white card with a 1px border and an 8px radius, inset from the gray page. This framing is the single most recognizable part of the look **(docs image 00, 03, 16)**.
- Root font size is **13px**, Inter, antialiased **(source)**. All rem values below are against 13px.
- Top bar height **48px** **(source)**. Left side holds a breadcrumb or page title with an icon. Right side holds the actions, with one solid blue "Create" button **(docs image 16)**.
- Right side panel width **500px** **(source)**.
- Below 768px the layout collapses to a single column with a bottom nav bar, and the root zoom goes to 14/13 **(source)**.

## 2. Color

All values are display-p3 in Twenty. Hex equivalents are close sRGB matches for our use.

### Light

| Role | Value |
|---|---|
| Background primary | white (gray1, 1.0) |
| Background secondary | gray2, 0.988 (about #FCFCFC) |
| Page and drawer background | gray3, 0.976 (about #F9F9F9) |
| Background tertiary (hover fill on controls) | 0.945 (about #F1F1F1) |
| Background quaternary (pressed) | 0.922 (about #EBEBEB) |
| Hover wash | black at 3.9% / 7.8% / 16.1% (light / medium / strong) |
| Border light / medium / strong | 0.945 / 0.922 / 0.839 gray |
| Font primary | 0.2 gray (about #333) |
| Font secondary | 0.4 (about #666) |
| Font tertiary | 0.6 (about #999) |
| Font light / extra light | 0.702 / 0.8 |
| Inverted background (solid button) | 0.2 gray |
| Overlay | black at 72% |

### Dark

| Role | Value |
|---|---|
| Background primary | 0.09 (about #171717) |
| Background secondary | 0.106 |
| Background tertiary | 0.114 |
| Background quaternary | 0.133 |
| Hover wash | white at 5.9% / 10.2% / 14.1% |
| Border light / medium / strong | 0.114 / 0.133 / 0.282 |
| Font primary | 0.922 |
| Font secondary | 0.702 |
| Font tertiary | 0.506 |
| Font light / extra light | 0.4 / 0.298 |
| Inverted background | 0.922 |

### Accent and status

- Accent is a single blue. Primary action blue (accent9) about **#4562D6** (p3 0.276 0.384 0.837), hover (accent10) slightly darker. Blue text on light is accent11, and on dark it lightens to about #A1B0FF.
- Blue tint for a selected row or tag background (blue3): 0.933 0.948 0.992 light, 0.105 0.141 0.275 dark.
- Danger text about #D4504B on light. Danger solid background about #BF3B38. Danger border uses the same hue at low contrast.
- Tags use paired tints (background + text) from a ten-color set: green, turquoise, sky, blue, purple, pink, red, orange, yellow, gray. Each has a pale background and a darker text in light mode, and a deep background with a light text in dark mode.

## 3. Type

- Family: **Inter**. Code: DM Mono.
- Sizes at 13px root **(source)**:

| Token | rem | px |
|---|---|---|
| xxs | 0.625 | 8 |
| xs | 0.85 | 11 |
| sm | 0.92 | 12 |
| md | 1.0 | 13 |
| lg | 1.23 | 16 |
| xl | 1.54 | 20 |
| xxl | 1.85 | 24 |

- Weights: regular 400, medium 500, semi-bold 600. There is no bold 700 in the UI.
- Body and table text is **13px regular**. Labels and buttons are 13px medium. Section labels in the sidebar are 12px medium in tertiary gray. Page and record titles are 16px medium.
- Line height 1.5 for paragraphs, 1.1 for compact controls.

## 4. Spacing, radius, borders, shadows

- Spacing is a **4px scale**: 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48 **(source)**. Gap between sibling items is usually 2px (lists) or 4px (inline groups).
- Radius: **xs 2, sm 4, md 8, lg 16, xl 20**, pill 999. Inputs, buttons, cards and popovers use **8**. Chips, tags, checkboxes and menu rows use **4**. Avatars for people are round, for companies and apps are 4 **(source)**.
- Borders are always **1px**, and almost always the light or medium gray. Strong borders are rare. A focused field changes its border to the accent blue.
- Shadows are soft and rare **(source)**:
  - light: `0 2px 4px rgb(0 0 0 / 3.9%), 0 0 4px rgb(0 0 0 / 7.8%)` for small popovers
  - strong: `2px 4px 16px rgb(0 0 0 / 16%), 0 2px 4px rgb(0 0 0 / 7.8%)` for dropdowns, menus, toasts
  - super heavy: `0 0 8px 0 / 16%, 0 8px 64px -16px / 48%, 0 24px 56px -16px / 8%` for modals
  - Cards and tables use **no shadow**, only a border.
- Backdrop blur is used behind overlays: 6px, 12px or 20px.

## 5. Icons

- Line icons, one consistent stroke, not filled. Sizes 14, 16, 20, 24. Stroke 1.6 for small, 2 for default, 2.5 for emphasis **(source)**.
- Default icon color is secondary or tertiary gray. Icons only take color for status and for the active nav row.
- Every sidebar item, field label and column header carries an icon to the left. That icon-plus-label pair is a defining pattern.

## 6. Components

### Sidebar
- On the tertiary gray page background. Workspace switcher with a small logo tile at the top, then a search field, then groups with 12px medium gray labels ("Favorites", "Workspace").
- Drawer width 220px by default (min 180, max 350). Sections are 12px apart. **(source `NavigationDrawer` constants)**
- Rows are **28px tall** (`spacing[7]`), padding 4px, **radius 8**, 16px icon, 13px regular text. Inactive text is secondary gray, active is primary. Hover and active both use the light wash (black at 3.9%, white at 5.9% in dark). **(source `NavigationDrawerItem`)** An earlier draft of this study said 32px and radius 4; that was wrong.
- Section titles are 28px tall, 11px semi-bold, tertiary gray. **(source `NavigationDrawerSectionTitle`)**
- A user or settings row is pinned to the bottom.

### Top bar
- 48px high, **secondary background (0.988)**, 1px medium bottom border, 12px side padding, 8px gap between items **(source `StyledPageHeader`, `APP_HEADER_HEIGHT`)**. Title 13px medium, icons 16px. Breadcrumb or icon plus title left, actions right, icon buttons 24px.

### View bar (above tables and boards)
- A row of tabs naming saved views with an icon each, then Filter, Sort, Group, Options as small ghost buttons, then a right-aligned search icon. Height 40px. The active view has a 1px bottom underline in the inverted color **(source `TabButton`)**.

### Record table
- Row height **32px**, header cell height 32px with 8px side padding and medium-weight text. Checkbox column 28px, drag column 12px, add-column button 32px. Minimum column width 104px. Display cells have 8px left padding **(source `RecordTable*` constants)**.
- Header row: 13px medium tertiary gray text with an icon, 1px light bottom border, no filled background.
- Body rows: 1px light bottom border and right border between cells (a light grid), primary text, links and relations shown as chips.
- Hover row gets the light wash. Selected row gets a blue tint. The focused cell has a 1px accent outline **(source, docs image 06, 07)**.
- A "+ Add" column and an "+ Add New" row sit at the ends, in ghost style.
- Group rows ("Standard", "Custom") are a plain label row with a count, not a card.

### Kanban board
- Columns are **200px** wide by default (min 150, max 400). A left 1px light border separates columns after the first. Column padding 8px **(source)**.
- Column header: a status tag (colored dot or pill) plus a count in tertiary gray, and a "+" ghost button.
- Card: primary background, 1px medium border, radius **8**, padding 4 around a body with 8px inner padding, 4px gap between fields. Fields inside a card are shown as icon + value rows in 13px. No shadow at rest, light shadow while dragging **(source)**.
- Hover reveals a checkbox at the card's top left. Selected card has a blue border.

### Record detail page
- Two columns. The left holds a record header (avatar tile, title in 16px medium, subtitle), then tabs (Home, Timeline, Tasks, Notes, Files, Emails, Calendar) with icons. The right holds a Fields card list.
- Field rows: icon + label in tertiary gray at about 100px width, then the editable value. Click turns the value into an input in place. Rows are 32px tall, radius 4, with a hover wash.
- Relations and tags in a field show as chips.
- A **500px side panel** opens from the right over the table for a quick view, with a top bar of icon buttons (close, open full page, more) **(docs image 16)**.

### Buttons
- Height **32px** (small 24). Radius 8. Padding 0 8px. 13px medium text. 1px border.
- Default: transparent-lighter background, transparent-light border, secondary text. Hover tertiary background. Pressed quaternary. Disabled opacity 0.5 **(source)**.
- Solid (primary): inverted background (near black in light, near white in dark) with inverted text.
- Accent solid: blue9 background with white text, blue10 on hover. Used for the one primary page action.
- Ghost: no border, no fill until hover. Used for toolbars and in-table actions.
- Danger: red tint, red text.
- Icon-only buttons are 32 or 24px squares with the same radius.

### Inputs and selects
- Height 32 (small 24), radius 8, 1px medium border, transparent-lighter fill, 8px horizontal padding, 13px text, placeholder in tertiary gray.
- Focus: border turns accent blue, no extra ring on inputs. Keyboard focus on buttons and rows uses `outline: 2px solid accent9; outline-offset: 1px` **(source)**.
- Danger: border turns red.

### Dropdowns and menus
- Popover surface: primary-ish background with 1px medium border, radius 8, strong shadow, padding 8, 4px gap. Max height about 176px for a scrolling list **(source)**.
- Menu rows: min height 32, radius 4, padding 0 4px (icon inside 8px gap), 13px text. Hover light wash. A section label (12px, tertiary) separates groups, and a 1px divider is used sparingly.
- Selected option shows a check at the right.

### Chips, tags, avatars
- **Chip** (a relation or a person): height 20, radius 4, padding 4, with a leading avatar (12 to 16px) or icon, 13px text, light hover wash.
- **Tag** (a status or select value): height 20, radius 4, padding 0 8, tinted background with matching darker text. Some tags carry a leading 6px dot.
- **Avatar** sizes 12, 14, 16, 24, 32, 40. People are circles with initials on a tinted fill. Companies and workspaces are 4px-radius tiles.

### Cards and sections
- Card: 1px medium border, radius 8. Header 8px by 16px with 12px medium text and a bottom border. Body 16px padding on secondary background. Footer 8px by 16px.
- Settings pages use stacked sections with a 16px medium title, a 13px secondary description, and the control below.

### Tooltip, toast, modal
- Tooltip: black at 72%, white text, 12px, radius 8, padding 4 by 6, max width 300.
- Toast: 296px wide, primary background, radius 8, strong shadow, padding 8, bottom right.
- Modal: radius 8, super-heavy shadow, over a dimmed and blurred overlay. Widths 300, 360, 400, or 53% of the viewport for large ones, and 1200 by 800 for the largest.

### Command menu and search
- A centered modal-like popover with a search field at the top (32px) and a grouped result list under it, 32px rows, keyboard hints on the right in small gray key caps. **(source and docs; not verified live.)**

### Filters and sorts
- Filter and sort apply as removable **chips above the table**: a rounded pill with field icon, operator and value segments separated by thin dividers, and an "x". "Add filter" opens a menu of fields, then an operator menu, then a value editor **(source `FilterChip`)**.
- Active sort or filter shows a count or a highlighted ghost button.

### Segmented control
- Container with 1px medium border, secondary background, radius 8 (or pill), 2px gap and small padding. The selected segment lifts to the primary background **(source)**.

## 7. States

| State | Treatment |
|---|---|
| Hover | Background steps to the light wash in 0.1s ease. Text and borders unchanged. |
| Active/pressed | Quaternary background. |
| Focus (keyboard) | 2px accent outline, 1px offset. Inputs change border to accent instead. |
| Selected | Blue tint background (rows, cards), or inverted underline (tabs). |
| Disabled | Opacity 0.5, default cursor, no hover. |
| Empty | Centered icon tile, a short title, one secondary sentence and one primary button. No illustration art. |
| Loading | Skeleton lines in a tertiary-to-quaternary shimmer at the real row height. No full-page spinner. |
| Error | Small red tinted inline banner or red input border with a one-line message. Toasts for action failures. |

## 8. Motion

- Durations: instant 75ms, fast 150ms, normal 300ms, slow 1.5s **(source)**.
- Hover and press changes: `background 0.1s ease`. Menus and side panels slide or fade at 150 to 300ms. Nothing bounces.
- `prefers-reduced-motion` turns transitions off.

## 9. Responsive

- Breakpoint is 768px. Under it the sidebar becomes a bottom navigation bar, the side panel becomes full screen, tables scroll horizontally with a pinned first column, and the page zooms slightly (14/13).

## 10. Screenshot index

### Twenty (docs images, viewed online only)

No Twenty screenshot is stored in this repo. An audit on 2026-12-25 found that the 18 images first added here were copies of files in Twenty's docs folder, which is AGPL-3.0 licensed (audit: kynetic-brain PR 15, `Research/twenty-agpl-audit-pr453.md`). They were removed. Open the page on docs.twenty.com to see each one. The page paths below come from the docs source file names and were not each opened; if a link does not load, search the page title on docs.twenty.com.

| No. | Shows | Page |
|---|---|---|
| 00 | Record detail with sidebar, white content card, field list and an inbox table | https://docs.twenty.com/user-guide/calendar-emails/capabilities/mailbox |
| 03 | Home with widgets, Favorites and Workspace groups in the sidebar | https://docs.twenty.com/user-guide/dashboards/overview |
| 06 | Table with chips and status tags | https://docs.twenty.com/user-guide/data-model/capabilities/fields |
| 07 | Table header, standard tag, group row | https://docs.twenty.com/user-guide/data-model/capabilities/objects |
| 11 | Menu with icon tiles | https://docs.twenty.com/user-guide/workflows/capabilities/workflow-triggers |
| 16 | Table plus 500px side panel, blue "Create" button | https://docs.twenty.com/user-guide/email-campaigns/how-tos/send-your-first-campaign |
| 01, 02, 04, 05, 08, 09, 10, 12 to 15, 17 | Dashboards, widgets, relations, calendar, workflow, charts and settings, for reference | Browse the same docs site |

### Ours before and after (`assets/before/`, `assets/after/`, stub data, admin user, 1440 by 900)

`before-clients-board-{light,dark}.png`, `before-clients-live-{light,dark}.png`, `before-client-detail-{light,dark}.png`, and the matching `after4-*` files. `assets/side-by-side/` puts our before and our now next to each other. Our own screens only.

## 11. What we observed in our own portal today (for the gap)

- Warm off-white and espresso brand palette, a light cream sidebar with a heavy near-black active pill and tabs, 44px controls, orange accent text for links.
- Large page titles (about 24px) in Inter with a subtitle, many boxed card sections, and uppercase-free small labels.
- Cards use a border with a very soft fill, and tabs use a heavy filled pill for the active item.
- Tables are light: a border box, small header text, and big buttons in rows (for example a 40px "View as client").

## 12. Gaps to check when we get live access

- Exact kanban column header and card hover states, filter chip layout, command menu layout and empty-state wording in the live app **(not verified)**.
- Squircle corners: Twenty uses `corner-shape` on Chromium 139+ with larger radii. We use plain rounded corners with the radii above.

## 13. Deliberate differences from Twenty (2026-12-24, second pass)

Every color in `ds-look.css` is Twenty's own display-p3 value. These are the only changes, each one forced by WCAG 2.2 AA text contrast, checked by test `DS-LOOK-A1..A3` against the shipped CSS:

| Token | Twenty | Ours | Why |
|---|---|---|---|
| Text tertiary, light | gray 0.6 | gray 0.44 | 0.6 is 2.8:1 on white. 0.44 is 4.5:1 or better on the card, header and page. |
| Text tertiary, dark | gray 0.506 | gray 0.53 | 0.506 is 4.4:1 on the header. |
| Tag text, orange, light | 0.76 0.34 0 | 0.6 0.26 0 | 3.9:1 on its tint. |
| Tag text, green, light | 0.19 0.5 0.32 | 0.17 0.46 0.29 | 4.4:1 on its tint. |

Not changed, but worth a decision: Twenty draws input borders in its medium border color, which is about 1.2:1 against white. WCAG 1.4.11 asks 3:1 for form-control borders. The first pass used a darker border; this pass follows Twenty exactly, per Abdullah's request, so inputs are fainter than the older portal. Muted and disabled text (gray light, extra light) is used only for placeholders and disabled states.

Other differences, structural: the logo wordmark stays above the workspace row; our page title and description sit above the area tabs; our client page keeps its existing sections, split into a left summary column (Profile, Systems, Pipeline) and a right column (A2P, Booking guarantee, Spend cap, Recent activity); Twenty's record page has tabs on the right instead of a tab row across the top.
