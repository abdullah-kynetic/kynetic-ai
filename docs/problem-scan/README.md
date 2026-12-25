# Problem scan (Kynetic Remodel)

Behind `PROBLEM_SCAN_ENABLED` (off by default). Admin pages: `/admin/problem-scan` and `/admin/problem-scan/<id>`. Spec: `Strategy/problem-signal-map.md` section 6 in kynetic-brain (sections 2 and 5 are the detector and scoring rules). Collector rules come from kynetic-brain branch `tools/problem-scan-item-23` (`Tools/problem-scan/`, the Python reference); this is the TypeScript port inside the portal.

## What it does

1. **Input:** one business (name, website, metro, rating, review count, phone line type, optional city, state, category) or pasted lead rows (CSV, up to 60 per paste, queued).
2. **Free passive collectors** (`crm/src/server/problem-scan/`): site read (homepage plus one contact page), PageSpeed mobile (needs a free `GOOGLE_PAGESPEED_API_KEY`, skipped without it), reviews (count, rating, newest date, owner reply share, complaint phrases from review rows already collected), competitor review comparison (3 to 5 same-metro businesses), public GBP fields, public job postings, public search rank. Each collector stores its evidence (URL, date).
3. **Detector and scorer** (`detector.ts`, `score.ts`): per problem found, severity, evidence strength. Problem score = severity x evidence weight x fix value. A Weak finding can never be the primary problem ("no provable problem yet" keeps the business out of the demo batches). Business problem score = main + 0.25 x second. Metro rank = size score x problem clarity, top 30 and top 5, batches of 5.
4. **Problem card** on the prospect record: primary problem, evidence links, dollar estimate with its inputs and sources (the demo generator's `buildEstimate`; "Dollar estimate: not confirmed" without audit numbers), and the line "Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary."
5. **Hand-off:** the card links to `/admin/demo-generator?scan=<id>&name=&website=&metro=&mainProblem=`, which pre-fills the demo form (business name, website, metro, the system for the primary problem). The generator then uses the scan's evidence while the main problem stays the scan's primary.

## Safety

- GET reads of public pages and the PageSpeed API only. `passive.ts` is the only file that calls `fetch`; private and local addresses are refused. No form is submitted, nothing is called, texted or emailed, no browser is driven.
- FL, OK and AM-1 Roofing are refused before any read (app and database check).
- **Meta Ad Library collector is a stub** (`ads.ts`, `TODO(Treg)`): Treg is not available, so it opens no connection. P9 stays unknown unless a person checks the public Ad Library site and enters the numbers.
- Platform-level table `problem_scans` (migration `1640_problem_scan`): no tenant id, staff-only RLS, no hard deletes.
- Not deployed. Needs Abdullah's yes to deploy or to turn the flag on.

## Tests

`tests/unit/problem-scan-*.test.ts` (detector rules, scoring and ranking, collectors, hand-off, no-contact guards) and `tests/integration/problem-scan.test.ts` (store, ranking, hand-off from a saved card, isolation, RLS).

## Sample (real Kynetic data)

Kangaroo Contractors, McKinney TX: PageSpeed mobile 25/100, LCP 4.4 s (numbers from Abdullah's brief, covered by a detector test). Open item: the demo generator's committed sample (`docs/demo-generator/sample/problem-card.json`) shows 48/100 and 5.5 s for the same business. The two sets disagree; confirm which is current. Any dollar figure is an estimate, labeled with its sources.

## Run and open items

- Run: set `PROBLEM_SCAN_ENABLED=true` locally (keep `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`), open `/admin/problem-scan`. Checks: `bun run verify` in `crm/`.
- Open: Treg Ad Library wiring (P9; stays unknown until then), review text stays manual entry, the KI-051 gate-matrix failure (not this PR; fixed by PR #455).

## Background queue (a whole metro, about 60 businesses)

Pasting lead rows creates one `problem_scans` row per business (status `queued`) and one `problemscan.run` job each, on the pg-boss queue the stack already runs (no new service, free). The worker handles them one at a time, so one metro is polite to every site. The scan page shows "N of M done, waiting, running, failed" with a bar and refreshes itself every 5 seconds while any are waiting. Duplicate clicks make one job per scan (singleton key). A scan that throws is marked `failed` with the reason and pg-boss retries it twice. Migration `1641_problem_scan_worker` gives the worker role a system-only policy on `problem_scans`. The queue handler does nothing when `PROBLEM_SCAN_ENABLED` is off.

## PageSpeed key (dev only)

`GOOGLE_PAGESPEED_API_KEY` is read from the environment only (named, with no value, in `crm/.env.dev.example`). It is being added to the dev environment separately; never put a value in the repo. Without it the PageSpeed collector reports "skipped" and P8 falls back to the site read, so nothing breaks.
