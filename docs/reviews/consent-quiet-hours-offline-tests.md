# Consent and quiet-hours offline tests (KOS-120)

Date: 2026-12-30. Branch: `t3/consent-quiet-hours-offline-tests`, created from `origin/main` (the stale `origin/work` was not used). Only tests, a test helper and this doc changed. No application code, flags or defaults changed (`PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false` untouched).

## What was added

- `crm/tests/helpers/fake-consent-tx.ts`: in-memory fake of the drizzle transaction plus synthetic contact and consent builders (phones in the reserved `+120255501xx` range, `example.invalid` URLs).
- `crm/tests/unit/consent-offline.test.ts`: 41 tests.
  - `consent/can-contact.ts` and `consent/quiet-hours.ts`: fixed-clock allow at 10:00 local, block in quiet hours with `retryAt`, 08:00 and 21:00 boundaries, no consent, missing contact, revoked grant, self opt-out vs staff opt-out, same-timestamp precedence (dnc, then opt-out, then grant), newer grant after older opt-out, `doNotCallAt`, DNC on a secondary phone, per-channel behaviour (email ignores quiet hours and phone DNC), state and tenant windows (stricter wins), audit row contents, `audit: false` and read-only contexts.
  - Time zones and DST: spring forward and fall back in New York (2026-03-08, 2026-11-01), repeated 01:xx hour, Arizona (no DST), skipped wall-clock start, contact zone beats tenant zone, fallback to tenant zone when the contact zone is missing or invalid, `unknown_timezone` when neither is usable.
  - `consent/evidence.ts`: evidence build, UTC and local time, stored vs computed wording hash, revocation, UTC fallback, NOT_FOUND for bad id or missing row with no audit row, offline PDF render.
  - `imports/consent-guard.ts`: `suppressedContactIds`, `dncPhones`, `consentRefused` (opt-out, DNC, `doNotCallAt`, clean cases, empty input).
- Network guard: `fetch` is stubbed to throw in every test, and each test asserts it was never called.

## Commands and results

Run from `crm/` (after `bun install --frozen-lockfile`):

| Command | Result |
|---|---|
| `npx vitest run tests/unit/consent-offline.test.ts` | 1 file, 41 passed |
| `npx vitest run tests/unit/consent-offline.test.ts tests/unit/quiet-hours.test.ts tests/unit/quiet-hours-dst.test.ts tests/unit/consent-flag.test.ts tests/unit/contact-consent-status.test.ts` | 5 files, 105 passed |
| `npx tsc --noEmit -p .` (filtered to the new files) | no errors in the new files |

Not run: `tests/integration/consent.test.ts` (needs a local Postgres), `bun run verify`, ESLint (no `eslint.config.*` found in `crm/`; Prettier was applied to the new files).

## Limits of the fake storage

The fake returns the rows a test loads and ignores `where` and `orderBy`. It therefore proves the decision logic, not the SQL filtering, ordering or RLS. Those stay covered only by the Postgres integration test. `exportConsentEvidence` and `withTenant` need a real database session and are not unit-tested here. Network blocking covers `fetch` only, not raw sockets.

## Defects and observations (no application code changed)

1. **Skipped wall-clock window start opens 30 minutes later than the first valid instant.** With a window start of 02:30 on the spring-forward day, `checkWindow` returns 07:30Z (03:30 EDT), not 07:00Z (03:00 EDT). This matches the existing `quiet-hours.test.ts` intent and is conservative (later, never earlier). The default 08:00 window is not affected. Low severity, informational.
2. **Import guard and `canContact` disagree on old opt-outs.** `suppressedContactIds` blocks anyone who ever had an `opt_out` or `dnc` row, even if a newer grant exists. `canContact` lets the newest row decide, so a newer grant re-allows contact. The guard is the stricter one, which fits KI-036 ("the opt-out is the person's own word"), but a re-consented contact can be refused on import while still contactable. Needs a decision from Abdullah, not a code change here. Verified by reading the code, not by a test, because the fake cannot exercise the SQL.
3. **Same-timestamp grouping in `canContact` compares `capturedAt` with `===`.** It works when all rows come from Postgres in one format; two representations of the same instant would split the group and let a grant outrank an opt-out. Not reproducible with real data today. Informational.

No test failures were left undocumented; two initial failures were wrong test expectations (item 1, and PDF text being hex-encoded) and were corrected.
