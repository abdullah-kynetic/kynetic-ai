# Problem scan offline tests (KOS-97)

Date: 2026-12-30. Branch: `t3/problem-scan-offline-tests`, created from `origin/feature/problem-scan-free-checks` (origin/work is stale). Scan behavior and flag defaults are unchanged; only a test file and this report were added.

## What was added

`crm/tests/unit/problem-scan-offline.test.ts` (27 tests). It uses synthetic HTML and fake fetchers. Global `fetch` is replaced with a function that throws and records the call, and every test asserts none were recorded, so any unmocked network call fails the test. A self-test shows the guard fires.

Coverage by module under test:

- `site.ts`, `detector.ts`, `run.ts`: a synthetic page at https://example.com with only a contact form (no booking link) gives booking path `contact_form_only`, P7 found with example.com evidence, and a card with a named primary problem. The same page with a booking link does not find P7. A 404 or bot-challenge homepage gives unknown (severity 0), not "no".
- `pagespeed.ts`: 500, 429, 403, status 0, non-JSON body, empty payload and null score all give `unknown` or `error` with no evidence and no score. A good payload parses to a rounded score. The URL is a mobile GET on the Google host.
- `detector.ts`: no signals gives all 14 problems unknown; an errored collector is not read as "no".
- `card.ts`: a failed PageSpeed response leaves `facts.pagespeedMobile` and `lcpSeconds` null and no "score N/100" line. Empty signals give no primary, no estimate, no demo card.
- `passive.ts`: `normUrl`, `domainOf`, `isChallenge`. The real `passiveGet` and `passiveCert` are not exercised (they need DNS); existing tests cover `passiveGet` with a mocked fetch.
- Flags off: env defaults for `PROBLEM_SCAN_ENABLED`, `PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED` and `OUTBOUND_ENABLED` are false; the Unlighthouse runner is never called when disabled; with no key the PageSpeed host is never requested.

## Results

- New file: 27 passed.
- All `tests/unit/problem-scan*` files: 7 files, 130 tests passed.
- Full `bun run test` in `crm/`: 215 files, 1570 tests passed. The known ai_daily_cap failure did not occur.

## Defects

None found in scan behavior. Notes (not changed):

- `normUrl` yields `https://example.com` with no trailing slash, so fake fetchers must key on that exact string. This is only a test-writing detail.
- `passiveGet` and `passiveCert` cannot be run offline because `assertPublicUrl` does a real DNS lookup. Not covered here.

## Not verified

- No live site or live PageSpeed call was made, by design, so real-world parsing is covered only by the existing saved fixtures.
