# Remodeler sites: offline build and content checks (KOS-101)

Date: 2026-12-30. Branch: `t3/remodeler-sites-offline-tests`, created from `origin/feature/remodeler-site-templates` (PR #468 branch, base 981b3810). `origin/work` is stale and was not used. Nothing was pushed to the feature branch, `main` or `work`.

Scope: tests only, under `remodeler-sites/tests/`. No template design, asset or wording changed. Application code was not touched. Nothing was published, no Lighthouse or other network audit was run, and every build went to a temp folder.

## What was added

| File | Purpose |
|---|---|
| `tests/no-network.js` | Offline guard. Replaces `fetch`, `http(s).request/get`, `net.connect`, `Socket.connect` and `dns.*` so any call throws and is recorded. |
| `tests/offline-helpers.js` | Pure checkers: `checkLinks`, `checkAlt`, `checkAssetsListed`, `checkFontFolderMatchesAssets`. |
| `tests/mini-schema.js` | Small dependency-free JSON Schema checker for the keywords `schema/site.schema.json` uses. |
| `tests/offline-checks.test.js` | 22 tests (below). |
| `package.json` | New script `test:offline` runs the whole suite (old and new tests) with the guard preloaded. `test` is unchanged. |

## What is checked

- All five templates (luxury, bold, warm, minimal, leadgen) build from `clients/samples/` into a temp dir with 0 errors and 0 warnings.
- `config.js`: a synthetic config with no `business.name` (missing, no name key, or whitespace) fails with exactly `broken.json: business.name is required`. In a two-client build the good client is not written either.
- Each valid sample renders its own business name (page and `<title>`), no other sample's name, its `tel:` link, and its booking link: the `cta.booking_url` when set (warm, minimal), otherwise `#quote` with an on-page `id="quote"` form (luxury, bold, leadgen).
- `schema/site.schema.json`: samples pass; template enum equals `TEMPLATE_NAMES`; each required top-level field, when removed, is rejected by both the schema and `config.js`; nested required fields and bad values are rejected by both; every key used in the samples exists in the schema; unknown keys are rejected.
- Adapter: `fromDemoCustomValues` output passes the schema and builds for all five templates, with the booking link from `cta_url`. Missing business name throws.
- Local links: no empty or bare `#` links, every `#anchor` has an id, every relative `href`, `src`, `srcset` and CSS `url()` points to a file that exists, no `javascript:`, no `http://`, valid `tel:` and `mailto:`. External https links are never fetched. The checker is also run against deliberately broken HTML to prove it catches each case.
- Alt text: every `<img>` has non-empty alt (empty only if marked decorative). Checked on all five pages and against synthetic bad HTML. Image objects with no alt still build with alt text.
- Asset licenses: every font and generated placeholder image a built site ships is listed in `ASSETS.md` (placeholder rows must also mention `:before` / `:flip` when those variants ship). A synthetic client with a local photo is flagged until `ASSETS.md` lists the file name.
- Remote image URLs are rejected by the build. Builds go to the OS temp folder.
- Network: the guard is self-tested, and the last test asserts zero attempted network calls.

## Commands and results (Node v22.24.0, run from `remodeler-sites/`)

| Command | Result |
|---|---|
| `npm ci` | 202 packages (dev tools only) |
| `npm test` | 60 tests: 58 pass, 0 fail, 2 todo (known defects D1, D2) |
| `npm run test:offline` | same 60 tests with the network guard preloaded: 58 pass, 0 fail, 2 todo |
| `node --test tests/offline-checks.test.js` | 22 tests: 20 pass, 0 fail, 2 todo |
| `npm run lint` | `lint ok (36 files)` |
| `npm run typecheck` | clean |
| `npm run build` | 5 sites + preview index built (to `dist/`, git-ignored) |
| `npm run check` | lint, typecheck, tests and build all completed |

Before the new tests, `npm test` was 38 pass. The `ai_daily_cap` failure did not occur here (it belongs to the portal CI, not to `remodeler-sites`).

Not run: `npm run lighthouse`, `audit:browser` and `screenshots` (they need a browser or run external audits, out of scope).

## Defects found (reported, not fixed)

Both are written as `todo` tests, so they show up in test output as `# TODO DEFECT ...` without failing the suite. Fix the defect and the test starts passing; remove the `todo` option then.

- **D1: schema lets bad ratings through.** `config.js` rejects `rating_summary.rating` outside 1 to 5 and `count` below 1. `schema/site.schema.json` has only `type: number` / `integer` there, no `minimum` or `maximum`, so rating 9 or count 0 passes the schema. Fix: add `minimum: 1, maximum: 5` to rating and `minimum: 1` to count.
- **D2: font file not in ASSETS.md.** `src/fonts/cormorant-garamond-latin-400-normal.woff2` is in the repo but not listed in `ASSETS.md`, and no sample ships it (the luxury template uses the 500 normal and 400 italic files). Fix: delete the file, or add it to the table. The test `fonts that built pages actually load are all listed` passes, so no published page serves an unlisted font.

Observations (not defects): three samples (luxury, bold, leadgen) have no `booking_url`, so their booking buttons scroll to `#quote`; that is by design. Link checks cover local links only, so a wrong external URL (for example a mistyped cal.com address) would not be caught offline; those are marked not confirmed.

## Limits

HTML is checked with regular expressions, not a full parser, which is enough for this generated markup but could miss exotic output. The schema checker supports only the keywords the schema uses today. Rendering in a browser (layout, overflow, console errors) is covered by the existing `audit:browser` script, which was not run.
