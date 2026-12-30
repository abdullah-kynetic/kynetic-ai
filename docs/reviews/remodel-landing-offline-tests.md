# Kynetic Remodel homepage preview: offline tests (KOS-105)

Date: 2026-12-30. Branch `t3/remodel-landing-offline-tests`, created from `origin/preview/kynetic-remodel-landing` (3129567). `origin/work` was not used because it is stale and lacks this code. Nothing was pushed to the preview branch, main or work.

## What was added
- `site/tests/offline.mjs`: the new offline suite (64 checks).
- `site/package.json`: script `test:offline` (`astro build && node tests/offline.mjs`). No other change. No application code, copy or styling was touched.

## How it stays offline
- The suite serves `site/dist/` from its own local static server and drives it with Playwright (Chromium at `/opt/pw-browsers/chromium`, or `CHROME_PATH`).
- Every browser context has a guard route. Only GET requests to the local server go through. Any other request (analytics, fonts, n8n webhook, Cal.com slots or bookings, navigation to cal.com) is aborted and recorded as a violation, and the test fails.
- The webhook, Cal slots and Cal bookings calls are answered by fakes registered in the test. A guard self-test proves an unmocked external POST and a local POST are both caught.
- Form data is synthetic (Test Person, test@example.com, 2015550123, Test Co, testco.example). No booking is ever confirmed.

## Commands
```
cd site
npm ci
npm run test:offline          # build, then the new suite
# related existing tests (they need a preview server on :4321)
npx astro preview --port 4321 --host 127.0.0.1 &
CHROME_PATH=/opt/pw-browsers/chromium node tests/pages.mjs
CHROME_PATH=/opt/pw-browsers/chromium node tests/functional.mjs
```

## Coverage
- `src/pages/index.astro`: seven sections in order, one H1, canonical/title/description, eight problem cards, mailto CTAs, no analytics or external scripts in the build.
- Booking: every cal.com link on the built page (hero and final band, 2 total) is exactly `https://cal.com/abdullah-kyneticai/kynetic-ai-audit-call`, carries `data-no-overlay`, and no other scheduler or event slug is linked. `audit-modal.ts` uses the same user and slug.
- Link checker (`checkLinks`): homepage internal links and anchors resolve, external links are only the booking event; a synthetic broken page (missing anchor, missing page, malformed mailto, empty href) is reported with 4 problems.
- `SiteNav`: four section links land on real ids, brand links home, CTA is the free-project mailto. `SiteFooter`: Home, Privacy, Terms resolve to built pages, brand line present.
- `audit-lazy.ts`: a click on `[data-audit-open]` that beats the idle load waits for the chunk and opens the dialog; Book a call links do not open it; one overlay only.
- `audit-modal.ts`: opens via hook, `#audit` and the skip link; closes via Close, Escape and scrim; scroll lock released. Invalid synthetic input is rejected on steps 1, 2, 3, 5 (empty, whitespace name, short phone, five bad emails, short business name, no choice, "Something else" without text, short free text) with nothing sent. A full valid run sends exactly one fake webhook POST with the lowBudget flag and reaches the fake calendar; honeypot sends nothing; a fake webhook 500 shows the retry message.

## Results (2026-12-30)
| Command | Result |
|---|---|
| `npm run test:offline` (build, then offline suite) | 64/64 passed |
| `node tests/pages.mjs` | 33/33 passed, 0 failed |
| `node tests/functional.mjs` | 29/30 passed before the D1 fix, 30/30 after |

The known `ai_daily_cap` failure did not occur, because these tests do not touch it.

## Defects (reported, not fixed)
- D1 (test, not app): existing `tests/functional.mjs` check "application: even the lowest investment band reaches the booking calendar" fails when run on 2026-12-30. It requires more than 3 open weekday slots in the current calendar month, and only 2 weekdays (Dec 30 and 31) remain. The booking calendar itself shows (the next four checks, which book from the same flow, pass). The check is date-dependent and will fail in the last days of any month. Suggested fix: relax to `>= 1` or freeze the clock. Fixed in a follow-up commit (test code only): the check now requires at least 1 open day.
- D2 (observation): the homepage has no visible control that opens the audit overlay. It opens only through `[data-audit-open]`, `#audit` or the skip link, so the overlay is only reachable by those hooks. Likely intentional (the preview sends Book a call straight to Cal); noted for review.

## Not verified
- Live behaviour: real Cal.com availability, the real n8n webhook (inactive), and real analytics, because none may be called.
- Visual design and copy: not tested pixel for pixel; unchanged because the diff touches only tests, package.json and this file.
