# Review of PR #389: Sample remodeler demo (KOS-211)

Date: 2026-12-30. Reviewer branch `t3/review-pr-389`, from `origin/main` 328852b (PR #455 merged).
PR: https://github.com/abdullah-kynetic/kynetic-ai/pull/389, `gtm/sample-remodeler-demo`, open, not draft, GitHub mergeable state `clean`.
**Reviewed head SHA: `ee1b59d43f5bba3917fe5e3159bd102078b0cbdf`** (37 files, +3457 -84). The PR was not changed and not merged.

## Recommendation: ready for Abdullah's decision
No blocking finding. Two medium and four low findings below, none needs to hold the merge. The PR head is 2 commits behind main. `git merge-tree` of main and the PR head reports no conflict (exit 0). Main moved only in `crm/tests/integration/gate-matrix.test.ts`, which this PR does not touch. Merge, and any deploy, still need Abdullah's explicit yes.

## Scope
Full diff read from `git diff 7c9c531..ee1b59d` (merge base 7c9c531; histories are related, so no GitHub-only diff was needed). Read in full: all `crm/src/app/dashboard/demo/*`, `_lib/context.ts`, `actions.ts`, the booking page change, `layout.tsx`, `page.tsx`, reviews and messages views, `server/demo/views.ts`, `sample-remodeling-seed.ts` (guard, seed, removal entry points), the guard in `sample-remodeling.ts`, `shell/context.ts`, package scripts. Skimmed: the content file, the spec, e2e fixtures (not run).

## Previously reported (not new)
- KOS-86 (`t3/demo-real-name-check`, `docs/reviews/demo-real-name-check.md`): contact-detail scan found 16 items, all allowed (`.test` fixtures, `p@host` DB-URL strings in guard tests, Abdullah's own email in BUILD-CHECKLIST). G3/G5 audit text and A13 test names were rewritten after Abdullah's private-list scan found no full prospect or owner names. I reproduced the same 16 scan items on this head; nothing new.
- Portal PR packet (`t3/portal-pr-review-packet`, #389 section): "A13 name check not run; seed CLIs refuse non-local DBs; Not sent badge". Consistent with what I found.
- KOS-117: no t3 branch or file for it was found in this repo; not confirmed.
- Known and unrelated: forms-submit SPEC-5-03-A10 fails on main (PR body); not in this PR.

## Check: sample data only, no real business names, sends nothing
| Question | Result | Evidence |
|---|---|---|
| Sample data only | Yes | Tenants `sample-remodeling` and `sample-remodeling-before`, names "Sample Remodeling Co." and "Remodeler X". Contacts are first name plus initial, `@example.com`, phones `+1<area>555 01xx` (`simulateFormLead`: `+1312555` + 0150..0199). Review link `https://example.com/review`. |
| No real business names | Yes by scan and reading; list-based check done by Abdullah | Offline scan (KOS-86 tool, stdlib Python) over the 37 changed files gave 16 findings, all fixtures. Abdullah's private-list scan on 12-29 found none. I had no denylist, so I did not re-run a name-list scan. |
| Sends nothing in the demo path | Yes, with the caveats in F1 and F2 | `simulateFormLead` calls the gate with `outboundEnabled: false` hard-coded (`views.ts:299`) and only inserts a `queued` message row; there is no provider call in the demo files. Seed and CLI refuse unless `PROVIDER_MODE=stub` and ten send flags are off (`SEND_FLAGS`). Seeded follow-up runs have no job (`sample-remodeling-seed.ts:398`). Launch button is `disabled`. Banner "Sample data. Demo only. Sending is off." on every dashboard page and the sample booking page. |

## Findings (new)
| # | File:line | Severity | Evidence | Suggested fix |
|---|---|---|---|---|
| F1 | `crm/src/server/demo/sample-remodeling-seed.ts:416-420` and `crm/src/server/reviews/send.ts:222-236` | Medium | The seed inserts `review_requests` with `status='queued'` for contacts that have express-written consent. `sweepQueuedReviewRequests` selects every queued row of a tenant and checks only the global `REVIEW_REQUESTS_ENABLED` flag, not whether the tenant is a sample tenant. It is called from `dashboard/reviews/actions.ts:53`. The seed guard checks the flags only at seed time. If a staging database that holds the sample tenants later runs with that flag on, the sweep would enqueue sends for the 555 numbers. The reviews page only shows a "Not sent" badge; the stored status is still `queued`. | Add a runtime exclusion for sample tenants in the sweep and in `checkOutbound` (one function, one test), or seed the review rows with a status the sweep ignores. |
| F2 | `crm/src/server/demo/views.ts:301-322` | Medium | `simulateFormLead` writes the drafted message as `status:'queued'` regardless of the gate decision (`denied`). The message log shows "Not sent" only because of a UI override (`message-log-table.tsx`). Anything that later processes queued outbound messages for that tenant would treat it as sendable. Today I found no such sweeper in the demo path, but the safety rests on UI wording. It also creates an `express_written` consent row with source `sample_data` for each simulated lead. | When the gate denies, store a non-sendable status (or an explicit `held`) so the stored data matches the label. |
| F3 | `crm/src/server/demo/sample-remodeling.ts:62-63` | Low | The seed target guard is an allow-list, good. But `SAFE_WORDS` passes any host or db name containing a standalone `dev`, `test`, `demo`, `stage`, `staging` or `sandbox` word, and the production check is only the words `prod`, `kyneticai`, `portal.`. A production database addressed by IP with a db name like `app_test` would pass. I tested: production host refused, `PROVIDER_MODE=live` refused, `OUTBOUND_ENABLED=true` refused, `NODE_ENV=production` refused, unknown host `db.example.org` refused. | Also require an explicit `DEMO_SEED_ALLOW_HOST` or refuse IP-literal hosts that are not loopback. Optional. |
| F4 | `crm/src/app/dashboard/demo/actions.ts:15-21` | Low | `simulateLeadAction` does not check `ctx.readOnly` itself (`stopQuoteFollowUp` does, `views.ts:125`). A view-as session sets `app.read_only` so the database should reject the insert (set in `tenancy/set-context.ts`), but I did not test it. The result would be a server error instead of a clean refusal. | Add the same `readOnly` guard and one test. |
| F5 | `crm/src/app/dashboard/demo/actions.ts:20` | Low | `seq: Date.now() % 100` gives repeat first names and the same `simulated-N@example.com` for two leads inside the same 100 ms cycle. Contacts also get a timestamped `externalId`, so tests pass, but demo data can show two near-identical contacts. | Use a counter or random value. Cosmetic. |
| F6 | `crm/src/app/dashboard/page.tsx` (guarantee card block) | Info | The Booking guarantee card is hidden on sample tenants only. Abdullah decided this on 12-23; removal for everyone is his call. | None. |

## Offline test commands and results
All run in a detached temporary worktree at the PR head (removed afterwards), `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`, a throwaway local Postgres 16 in `/tmp` bound to localhost (deleted afterwards), synthetic data, no provider keys.
| Command (in `crm/`) | Result |
|---|---|
| `bun install --frozen-lockfile` | 388 packages installed |
| `bunx vitest run tests/unit/sample-remodeling-demo.test.ts tests/unit/sample-remodeling-content.test.ts` | 2 files, 33 tests passed |
| `bunx vitest run --config vitest.integration.config.ts tests/integration/sample-remodeling` | 3 files, 27 tests passed |
| `bunx vitest run` (whole unit suite) | 1381 tests passed |
| `bunx tsc --noEmit` | no errors |
| `bunx oxlint src/server/demo src/app/dashboard/demo src/components/demo` | no warnings printed |
| Seed CLI guard, five environments (production host, `PROVIDER_MODE=live`, `OUTBOUND_ENABLED=true`, `NODE_ENV=production`, unknown host) | all refused with the expected message |
| KOS-86 name/contact scanner over the 37 files | 16 findings, all allowed fixtures |
| `git merge-tree --write-tree origin/main <PR head>` | exit 0, no conflict |

## Unverified
- Playwright e2e (`tests/e2e/sample-demo.spec.ts` and the two edited admin specs): not run; needs `bun run build` and a browser.
- Whole integration suite, `bun run verify`, and the build: not run. Only the three sample-remodeling integration files ran.
- The demo screens were not opened in a browser, so the banner, badges and layout are confirmed by reading code only.
- The seed itself was not applied to a migrated database here; seed behaviour is covered only by the integration tests above.
- A name check against a real-business list: not possible here. Abdullah ran his private list on 12-29; I could not see the result beyond the KOS-86 note.
- View-as read-only behavior (F4) and the sweeper behavior (F1, F2) were read, not exercised.
- GitHub CI status was not re-queried; the portal PR packet reported green.

## Needs Abdullah's yes
- Merging PR #389 (not done). Any deploy or seeding of staging (not done).
- Question: merge #389 as is and handle F1 and F2 in a follow-up PR? Yes (recommended) / No, fix F1 and F2 first.
