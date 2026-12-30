# Owner discovery tools: offline tests (KOS-142)

Date: 2026-12-30. Branch `t3/owner-discovery-offline-tests`, created from `origin/claude/project-thread-vjhnxs` (tip `33aa31ba`, dated 2026-12-07). Only tests and this document changed. No application code, flag, migration or workflow was touched. No scrape, purchase, outbound message or live call was made. Only dummy keys were used.

## What was added

`tools/test_owner_discovery_offline.py` (68 tests, pytest). It covers all eight changed tools: `bbb_enrich`, `bbb_search_first`, `maps_owner_scraper`, `site_contacts_pass`, `site_js_pass`, `site_owner_pass`, `treg_owner_cascade`, `treg_phone_cascade`.

How it stays offline:
- The tools are imported only while a guard is active. The guard replaces `socket.connect`, `socket.create_connection`, `socket.getaddrinfo` and `urllib.request.urlopen` with a function that records the attempt and raises.
- Several tools swallow exceptions (`m.fetch`, `bbb_search_first.search`, the Treg `call` helpers). A raise alone would hide a leak, so an autouse fixture fails any test whose run recorded an attempt. Proof: a throwaway test that called `m.fetch(...)` unmocked failed with `unmocked network call(s)` (the throwaway file was deleted). Tests that deliberately hit the guard use the `expect_blocked` fixture and assert the exact attempt count.
- Env keys `FIRECRAWL_API_KEY`, `APIFY_API_TOKEN`, `TREG_API_KEY_BLITZ` are forced to dummy values for every test; tests assert the dummy value is what reaches the request header or URL.
- `time.sleep` is a no-op. Playwright is replaced by a fake `playwright.sync_api` module, so no browser starts. `ProcessPoolExecutor` in `site_js_pass` is swapped for a thread pool in the one `main` test.
- All data is synthetic. Phone numbers use the 777 exchange because the tools deliberately drop `555` numbers as fake (tested in `test_555_exchange_numbers_are_dropped_as_fake`).

The examples asked for in the ticket:
- A synthetic Atlanta "Example Kitchen Co" row with owner "Jane Example" is added to a temporary master CSV (`TestBbbSearchFirst::test_adds_example_kitchen_row_filters_roofing_and_stops_at_budget`), and also filled into a row by `bbb_enrich` and `maps_owner_scraper.main`.
- A roofing BBB profile (`.../profile/roofing-contractors/...`) is filtered out by `bbb_search_first.parse` (`BAD_CAT`). "AM-1 Roofing" is excluded by `maps_owner_scraper.keep_place` and never reaches the output; "Roofing supplier" is filtered by category. See defect D1 for the roofing contractor case that is NOT filtered.
- Credit budget stops further requests: `bbb_search_first` (30 credits, 10 per search, exactly 1 search), `bbb_enrich` (3 credits, exactly 1 Firecrawl call, busiest row first), `maps_owner_scraper.main` (`--fire-credits 3`, exactly 1 call, prints `stop: firecrawl credit cap`), `treg_owner_cascade` (`--budget 0.003`, exactly 1 call, "budget reached"), `treg_phone_cascade` (`--budget 0.04`, exactly 1 call).

## Test commands and results

```
python3 -m pytest tools/test_owner_discovery_offline.py -p no:cacheprovider -q
python3 -m pytest tools/test_owner_discovery_offline.py tools/test_codex_step2.py tools/test_import_dev_notifications.py -p no:cacheprovider -v
```

Results (Python 3.13.18, pytest 9.1.1):
- New file alone: 67 passed, 1 xfailed (the xfail is defect D1, `strict=True`).
- New file plus the two existing tool test files: 76 passed, 1 xfailed, 0 failed.
- Each test class run on its own also passes, so there is no order dependence: Maps 17+1 xfail, BbbEnrich 4, BbbSearchFirst 9, SiteOwnerPass 3, SiteContactsPass 5, SiteJsPass 5, TregOwner 12, TregPhone 11.
- Not run: `crm/` checks (`bun run verify`), because nothing under `crm/` changed.

## Defects found (not fixed, per ticket)

| ID | Tool | What happens | Evidence |
|---|---|---|---|
| D1 | `maps_owner_scraper.keep_place` (used by `site_owner_pass`, `site_contacts_pass`, main) | The category allow-list regex contains `contractor`, so "Roofing contractor" (and plumbing, HVAC and similar contractors) is kept. The tool is meant for remodelers. Only the name check (AM-1 Roofing) and a few category words drop roofers. | xfail test `test_keep_place_drops_roofing_contractor` |
| D2 | `bbb_search_first` | Failed searches never add to `used`, so a persistent Firecrawl outage or bad key walks the entire query list (`len(queries())` rows of errors) instead of stopping. Credits are not spent on errors, but the run is long and noisy. | `test_search_error_is_logged_not_fatal` |
| D3 | `bbb_search_first` | `hit["treg_owner_name"]` is read with no default. A master CSV that has not been through `treg_owner_cascade` raises `KeyError` when a result matches an existing row. | `test_master_without_treg_column_crashes_on_existing_row_match` |
| D4 | `treg_owner_cascade.OWNER_RE` | Any title containing `partner` or `president` counts as an owner, for example "Channel Partner" or "Assistant to the President". "Vice President" is correctly excluded. | `test_pick_partner_and_assistant_titles_defect` |
| D5 | `treg_phone_cascade.main` | A response is parsed for a phone only when the billed cost is above 0. A route that returns a number at no charge would be recorded as `empty`. Fine for pay-on-result routes, wrong if a route is ever free. | `test_free_phone_in_response_is_ignored_defect` |
| D6 | `treg_phone_cascade.find_phone` | Any bare 10 to 18 digit string under any key is accepted as a phone (an id or a credit count). | `test_find_phone` |

Notes (behavior that is easy to trip over, not bugs):
- N1: `bbb_enrich` checks the cap before each lookup under a lock, but `Fire.used` is updated after the call, so with `--workers` above 1 several lookups can start before the cap registers. Run one worker (the memory notes already say this because of 429s).
- N2: Two copies of the roofing/AM-1 rule exist (`EXCLUDE_NAMES` in `maps_owner_scraper`, `BAD_CAT` in `bbb_search_first`); `treg_*` and `site_contacts_pass` rely on the input CSV or `keep_place` and have no category filter of their own.
- N3: `bbb_enrich --metro-state` defaults to `GA`. A Dallas run without the flag silently finds nothing (tested).
- N4: `treg_phone_cascade` defines `r_crawl4ai` but does not use it (comment says it returned the company line).
- N5: `site_js_pass.work()` sets `m.fetch = js_fetch` for the whole process and never restores it (tested).
- N6: `website_lookup` rejects a person whose name contains a word from the business name (for example "Jane Example" at "Example Kitchen Co"). Intended to avoid business-name false positives, but it also drops real owners who share a surname with the business (tested).
- N7: The `FIRECRAWL_API_KEY` is read at import time in `bbb_search_first` (`os.environ[...]`) and `TREG_API_KEY_BLITZ` is read at import in both Treg tools. Importing `bbb_search_first` without the key raises `KeyError`.

## External data sources, all eight tools

The "Firecrawl-only scraping rule" is taken from the ticket. I could not find its text in `AGENTS.md`, `CLAUDE.md`, `docs/STATUS.md`, `docs/decisions.md` or `docs/known-issues.md` on this branch or on `origin/main` (the closest hits are the 2026-10-20 "Firecrawl-only script" note for `lead_enrich.py`, and the `FIRECRAWL_*`, `APIFY_*` env-name row in `AGENTS.md`). Treat the rule as "not confirmed in the repo" until Abdullah points to where it is written. Project memory also records "free Python first" and the Treg cascade as approved by Abdullah on 2026-12-06, which conflicts with a strict reading.

| Tool | External sources it contacts | Conflicts with Firecrawl-only? |
|---|---|---|
| `bbb_enrich.py` | Firecrawl `/v2/search` limited to bbb.org, through `maps_owner_scraper.bbb_lookup`. Reads local JSON. | No |
| `bbb_search_first.py` | Firecrawl `/v2/search` limited to bbb.org. Reads and writes local CSV. | No |
| `maps_owner_scraper.py` | (1) Apify API (`compass~crawler-google-places`) for Google Maps places and for Google reviews. (2) Firecrawl `/v2/search` and `/scrape` for BBB. (3) Direct HTTP fetch (urllib) of each business's own website and about/contact pages. | **Yes**: Apify and direct website fetch |
| `site_owner_pass.py` | Direct HTTP fetch of each business website (through `maps_owner_scraper.website_lookup`). | **Yes**: direct fetch |
| `site_contacts_pass.py` | Direct HTTP fetch of each business website, up to 10 pages. | **Yes**: direct fetch |
| `site_js_pass.py` | Headless Chromium (Playwright) loading each business website, plus the direct `fetch` helper it replaces. | **Yes**: browser fetch |
| `treg_owner_cascade.py` | Treg (`treg.to/call/...`), which proxies icypeas, crawl4ai, leadmagic, Hunter and Crustdata people routes (pay on result). | **Yes**: Treg and its upstream providers |
| `treg_phone_cascade.py` | Treg (`treg.to/call/...`): `aiark.people.phone.find`, `millionphones.people.phone.find` (a crawl4ai phone route is defined but unused). | **Yes**: Treg and upstream providers |

Sources other than Firecrawl, in one list: Apify (Google Maps and Google reviews), arbitrary business websites by plain HTTP, arbitrary business websites by headless Chromium, and Treg with its upstream providers icypeas, crawl4ai, leadmagic, hunter, crustdata, aiark and millionphones. Tests never contact any of them; all are replaced by fakes.

## How this branch differs from `origin/main`

Read-only comparison against `origin/main` (tip `7c9c531d`, merge of PR 452, 2026-12-23):
- The branches have **no merge base** (`git merge-base` finds nothing; `git diff --stat origin/main...HEAD` fails). The working-tree diff is therefore large (1610 files, mostly `crm/` and `docs/`), and only the tools below are relevant.
- None of the eight tools exist on `origin/main`: `bbb_enrich.py`, `bbb_search_first.py`, `maps_owner_scraper.py`, `site_contacts_pass.py`, `site_js_pass.py`, `site_owner_pass.py`, `treg_owner_cascade.py`, `treg_phone_cascade.py` are all missing there. Nothing on main replaces them by name or purpose; main's only related tools are `tools/lead_engine.py` and `tools/lead_enrich.py` (Treg census plus Firecrawl enrichment, earlier work that also exists on this branch).
- `tools/map_check.py` and `tools/map-check.workflow.yml` exist on this branch but not on main (they predate this ticket and are unrelated to it). `tools/CONTEXT.md` differs.
- `docs/STATUS.md` on main says scraper work is on hold until Abdullah's scraping SOP is written. These tests do not change that; nothing was run against live data.
- Consequence: merging this branch or porting the tools to main needs a decision from Abdullah. The tests would travel with the tools and need no other change.

## Not verified

- No live behavior of Firecrawl, Apify, Treg or any website was checked. Response shapes in the fakes come from the tool source and from earlier run notes, not from new calls. Real response drift is not covered.
- The real Playwright and Chromium path was not launched; only a fake was used.
- The location of the "Firecrawl-only" rule is not confirmed (see above).
