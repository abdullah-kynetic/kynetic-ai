# Rank and rent lead storage and preview: offline tests (KOS-122)

Date: 2026-12-30. Branch: `t3/rank-rent-lead-store-offline-tests`, created from `origin/feature/rank-and-rent-template` (the code under test exists only there; `origin/work` is stale). Only tests and this doc changed. Nothing under `rank-and-rent/src/` changed, no flag default changed, and `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` are untouched (neither is read by this folder).

## What was added (all under `rank-and-rent/tests/`)

| File | Covers |
|---|---|
| `net-guard.js` | Offline guard. Replaces `fetch` and blocks any socket to a non-loopback host, so an unmocked network call throws and fails the test. |
| `net-guard.test.js` | Proves the guard itself works (fetch and `net.connect` to a remote host both throw). |
| `lead-store.test.js` | `lead-store.js` (and `render.js` escaping of stored values). |
| `claims-and-config.test.js` | `config.js` and `render.js`, including which forbidden claims the build rejects today. |
| `preview.test.js` | `preview.js`, run in a child process from a temp copy of `src/`, with the guard preloaded. |

Data is synthetic. Every file written goes to an OS temp folder. The preview child runs with its own temp `dist/` and `data/`, so the repo's `data/leads.local.json` is never touched.

## Test commands and results

Run from `rank-and-rent/` (Node v22.24.0, `npm ci` for the TypeScript check):

| Command | Result |
|---|---|
| `node --test tests/*.test.js` (before, baseline) | 39 pass, 0 fail |
| `node --test tests/lead-store.test.js tests/claims-and-config.test.js tests/preview.test.js tests/net-guard.test.js` | all pass |
| `npm run check` (lint, typecheck, tests, build) | lint ok (17 files), typecheck clean, 99 of 99 tests pass (60 new), build ok |
| `node --test tests/preview.test.js` run 3 times | 8 of 8 each time (no flakiness seen) |

## Done-means evidence

- Example "markup lead stored and rendered as escaped text": `lead-store.test.js`, "a lead with HTML markup is stored as plain text and renders as escaped text". The `<script>` and `<img onerror>` text is stored byte for byte, and `esc()` turns it into inert `&lt;...&gt;` text. A second test shows markup in the town prefill is escaped in the built page.
- "Leads for two synthetic sites remain separate": per-site files stay separate. In the shared preview file, both leads are kept and told apart only by `page` (see defect 2).
- Forbidden claims the build rejects (recorded, behavior unchanged): family owned, a number of years, years in business or experience, license number, star ratings, reviews, testimonials, "rated", "best", "number one", "our team/crew", "since 1998". Each is checked in `intro`, and one test checks every text field name.

## Defects and gaps found (not fixed, per scope)

1. **"Fully licensed" is accepted by the build.** `FORBIDDEN_CLAIMS` blocks license numbers only. Tests "DEFECT RECORD: build currently accepts ..." record that "fully licensed", "licensed and insured", "Google Business Profile", "Laredo Concrete Contractors" and "Calls are recorded" all pass `validateConfig`. If the build is later fixed, those five tests should flip to expect rejection. (The separate `t3/rank-rent-disclosure-checks` branch has a check that catches several of these, but it is not in this branch.)
2. **Preview collects all sites into one file.** `--collect` writes every site's leads to `data/leads.local.json`. The only site marker is the `page` field, which the visitor's browser supplies and the server does not verify. Separation per site is therefore by convention, not enforced.
3. **No lead display exists.** Nothing in the template renders stored leads as HTML, so the "rendered as escaped text" check can only prove that `esc()` makes stored text inert. Any future lead viewer must use `esc()`.
4. **Disclosure is not validated, only always added.** There is no config rule for missing disclosures, because the template always inserts both the top and footer disclosure and no config field can remove them. This is tested (two tests). So "missing disclosure" cannot be triggered through config today.
5. **A corrupt `leads.local.json` blocks all later saves.** `saveLead` throws on unparseable JSON and leaves the file unchanged (tested). The preview then answers 400 to every lead until the file is fixed by hand. No data is lost, but the visitor sees a failure.
6. **Storage is unbounded and non-atomic.** `saveLead` reads the whole file, appends, and rewrites it. Two simultaneous posts could lose one. Not tested, not triggered by the single-threaded local use in the README.

## Not confirmed

- Whether defects 1 and 2 are intended. Not confirmed; no live lookup was done.
- Real form behavior in a browser (the existing `form.test.js` runs the page script in a fake DOM; no browser was used here).
