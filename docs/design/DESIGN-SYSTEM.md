# Portal design system (Twenty look)

Status: proposed 2026-12-24, demo only. It applies to the two demo screens on branch `design/twenty-demo`. It becomes the rule for the whole portal only after Abdullah approves the demo. Source of every value: `TWENTY-STUDY.md`.

**What this covers:** the look only. Pages, routes, data, copy, permissions and features do not change. Tokens are named `--ds-*` and written in our own CSS. Many color and shadow values come from the MIT-licensed twenty-ui theme, so `THIRD-PARTY-NOTICES.md` (repo root) and the notice at the top of `ds-look.css` must stay. No AGPL-licensed Twenty file, component or image is copied (Twenty's app and docs are AGPL).

**Rule for all UI work:** use these tokens and patterns. If a page or component is not covered here, build it by the rules in sections 3 to 5 and add it to this doc in the same PR. The older `docs/DESIGN_SYSTEM.md` and `DESIGN.md` (warm cream and orange) stay in force for pages that have not been moved over yet.

## 1. Tokens

Tokens live in `crm/src/styles/themes/ds-look.css`, scoped to `html[data-look='ds']`. Never write a raw hex, px size or shadow in a component when a token exists.

### Color (light / dark)

All colors are Twenty's display-p3 values, written as `color(display-p3 r g b)`. Gray steps are shown as the single channel value.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--ds-page` | 0.976 | 0.098 | Viewport and sidebar background |
| `--ds-bg-primary` | 1 | 0.09 | Content card, tables, inputs |
| `--ds-bg-secondary` | 0.988 | 0.106 | Top bar, card bodies |
| `--ds-bg-tertiary` | 0.945 | 0.114 | Control hover |
| `--ds-bg-quaternary` | 0.922 | 0.133 | Control pressed |
| `--ds-wash-lighter / light / medium / strong` | black 2% / 3.9% / 7.8% / 16.1% | white 3.1% / 5.9% / 10.2% / 14.1% | Button fill, row and nav hover, active nav |
| `--ds-border-light / medium / strong` | 0.945 / 0.922 / 0.839 | 0.114 / 0.133 / 0.282 | Row dividers / cards and inputs / emphasis |
| `--ds-text-primary` | 0.2 | 0.922 | Body, titles |
| `--ds-text-secondary` | 0.4 | 0.702 | Labels, button text, inactive nav |
| `--ds-text-tertiary` | **0.44** (Twenty 0.6) | **0.53** (Twenty 0.506) | Column headers, counts, section titles. Darkened for AA. |
| `--ds-text-light`, `--ds-text-extra-light` | 0.702, 0.8 | 0.4, 0.298 | Placeholders and disabled only |
| `--ds-inverted-bg / text` | 0.2 / 1 | 0.922 / 0.09 | Solid button |
| `--ds-accent` | 0.276 0.384 0.837 | same | Focus, accent button |
| `--ds-accent-text` | 0.256 0.354 0.755 | 0.63 0.69 1 | Links |
| `--ds-accent-tint` | 0.933 0.948 0.992 | 0.105 0.141 0.275 | Selected row, drop target |
| `--ds-danger` | 0.744 0.234 0.222 | 1 0.57 0.55 | Danger text |
| `--ds-tag-{gray,red,purple,blue,green,orange,yellow}-bg / -text` | Twenty tag values | Twenty tag values | Status tags. Orange and green light text darkened for AA. |

**Contrast rule.** Only text colors that fail WCAG 2.2 AA are changed, and each change is listed with its reason in `TWENTY-STUDY.md` section 13. Test `DS-LOOK-A1..A3` reads the shipped CSS, converts p3 to sRGB and enforces 4.5:1. Input borders follow Twenty (about 1.2:1) and are flagged there as a decision for Abdullah.

### Type

- Family: Inter (already loaded). Mono: Geist Mono (already loaded), only for ids, code and numbers in code-like columns.
- Root size is 13px inside the look (`html[data-look='ds']`), and Tailwind's `--spacing` is 4px, so `p-3` is 12px and `text-sm` is 13px. Do not write px sizes that fight this.

| Token | px | Use |
|---|---|---|
| `--ds-text-xs` | 11 (0.85rem) | Counts, key caps, section titles |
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
| Sidebar | 220px wide on the page gray. Rows 28px, padding 4px, radius 8, 16px icon, 13px regular, secondary text (primary when active). Hover and active both `wash-light`. Section titles 28px high, 11px/600 tertiary. Sections 12px apart. |
| Top bar | 48px, `bg-secondary`, 1px `border-medium` below, 12px side padding. Breadcrumb or icon and title on the left, 24px ghost icon buttons on the right. One accent button at most. |
| Tabs | 40px high, 13px/500, secondary text. Active tab is primary text with a 1px inverted underline. No filled pill. |
| Button default | 32px, radius 8, 1px `border-medium`, transparent fill, secondary text, hover `bg-tertiary`, pressed `bg-quaternary`, disabled 50%. |
| Button primary | `inverted-bg` fill, `inverted-text`. For the page's main action in neutral screens. |
| Button accent | `accent` fill, white text. Only for the single "Create" or "Save" action of a page. Never two per view. |
| Button ghost | No border or fill until hover. Toolbars and in-table actions. |
| Button danger | `danger-tint` fill, `danger` text. |
| Input / select | 32px, radius 8, 1px `border-medium`, `bg-primary` fill, 8px side padding, placeholder tertiary. Focus: border `accent`. Error: border `danger`. |
| Checkbox | 16px, radius 4, 1px `border-strong`, accent fill when checked. |
| Chip | 20px high, radius 4, 4px padding, leading 12 to 16px avatar or icon, 13px text. For people and relations. |
| Tag | 20px high, radius 4, 0 8px padding, 13px regular, tinted pair, optional 6px leading dot. For status and select values. |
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
- Don't copy Twenty's source, class names, SVGs, screenshots or other assets. Rebuild from this doc, and link to docs.twenty.com instead of storing images. If you reuse more values from twenty-ui (MIT), keep the notice in `THIRD-PARTY-NOTICES.md`.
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

## 6. Density

Tight is the rule. Page padding 12px, gap between blocks 8px (12px between columns), cards 12px padding, rows 28 to 32px, controls 32px, tabs 40px. Nothing is centered in a max-width box inside the look: content fills the card.

## 7. Open items

- Whether to keep the Cormorant display font anywhere in the app shell (default here: no).
- Whether the brand orange should return as a secondary accent for client-facing pages (default here: no).
- Kanban, filter and command-menu details are from source and docs, not a live session (see the study, section 12).

## Layout patterns added 2026-12-25 (demo follow-up)

- A list page opens on the table. The board is a second view in a Table | Board switch, never the default, so empty stages do not greet the user.
- Do not repeat in a count row what the columns already show.
- One tab row per page. Secondary tabs go in a single "More" menu; the current secondary tab is promoted into the row. A record page shows only its own tabs.
- A row or card opens its record on click; no "Open" link. Keep a real link on the name so the keyboard path stays.
- Setup-style forms (for example texting registration) sit below the profile and activity, not first.
