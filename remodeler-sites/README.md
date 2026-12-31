# remodeler-sites

Five conversion-focused, fully custom-coded website designs for remodelers ("Kynetic Remodel"). One client config file
drives every template: change the `template` field and the same business re-renders in a different design.

Static HTML out, Node 18+ and plain ESM JavaScript in, **no runtime dependencies**, no frameworks, no third-party scripts, no external
font or image requests. Same approach as [`rank-and-rent/`](../rank-and-rent): config validation that fails the build with clear
messages, CSS inlined, almost no JavaScript, forms send nothing by default.

> **Status: draft.** Sample sites only. Nothing here is deployed, published or connected to a live form or webhook.

## The five styles

Each design is a **style reference only**. No code, markup, images, icons, copy or exact layout were taken from any model;
everything is original. See [ASSETS.md](ASSETS.md) for fonts and image licenses.

| Template | Idea | Style reference (look only) | Sample (fictional) |
|---|---|---|---|
| `luxury` | Luxury design-build: full-bleed imagery, editorial serif, olive and cream, projects as large case studies, quiet "Start a project" call to action | Intora (Framer) https://intora.framer.website/ | Fernhollow Design-Build |
| `bold` | Bold modern contractor: huge condensed headline with a highlight block, blueprint grid, monospace labels, numbered build stages, project fact card | Contractor & Builder "Girder" (Framer) https://weekly-places-327521.framer.app/ | Steelgrid Builders |
| `warm` | Warm family-owned: soft rounded shapes, cream and terracotta, owner card with booking, booking-status pill | TheContractor (Framer) https://thecontractor.framer.website/ | Hartwell & Daughters Remodeling |
| `minimal` | Minimal architectural: white space, thin lines, geometric sans, town pills, floating stat cards, black pill buttons | Renov (Framer) https://renov-template.framer.website/ | Marlow Haus Studio |
| `leadgen` | High-conversion local lead-gen: offer bar, quote form in the hero, trust badges, before/after, sticky call bar | Tradeline (Framer) https://tradeline.framer.website/ | Pinecrest Kitchen & Bath Pros |

All five sample businesses are made up (555 phone numbers, `example.com` addresses, `is_sample: true`). Any resemblance to a real
business is a coincidence. Sample pages show a small "Sample site" bar and are `noindex`.

## Commands

Run from `remodeler-sites/` (Node 18+).

```
npm install            # dev tools only (TypeScript for type checks, Lighthouse)
npm run build          # builds every client file into dist/<client>/ plus the preview index dist/index.html
npm run preview        # serves dist/ locally on http://127.0.0.1:4173 (PORT=... to change)
npm run check          # lint + typecheck + tests + build
npm run lighthouse     # Lighthouse (mobile) against the local preview for all samples; add "-- --write" to save LIGHTHOUSE.md
npm run audit:browser   # Playwright checks at 360 to 1440 px: no external requests, no console errors, no overflow, menu/slider/form work from the keyboard
npm run screenshots    # 390 px and 1440 px screenshots of every sample and the preview index (needs Playwright)
```

`dist/` is git-ignored. Open `dist/index.html` (or `npm run preview`) to see all five side by side.

## How a client site is made

1. Copy a sample from `clients/samples/` to `clients/<client-name>.json` (the file name becomes the folder name in `dist/`).
2. Fill in the real values. Pick a `template`. Leave out anything the client does not have: **sections with no data disappear cleanly**.
3. Put the client's photos next to the file (for example `clients/<client-name>/hero.jpg`) and reference them by relative path.
4. `npm run build`. Errors name the file and the field; warnings flag things like low colour contrast.

The shared schema is documented in [`schema/site.schema.json`](schema/site.schema.json) and enforced by `src/config.js`.
Key fields: `template`, `business`, `colors` (primary, accent, background, text, dark), `contact`, `cta` (`booking_url` empty = buttons scroll to the form),
`hero`, `services`, `projects`, `before_after`, `reviews` + `rating_summary`, `financing`, `process`, `stats`, `service_areas`, `faqs`, `offer_bar`, `seo`, `flags`.
Each template has its own default colours; whatever the client sets overrides them. Brand colours used as text are automatically
darkened or lightened just enough to keep WCAG AA contrast.

Images may be a path, `placeholder:<kind>` (sample artwork only: kitchen, bath, living, exterior, deck, basement, portrait; add `:before` or `:flip`),
or an object `{src, alt, width, height, webp?, avif?}`. Sizes are read from PNG, JPEG, GIF, WebP and SVG files; `webp`/`avif` variants become a `<picture>`.

### Honesty rules (enforced by tests)

- Reviews, ratings, stats, financing text, trust badges, licence lines and addresses render **only** when present in the config. For a real client these must come from the client.
- `aggregateRating` in the JSON-LD appears only when `rating_summary` has a real rating and count. `address` only when given.
- Forms **send nothing** by default. On submit the page says nothing was sent and shows the phone number. A form endpoint is used only when
  `REMODELER_FORM_ENABLED=1` and `REMODELER_FORM_ENDPOINT` are set at build time **and** the client has `flags.form_enabled: true`. Do not point it at a live webhook in a PR.
- Sample sites are `noindex` with `Disallow: /` in robots.txt and an empty sitemap. Real clients default to indexable (`seo.noindex` overrides either way).
- Remote image URLs are rejected so a built page never makes an external request.

## Local SEO, speed and accessibility

Each page has a unique title and meta description (from config, or derived only from config values), canonical, Open Graph tags, exactly one H1,
`HomeAndConstructionBusiness` JSON-LD built only from config data, plus `sitemap.xml` and `robots.txt`. Hero image and the primary fonts are preloaded,
fonts are self-hosted woff2 with `font-display: swap`, all images carry width and height and lazy-load below the fold, and JavaScript is about 1 KB inline
(mobile menu, before/after slider, form stub). Skip link, landmarks, labelled fields, visible focus, keyboard-operable menu and slider (native range input),
native `details` FAQ, and `prefers-reduced-motion` support. Lighthouse results: [LIGHTHOUSE.md](LIGHTHOUSE.md).

## Demo generator adapter

`src/adapters/from-demo-custom-values.js` turns a demo generator custom-values JSON (`business.name`, `owner_first_name`, `logo_data_uri`, `colors`,
`phone_display`, `city`, `metro`, `specialties`, `rating`, `review_count`, `project_photos`, `cta_url`) into a client config for a chosen template:

```
node scripts/adapt.js path/to/custom-values.json bold --state TX > clients/acme.json
```

Gaps get neutral defaults (one "Home remodeling" service, a generic headline). It never invents reviews, passes a rating only when both rating and count exist,
skips remote photo URLs, and refuses to guess a missing phone number or state. The demo generator itself is not modified or imported.

## Layout

```
schema/site.schema.json     shared config schema (documented)
src/config.js               load, validate, normalise
src/build.js, cli.js        build all clients + preview index
src/preview.js              local static server (gzip)
src/preview-index.js        dist/index.html
src/shared/                 escaping, schema.org + meta + sitemap, images + placeholder art, form stub, sticky bar, base.css, site.js
src/templates/<name>/       render.js + styles.css (+ meta in templates/meta.js)
src/adapters/               demo generator adapter
clients/samples/            five fictional sample remodelers
tests/                      node --test
scripts/                    lint, lighthouse, screenshots, adapt
```

## Not in this PR

No deploy, no DNS, no live form endpoint, no real client data. Hosting is a separate decision: the output is plain static files for any static host.
