# Demo real-name check for PR #389 (KOS-86)

Date: 2026-12-30. Branch `t3/demo-real-name-check`, from `origin/gtm/sample-remodeler-demo` (ee1b59d). The demo itself was not changed.
Tool: `tools/demo-real-name-check/check.py` (offline, Python stdlib). Run: `python3 tools/demo-real-name-check/check.py [--denylist FILE] <files>`.
Scope: the 37 files from `git diff --name-only origin/main...HEAD` (excluding the new tool).

## Name scan is INCOMPLETE
No denylist of real businesses was available. kynetic-brain is not reachable from this session (GitHub access denied, GBrain sign-in refused). Nothing was scanned for real business or person names by list. Abdullah must run the name scan locally with his private list:
`python3 tools/demo-real-name-check/check.py --denylist <private-list.txt> $(git diff --name-only origin/main...HEAD)`

## Findings from the contact-detail scan (16)
| File:line | Kind | Status | Reason |
|---|---|---|---|
| crm/tests/e2e/server.ts:160 | external-url `pay.example.test` | allowed | `.test` is reserved, cannot resolve. E2E fixture. |
| crm/tests/e2e/server.ts:218,219,236,253,282,299,300 | email `@example.test` | allowed | Reserved `.test` TLD, E2E fixtures (lines 218/219 duplicate-a, 236 owner, 253 sample-owner, 282 manny, 299/300 VA). Not demo content shown to users. |
| crm/tests/integration/sample-remodeling-seed.test.ts:173 | `p@portal.kyneticai.com` | allowed | Part of a DB URL (`user:p@host`) used to test that the seeder refuses a production host. Not an email address. |
| crm/tests/unit/sample-remodeling-demo.test.ts:64,65,71,72,73,75 | `p@host` | allowed | Same: DB URL strings for the production-host guard test. |
| docs/BUILD-CHECKLIST.md:12 | email `abdullah@kyneticai.com` | allowed | Abdullah's own address (git identity note), not a customer. |

Suspected: none. Unclear: none from the automated scan.

## Manual inspection (confirmed by reading)
- Contacts are generated as a first name plus a last initial (`sample-remodeling.ts`, `nextName`), hero people (e.g. Priya, Marcus, Dana R., Kevin L.) and filler first names such as Alex, Blair, Casey. Not identifying. Allowed.
- Emails are `<key>@example.com`. Phones are built as `+1<area>555<0100+n>` in code, so the regex cannot see them; the existing unit test SPEC-DEMO-A5 asserts `^\+1[2-9]\d\d555(01\d\d)$`. Allowed, but I did not re-run that jest test here.
- Tenant names are "Sample Remodeling Co." and "(before)"; the audit board is "Remodeler X"; audit text says "Nothing here can identify the business". Review link is `https://example.com/review`. Allowed.
- Unclear, for Abdullah: the first-name pool and the hero first names could coincide with real people, but without a last name that is not a finding. The G3/G5 audit gap texts describe a real-looking public audit (a reviewer account, "fewer than 15 Google reviews"); the text names no business. Unclear whether it was derived from a real prospect: only Abdullah can say.

## Does the banner mark the demo as sample data?
Confirmed yes, by reading the code. `crm/src/components/demo/demo-banner.tsx` renders `BANNER_TEXT` = "Sample data. Demo only. Sending is off." with `role='status'` and `data-testid='demo-banner'`, never hidden. It is mounted in `crm/src/app/dashboard/layout.tsx:140` (when `demo`) and `crm/src/app/book/[tenantSlug]/page-view.tsx:30` (sample slugs only). Not verified by running the app or the e2e test.
No database marker is added by this work (only files under `tools/` and `docs/reviews/`).

## Acceptance checks
See the KOS-86 report in the thread for the command output.

## Update 2026-12-29 (after Abdullah's private-list scan)
The private-list scan found no full prospect or owner names. Two fixes followed: G3 and G5 gap texts rewritten with invented details and numbers (60 sample reviews, three-week bid), and the A13 test names replaced with `Example ...` placeholders. The unclear G3/G5 item above is resolved. Unit tests: 33 passed (sample-remodeling-demo and -content).
