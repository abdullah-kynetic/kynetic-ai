# Rank and rent disclosure checks (KOS-84)

Date: 2026-12-30. Branch: `t3/rank-rent-disclosure-checks`, created from `origin/feature/rank-and-rent-template` (the code under test is only on that branch; `origin/work` is stale). No existing disclosure wording was changed and no brand model was chosen.

## What was added

- `rank-and-rent/scripts/disclosure-check.js`: local check, no network, writes nothing. Uses the template's own `validateConfig`, `normalizeConfig` and `renderPage`, so it checks the page the build would produce.
- `rank-and-rent/tests/disclosure-check.test.js`: synthetic passing and failing configs, plus CLI exit codes.
- `npm run disclosure`, also part of `npm run check`.

Usage: `node scripts/disclosure-check.js` (all `sites/*.json`), `--config file.json ...`, `--html page.html ...`, `--json`. Exit 0 = all pass, 1 = a failure, 2 = unreadable input.

## Rules

| Rule | Fails when |
|---|---|
| `missing-referral-disclosure` | The top sentence "We connect you with a local provider. We are a referral service, not the contractor." or the footer referral paragraph is absent from the visible page text. |
| `fake-reviews` | Text mentions reviews, testimonials, "rated", star ratings, "x/5", star glyphs, "what customers say", or review/rating structured data. |
| `fake-gbp` | Text mentions Google Business Profile, Google reviews, a Google Maps listing, "verified on Google", `LocalBusiness` data, or the HTML has an iframe or Google Maps link. |
| `licensed-claim` | Text contains "licensed", "license" or "licensing". |
| `forbidden-name` | Text contains "Laredo Concrete Contractors" (any case). |
| `recording-notice-missing` / `recording-notice-after-call-button` | See below. |
| `build-validation` | The build's own `validateConfig` would reject the config. |

The template's own disclosure sentences are removed before claim rules run, so "not the contractor" cannot trip a rule.

## Call recording checks

Rule: if a page says calls are recorded or monitored (for example "calls are recorded", "this line is monitored", "call recording"), it must also carry a recording notice.

1. The notice is an element with `id="recording-notice"` or a `data-recording-notice` attribute, and its own text mentions recording.
2. It must come before the first `tel:` call link in the page, so a visitor sees it before they can tap to call.

A page that never mentions recording needs no notice. The wording of the notice is not checked and is a counsel question (README already lists call recording wording as open).

## Results for the two existing site configs

Both pass all rules (run on 2026-12-30):

```
PASS  sites/laredo-crane-rental.json
PASS  sites/tyler-septic-service.json
2 passed, 0 failed
```

## Verification run

- `npm run check` (lint, typecheck, disclosure, tests, build): lint ok, typecheck clean, 52 of 52 tests pass (the 15 new ones included), build ok.
- Clean synthetic config: exit 0. Config with "Laredo Concrete Contractors, fully licensed": exit 1 with both `[licensed-claim]` and `[forbidden-name]`. Separate failing configs for reviews, Google Business Profile and call recording each exit 1.

## Template gaps found (not fixed, per scope)

1. `src/config.js` `FORBIDDEN_CLAIMS` has no "licensed" or "license" pattern (it only blocks license numbers), so the build accepts "fully licensed". The new check catches it, but the build does not.
2. The build does not block "Laredo Concrete Contractors" or Google Business Profile wording. Only the new check does.
3. The template has no way to render a recording notice. A config that says calls are recorded can never pass the recording check until the template gains a notice block. Today that is the safe outcome.
4. The check and the build use separate rule lists. If they should share one, that is a follow-up.

## Not confirmed

- The legal flags in kynetic-brain `Lead-Sites/Lead-Sites.md` could not be read (this session has no access to that repository). The rules come from the KOS-84 text. Not confirmed against the note.
- The rules are pattern checks. They do not replace counsel review of the disclosure wording, and "licensed" will also flag a harmless sentence such as "we are not licensed".
