# Problem scan (Kynetic Remodel)

Behind `PROBLEM_SCAN_ENABLED` (off by default). Admin pages: `/admin/problem-scan` and `/admin/problem-scan/<id>`. Spec: `Strategy/problem-signal-map.md` section 6 in kynetic-brain (sections 2 and 5 are the detector and scoring rules). Collector rules come from kynetic-brain branch `tools/problem-scan-item-23` (`Tools/problem-scan/`, the Python reference); this is the TypeScript port inside the portal.

## What it does

1. **Input:** one business (name, website, metro, rating, review count, phone line type, optional city, state, category) or pasted lead rows (CSV, up to 60 per paste, queued).
2. **Free passive collectors** (`crm/src/server/problem-scan/`): site read (homepage plus one contact page), PageSpeed mobile (needs a free `GOOGLE_PAGESPEED_API_KEY`, skipped without it; shows lab and real-user numbers), the free site checks below (site health, tech stack, optional whole-site Lighthouse), reviews (count, rating, newest date, owner reply share, complaint phrases from review rows already collected), competitor review comparison (3 to 5 same-metro businesses), public GBP fields, public job postings, public search rank. Each collector stores its evidence (URL, date).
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

Kangaroo Contractors, McKinney TX: PageSpeed mobile 48/100, LCP 5.5 s. These are the saved sample numbers (`docs/demo-generator/sample/problem-card.json`, decided by Abdullah on 2026-12-25) and are used everywhere: the detector test, the fixtures and these docs. Live runs fluctuate (see the open items) and are kept as separate evidence in `docs/problem-scan/samples/`. Any dollar figure is an estimate, labeled with its sources.

## Run and open items

- Run: set `PROBLEM_SCAN_ENABLED=true` locally (keep `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`), open `/admin/problem-scan`. Checks: `bun run verify` in `crm/`.
- Open (free checks): PageSpeed numbers move between runs. Kangaroo's saved sample is 48/100 and 5.5 s (the number quoted everywhere); three live runs on Dec 25 gave 49 to 56/100 with LCP 4.0 to 4.8 s. EFS was 28/100 and 7.6 s in the dry run and 31 to 39/100 and 7.7 to 7.9 s in three live runs. Quote the saved sample numbers and treat live runs as a check, not a replacement. Neither site has Chrome real-user data. Unlighthouse numbers come from the machine that runs it (much faster than Google's simulated phone), so use PageSpeed as the headline and Unlighthouse for page-to-page comparison. Some sites turn away automated browsers or answer bots with a challenge; those checks show unknown or skipped, never "no problem". The saved live sample was run with `PROBLEM_SCAN_SKIP_CERT=true` because this cloud sandbox re-signs TLS, which would show the sandbox's certificate instead of the sites' own; the card then says "certificate not checked". Security-header and certificate checks depend on what the site sends to a plain GET, so a CDN can change them. The research doc (kynetic-brain `Research/kynetic-free-tools-research.md`) was not readable from this session; the build follows the brief.
- Open: Treg Ad Library wiring (P9; stays unknown until then), review text stays manual entry, the KI-051 gate-matrix failure (not this PR; fixed by PR #455).

## Background queue (a whole metro, about 60 businesses)

Pasting lead rows creates one `problem_scans` row per business (status `queued`) and one `problemscan.run` job each, on the pg-boss queue the stack already runs (no new service, free). The worker handles them one at a time, so one metro is polite to every site. The scan page shows "N of M done, waiting, running, failed" with a bar and refreshes itself every 5 seconds while any are waiting. Duplicate clicks make one job per scan (singleton key). A scan that throws is marked `failed` with the reason and pg-boss retries it twice. Migration `1641_problem_scan_worker` gives the worker role a system-only policy on `problem_scans`. The queue handler does nothing when `PROBLEM_SCAN_ENABLED` is off.

## Free site checks (more public evidence for P8, weak or slow website)

Every check is a plain GET read of the public site, stored with its evidence (URL and date), shown on the problem card under "Free site checks" and on the scan page under "Collectors". They feed problem **P8** only. Anything that is a judgment call is **Weak**, and a Weak finding can never be the primary problem.

| Check | File | What it reads | Turns into |
|---|---|---|---|
| PageSpeed lab and real-user | `pagespeed.ts` | Google PageSpeed API, mobile. Lab = a Lighthouse run Google makes on a simulated phone. Real users = Chrome field data (page, else whole site). | Lab score and LCP as before. Real-user "SLOW" or LCP over 4 s adds Strong severity 2. No field data shows "no real-user data". |
| Site health | `sitehealth.ts` (idea from web-check, MIT) | Homepage, `http://` address, `/robots.txt`, sitemap, one TLS handshake for the certificate | Broken homepage, expired or rejected certificate, no HTTPS (Strong). Certificate ending within 21 days (Strong, low). Homepage over 6 s (Medium); 3 to 6 s, no http to https redirect, 4 or more of 5 security headers missing, no robots.txt and no sitemap (all Weak). |
| Tech stack | `tech.ts` (idea from wappalyzergo, MIT) | Fingerprints matched against the homepage HTML and headers already read | Builder or CMS (WordPress, Wix, Squarespace, GoDaddy, Webflow and others), booking and chat tools, analytics tags. FrontPage or Flash is Medium. Other old-build signs or a copyright year 3 or more years old is Weak. |
| Whole-site Lighthouse | `unlighthouse.ts` (Unlighthouse, MIT) | Runs Lighthouse on up to N pages with `npx` at a pinned version, in a throwaway folder | Per-page scores, site average, lowest page. Average under 50 is Medium; 50 to 74 is Weak. |

Rules kept: `passive.ts` is the only file that calls `fetch` (it now also returns response headers and timing, and does the single certificate handshake). No port scan, no form, no click, no login. Unlighthouse loads pages in Chrome and reads scores only. The no-contact guard test still passes and covers the new files.

### Settings (all optional, read from the environment, never logged)

| Setting | Default | Meaning |
|---|---|---|
| `PROBLEM_SCAN_ENABLED` | off | Turns the whole scan on. |
| `GOOGLE_PAGESPEED_API_KEY` | unset | Free key. Unset: PageSpeed is skipped and the card says so. A 429 or any error is recorded as unknown and not retried. |
| `PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED` | off | Runs the whole-site scan. Off, or no Chrome or npx: reported as "skipped" and the scan carries on. |
| `PROBLEM_SCAN_UNLIGHTHOUSE_MAX_PAGES` | 10 | Page cap, 1 to 25. |
| `PROBLEM_SCAN_CHROME_PATH` | auto | Path to Chrome or Chromium. Falls back to `CHROME_PATH` and common install paths. |

### Run them on real sites

```
cd crm
GOOGLE_PAGESPEED_API_KEY=... PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED=true \
  bun scripts/problem-scan-free-checks.ts ../docs/problem-scan/samples/out.json https://example.com
```

It writes the card sections, the P8 finding and the raw collector output as JSON (no secrets). Unit tests use fixtures in `crm/tests/fixtures/problem-scan/` and never touch the network (`tests/unit/problem-scan-free-checks.test.ts`).

### Samples (live run, 2026-12-25)

`docs/problem-scan/samples/free-checks-live-2026-12-25.json` has the live results for Kangaroo Contractors (McKinney TX) and EFS Flooring & Remodeling (McKinney TX). See "Open items" for what the numbers show.

## PageSpeed key (dev only)

`GOOGLE_PAGESPEED_API_KEY` is read from the environment only (named, with no value, in `crm/.env.dev.example`). It is being added to the dev environment separately; never put a value in the repo. Without it the PageSpeed collector reports "skipped" and P8 falls back to the site read, so nothing breaks.
