# Lead-site intake and safety tests (KOS-108)

Date: 2026-12-30. Branch: `t3/lead-sites-intake-offline-tests`, created from `origin/feature/rank-and-rent-ai-stack` (`origin/work` is stale and does not contain the code under test). Only test files and this document were added. No application code, flag default or env default changed.

## What was added

| File | Kind | Covers |
|---|---|---|
| `crm/tests/helpers/no-network.ts` | helper | Fails any non-loopback `fetch`, TCP connect or DNS lookup. Loopback stays open so the local test Postgres works. |
| `crm/tests/unit/lead-sites-offline.test.ts` | unit, no DB | `intake.ts`, `config.ts`, `flows.ts`, `calls.ts`, `report.ts`, and the flag-off path of `http.ts`. Two synthetic sites (Laredo crane rental = A, Tyler septic = B) and the fake SMS, email and voice providers. |
| `crm/tests/integration/lead-sites-offline.test.ts` | integration, throwaway Postgres 16 | A valid lead for site A is stored under A only, bad input is rejected, per-site reports, and zero contact attempts with `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false`. |

## What the tests show

- A valid synthetic lead for site A creates one `webhook_events` row and one `lead_site` contact for tenant A and nothing for tenant B or the two fixture tenants.
- Invalid leads (non-object, empty name or need, short or non-phone number, unknown field, oversized need) are rejected with 400 and store nothing. A bot filling the hidden field gets a quiet 200 and stores nothing.
- Site B's origin cannot post to site A and the reverse (404).
- A tracking call is recorded for the site that owns the number and refused for the other.
- The proof report for A holds A's call and none of B's text, numbers or leads, and the reverse, in the JSON, CSV and HTML. Callers are masked and the value is labeled an estimate.
- With the flag `LEAD_SITE_INTAKE_ENABLED` off (the default) the form, preflight and call endpoints answer 503 and touch no database (the unit test passes a database that throws on any use).
- With `OUTBOUND_ENABLED=false` and `PROVIDER_MODE=stub`, after intake, calls, setup of all four flows on both sites and the reports: fake SMS `sent`, fake email `sent` and fake voice `calls` counters are all 0, and there are 0 outbound `messages` and 0 outbound `calls` rows. A direct `sendSms` and `sendEmailToContact` attempt to the lead returns `blocked` and the counters stay 0.
- `PROVIDER_MODE=stub` with `OUTBOUND_ENABLED=true` is refused by env parsing.
- No unmocked network call was attempted in either file (`guard.attempts` is empty). The guard was checked to throw on a real `fetch`.

## Commands and results

Postgres 16 was started locally for the integration run (`TEST_DATABASE_ADMIN_URL=postgres://postgres:pw@localhost:5432/postgres`, a throwaway local password, not a secret).

| Command (from `crm/`) | Result |
|---|---|
| `bunx vitest run tests/unit/lead-sites-offline.test.ts` | 33 passed |
| `bunx vitest run --config vitest.integration.config.ts tests/integration/lead-sites-offline.test.ts` | 11 passed |
| `bunx vitest run tests/unit/lead-sites.test.ts tests/unit/lead-sites-offline.test.ts` | 72 passed (39 existing + 33 new) |
| `bunx vitest run --config vitest.integration.config.ts tests/integration/lead-sites.test.ts tests/integration/lead-sites-offline.test.ts` | 32 passed (21 existing + 11 new) |
| `bunx vitest run` (whole unit suite) | 205 files, 1420 tests passed |
| `bunx tsc --noEmit` | clean |
| `bunx prettier --check` on the three new files | clean |
| `bunx oxlint` on the three new files | 0 errors, 4 `consistent-function-scoping` warnings (style only) |

The known `ai_daily_cap` failure did not occur in these runs.

## Defects found

None in application code. Observations, not fixed:

1. `handleSiteForm` answers 200 for a honeypot hit and 400 for other bad input, by design, so a bot learns nothing. The test accepts both and requires 400 for non-bot input.
2. The form handler stores a `webhook_events` row; the contact is only created when the lead worker processes it. The integration test calls `processLead` directly to avoid running the worker. The worker path itself is not exercised here.
3. Sending is not driven end to end by the speed-to-lead recipe in these tests (no worker running). The gate is checked by calling `sendSms` and `sendEmailToContact` directly, and by the counters after everything else.

## Not covered

Real Twilio, ElevenLabs or Resend parsers and any live provider. The running worker. Anything with `OUTBOUND_ENABLED=true`.
