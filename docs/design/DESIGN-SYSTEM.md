# Portal design system (Twenty look)

Status: proposed 2026-12-24, demo only. It applies to the two demo screens on branch `design/twenty-demo`. It becomes the rule for the whole portal only after Abdullah approves the demo. Source of every value: `TWENTY-STUDY.md`.

**What this covers:** the look only. Pages, routes, data, copy, permissions and features do not change. Tokens are our own, named `--ds-*`, and rebuilt in our own CSS. No Twenty source file or component is copied (Twenty is AGPL).

**Rule for all UI work:** use these tokens and patterns. If a page or component is not covered here, build it by the rules in sections 3 to 5 and add it to this doc in the same PR. The older `docs/DESIGN_SYSTEM.md` and `DESIGN.md` (warm cream and orange) stay in force for pages that have not been moved over yet.

## 1. Tokens

Tokens live in `crm/src/styles/themes/ds-look.css`, scoped to `[data-look='ds']`. Never write a raw hex, px size or shadow in a component when a token exists.

### Color (light / dark)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--ds-bg-primary` | #ffffff | #171717 | Cards, content area, table body |
| `--ds-bg-secondary` | #fcfcfc | #1b1b1b | Card bodies, input wells |
| `--ds-bg-tertiary` | #f1f1f1 | #1d1d1d | Page background, sidebar, hover on controls |
| `--ds-bg-quaternary` | #ebebeb | #222222 | Pressed |
| `--ds-wash-light` | rgb(0 0 0 / 4%) | rgb(255 255 255 / 6%) | Row and menu hover |
| `--ds-wash-medium` | rgb(0 0 0 / 8%) | rgb(255 255 255 / 10%) | Active nav row |
| `--ds-border-light` | #f1f1f1 | #1d1d1d | Row dividers |
| `--ds-border-medium` | #ebebeb | #222222 | Card, input, button borders |
| `--ds-border-strong` | #d6d6d6 | #484848 | Rare emphasis |
| `--ds-text-primary` | #333333 | #ebebeb | Body, titles |
| `--ds-text-secondary` | #666666 | #b3b3b3 | Labels, button text |
| `--ds-text-tertiary` | #6b6b6b | #8c8c8c | Placeholders, column headers, counts |
| `--ds-text-light` | #b3b3b3 | #666666 | Disabled |
| `--ds-inverted-bg` | #333333 | #ebebeb | Solid button |
| `--ds-inverted-text` | #ffffff | #171717 | Solid button label |
| `--ds-accent` | #4562d6 | #4562d6 | Primary action, focus, active tab |
| `--ds-accent-hover` | #3b57cc | #5871e0 | Accent hover |
| `--ds-accent-text` | #4150c0 | #a1b0ff | Links |
| `--ds-accent-tint` | #eef1fd | #1a2446 | Selected row, selected card |
| `--ds-danger` | #d4504b | #ff8a80 | Danger text |
| `--ds-danger-tint` | #fdecec | #3a1b1a | Danger fill |
| `--ds-success` | #1e7a46 | #6fbf8e | Success text |
| `--ds-warning` | #8a5a06 | #f2b552 | Warning text |
| `--ds-overlay` | rgb(0 0 0 / 72%) | rgb(0 0 0 / 72%) | Tooltip, scrim |

**Contrast rule.** Twenty's own gray text (#999 tertiary, #ebebeb input border) is too light for our WCAG 2.2 AA rule, so text tertiary is #6b6b6b (4.5:1 on both the white card and the gray page) and form-control borders are #8f8f8f (3:1). Test `DS-LOOK-A1..A3` enforces this from the shipped CSS.

Status tags use a tinted pair: `--ds-tag-{green,blue,orange,red,gray,purple}-bg` and `-text`. A tag is never a solid saturated block.

The one accent is blue. Brand orange from the older system is **not** used for chrome in this look. It may appear only in the logo and marketing assets.

### Type

- Family: Inter (already loaded). Mono: Geist Mono (already loaded), only for ids, code and numbers in code-like columns.
- Root size 13px on the app shell. Use `rem` against that, or the px values below.

| Token | px | Use |
|---|---|---|
| `--ds-text-xs` | 11 | Counts, key caps |
| `--ds-text-sm` | 12 | Section labels, tag text, helper text |
| `--ds-text-md` | 13 | Everything else |
| `--ds-text-lg` | 16 | Page and record titles |
| `--ds-text-xl` | 20 | Rare: empty-state title, big number |
| `--ds-text-xxl` | 24 | Rare: dashboard hero number |

Weights: 400 body, 500 labels, buttons and titles, 600 only for a number that must stand out. No 700. No uppercase labels. No serif in the app shell.

### Space, radius, border, shadow

- Space (4px scale): `--ds-space-0_5` 2, `-1` 4, `-1_5` 6, `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24, `-8` 32, `-10` 40, `-12` 48.
- Radius: `--ds-radius-xs` 2, `-sm` 4 (chips, tags, menu rows, checkboxes), `-md` 8 (buttons, inputs, cards, popovers), `-lg` 16 (large panels), `-pill` 999.
- Border: always 1px solid a border token.
- Shadow: `--ds-shadow-light` (small popovers), `--ds-shadow-strong` (menus, toasts, dragging cards), `--ds-shadow-modal`. Cards, tables and tabs have **no** shadow.
- Control height: `--ds-control-h` 32 with a fine pointer (mouse). Touch devices keep the 44px target from FE-0, so scope the 32px to `@media (pointer: fine)`. `--ds-control-h-sm` 24. Row height `--ds-row-h` 32. Top bar `--ds-topbar-h` 48. Side panel `--ds-panel-w` 500.
- Motion: `--ds-dur-instant` 75ms, `--ds-dur-fast` 150ms, `--ds-dur-normal` 300ms. Hover `background 100ms ease`. Honor `prefers-reduced-motion`.

## 2. Component rules

| Component | Rule |
|---|---|
| Page frame | Gray page (`bg-tertiary`). Sidebar on the gray. Content is a white card, 1px `border-medium`, radius 8, inset 8px from the viewport edge. |
| Sidebar | Rows 32px, radius 4, 16px icon, 8px gap, 13px/500. Hover `wash-light`, active `wash-medium` with primary text. Group labels 12px/500 tertiary. No heavy filled pill. |
| Top bar | 48px. Breadcrumb or icon and title on the left, actions on the right. One accent button at most. |
| Tabs | 40px high, 13px/500, secondary text. Active tab is primary text with a 1px inverted underline. No filled pill. |
| Button default | 32px, radius 8, 1px `border-medium`, transparent fill, secondary text, hover `bg-tertiary`, pressed `bg-quaternary`, disabled 50%. |
| Button primary | `inverted-bg` fill, `inverted-text`. For the page's main action in neutral screens. |
| Button accent | `accent` fill, white text. Only for the single "Create" or "Save" action of a page. Never two per view. |
| Button ghost | No border or fill until hover. Toolbars and in-table actions. |
| Button danger | `danger-tint` fill, `danger` text. |
| Input / select | 32px, radius 8, 1px `border-medium`, `bg-primary` fill, 8px side padding, placeholder tertiary. Focus: border `accent`. Error: border `danger`. |
| Checkbox | 16px, radius 4, 1px `border-strong`, accent fill when checked. |
| Chip | 20px high, radius 4, 4px padding, leading 12 to 16px avatar or icon, 13px text. For people and relations. |
| Tag | 20px high, radius 4, 0 8px padding, tinted pair, optional 6px leading dot. For status and select values. |
| Avatar | People round, companies and workspaces 4px radius. Sizes 16, 24, 32, 40. Initials on a tinted fill. |
| Card | 1px `border-medium`, radius 8, `bg-primary`. Header 8px 16px, 12px/500, bottom border `border-light`. Body 16px. No shadow. |
| Menu / popover | `bg-primary`, 1px `border-medium`, radius 8, `shadow-strong`, 8px padding, rows 32px radius 4, hover `wash-light`. |
| Tooltip | `overlay` fill, white 12px text, radius 8, 4px 6px padding. |
| Modal | `bg-primary`, radius 8, `shadow-modal`, dimmed and blurred scrim. Header 16px/500. |
| Toast | 296px, `bg-primary`, radius 8, `shadow-strong`, bottom right. |
| Table | See 3.1. |
| Kanban | See 3.2. |

## 3. Layout patterns

### 3.1 Table (list page)
- Sits in the content card with no extra card around it.
- Above it: a view bar (40px) with tabs, then a toolbar row with search, filter chips, sort, and the page action on the right.
- Header row 32px, 13px/500 `text-tertiary`, leading icon, bottom border `border-light`, no fill.
- Body rows 32px, bottom border `border-light`, hover `wash-light`, selected `accent-tint`. Cell padding 8px. Status is a tag, a person or relation is a chip, numbers right-aligned.
- Row actions are ghost buttons that stay visible if they are the only way to open the row, and may fade in on hover otherwise. Never a 40px solid button inside a row.
- Footer: a count in tertiary text ("Showing 1 of 1").

### 3.2 Kanban
- Columns 200px minimum with 8px padding and a 1px `border-light` left border after the first.
- Column header: a tag for the stage name, a count in tertiary, optional "+" ghost button.
- Card: `bg-primary`, 1px `border-medium`, radius 8, 8px padding, 4px gap between fields. Title 13px/500, other fields as icon + 13px secondary text. No shadow at rest. Dragging adds `shadow-strong`.
- Empty column: a single line of tertiary text, no box.

### 3.3 Detail page
- Header: 32 to 40px avatar tile, title 16px/500, one line of secondary subtitle, status tag at the right.
- Tabs under the header (Tabs rule in section 2).
- Body: two columns on desktop (main on the left, fields and related cards on the right), one column under 768px.
- Fields: label column about 100px in tertiary text with an icon, value to the right, 32px rows, radius 4, hover `wash-light`. Click-to-edit where editing already exists today.
- Sections are cards (2) with a 12px/500 header.

### 3.4 Side panel
- 500px wide on desktop, full width under 768px, slides in over the right of the content card, `shadow-strong`. Top bar of ghost icon buttons (close, open full page, more).

### 3.5 Forms
- Single column, 16px gap between fields, label 12px/500 secondary above the control, helper 12px tertiary below, error 12px `danger`. Primary action bottom left, cancel as a ghost button next to it.

### 3.6 Modals
- For short decisions and forms only. Never for reading long content. Escape and the scrim close it.

### 3.7 Charts
- Use the accent blue first, then neutral grays. A second series uses a gray, a third uses a tag tint. No gradients, no glow. 1px grid lines in `border-light`. Labels 12px tertiary. Tooltips follow the tooltip rule.

### 3.8 Empty, loading, error
- Empty: centered 32px icon tile, 16px/500 title, one 13px secondary sentence, one button. No artwork.
- Loading: skeleton rows at the real row height, a quiet shimmer between `bg-tertiary` and `bg-quaternary`. No full-page spinner.
- Error: inline banner with `danger-tint` fill and a one-line message plus a retry ghost button. Action failures use a toast.

## 4. Do and don't

**Do**
- Use gray surfaces, 1px borders and spacing for structure. Let the content card frame the page.
- Use one accent (blue) and use it sparingly.
- Keep controls 32px and rows 32px. Dense is the point.
- Give every nav row, column header and field label a left icon.
- Use tags for status and chips for relations.
- Check both light and dark at 1440 and 390 wide before opening a PR.

**Don't**
- Don't use orange, gold, cream or serif type in the app shell.
- Don't add shadows to cards, tables or tabs.
- Don't use 44px controls, big filled pill tabs, or uppercase small caps.
- Don't put two accent buttons on one view.
- Don't copy Twenty's source, class names, SVGs or assets. Rebuild from this doc.
- Don't change routes, data, copy or behavior while restyling.

## 5. How to design a new page (checklist)

1. Find the closest pattern in section 3 and start from it.
2. Build with tokens only. No raw colors, sizes or shadows.
3. One page title at 16px/500, one accent action at most.
4. Rows and controls at 32px, spacing from the 4px scale.
5. Add the four states: empty, loading, error, and the normal one.
6. Add hover, focus, selected and disabled where a thing can be interacted with.
7. Check light and dark, 1440 and 390 wide, keyboard focus visible, and contrast of text on tints.
8. Respect reduced motion.
9. Keep every existing test green and add a test for any new behavior.
10. Add anything new to this doc.

## 6. Open items

- Whether to keep the Cormorant display font anywhere in the app shell (default here: no).
- Whether the brand orange should return as a secondary accent for client-facing pages (default here: no).
- Kanban, filter and command-menu details are from source and docs, not a live session (see the study, section 12).
