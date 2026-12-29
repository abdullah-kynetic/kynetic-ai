# Secret scan and provider-flag audit (KOS-15)

Date: 2026-12-29. Report only; nothing was changed, rotated or deployed.
Base: `origin/main` at `7c9c531` (3,891 tracked files). The branch `t3/secret-flag-audit` was cut from `origin/main` because `origin/work` is stale (Nov 18, 2026; `origin/main` is 1,153 commits ahead).

## Verdict

- **No real secret found.** Every hit is a test fixture, a guard pattern, a placeholder, a public identifier or a sample URL.
- **Flag defaults need a decision.** `PROVIDER_MODE` defaults to `live` in code and in two env templates. `OUTBOUND_ENABLED` defaults to `false` everywhere it has a default. Details below.

## Scan tool and scope

- Tools: `detect-secrets` (free, local, `scan --all-files`, installed by pip for this run) and a regex `git grep` sweep. gitleaks and trufflehog are not installed here, so they were not run.
- Scope: all 3,891 files tracked on `origin/main`, excluding lockfiles and binaries. Pattern sweep covered OpenAI/OpenRouter, AWS, GitHub, Slack, Google, Stripe (live/restricted/webhook), SendGrid, Twilio, Resend, private-key blocks, JWTs and `key/secret/token/password = long-string`.
- Not covered: full git history (only a check that no `.env` or key file was ever added, which found none), untracked files, the VPS, n8n live credentials, and verification that any string is live.
- All values are redacted; only file:line and type are listed.

## Findings

detect-secrets raised 225 candidates; all were reviewed by category. The regex sweep raised 23 lines.

| Location | Type | Assessment |
|---|---|---|
| `crm/tests/**` (about 110 files, e.g. `crm/tests/unit/storage/r2.test.ts:18`, `crm/tests/unit/auth-session.test.ts:13`, `crm/tests/integration/n8n-events-m7.test.ts:35`) | possible secret/AWS key (redacted) | Test fixtures with obvious dummy values. Not real. |
| `crm/tests/guards/guards.test.ts:100`, `crm/tests/guards/lib.ts:108`, `crm/tests/unit/money/platform-provider.test.ts:32`, `crm/tests/unit/secrets-crypto.test.ts:26`, `crm/tests/integration/money/kynetic-billing.test.ts:239`, `crm/tests/unit/money/billing-state.test.ts:95`, `scripts/checks/checks.py:107` | Stripe live-key prefix | Deliberate planted strings and scanner patterns that test the live-key refusal. Not real. |
| `docs/saas/specs/phase-3/SPEC-3-02-kynetic-billing.md:77`, `docs/saas/specs/phase-3/BUILD-NOTES.md:31` | Stripe key prefix | Prose naming the prefix. No value. |
| `.github/workflows/crm-ci.yml:31,56,65`, `.github/workflows/oracle-runner-test.yml:26,47,56`, `crm/deploy/db/tests/bootstrap-roles.sh:20`, `crm/playwright.config.ts:23,28`, `crm/scripts/verify.sh:24`, `.claude/skills/phase1-eval/SKILL.md:11` | database URL with password | Throwaway CI/local Postgres credentials (`postgres:postgres`, `test:test`, `synthetic`) on localhost. Not real. |
| `crm/src/server/data-viewer/registry.ts:44`, `crm/src/server/external-calendar/index.ts:24`, `crm/src/server/reviews/feed.ts:47-48`, `tools/CONTEXT.md:10`, `docs/ARCHITECTURE.md:349` | keyword | Variable names or prose only (env var names, no values). |
| `crm/src/server/branding/logo.ts:19`, `crm/src/server/pages/assets.ts:30`, `scripts/verify-deploy.sh:25,33`, `scripts/deploy/test_verify_deploy.py:11`, `crm/tests/unit/gate-version.test.ts:11` | hex/base64 string | Image magic bytes, commit SHAs and test hashes. Not secrets. |
| `n8n/workflows/**` (about 25 lines, e.g. `n8n/workflows/active/great-clips-ai-receptionist__F2zM6M7bCqLZnfP3.json:522`) | base64 string | Google Drive/Sheets document or folder IDs from exported workflows (the URLs sit beside them, e.g. `n8n/workflows/active/demo-hvac-receptionist-riley__MFbTct3TItnZHzhJ.json:255`). Resource IDs, not credentials. They do expose document IDs in a public repo. See the note below. |
| `archive/dev-retired/docs-codex/*.json` (about 14 lines, e.g. `vps-evidence.json:6`) | hex string | Commit SHAs and resource ids. Not secrets. |
| `docs/roadmap/archive-trimmed/ref-*.md` (3 lines), `.agents/skills/ui-ux-pro-max/data/**` | base64/hex string | Sheet IDs and catalog hashes. Not secrets. |

No `.env`, `.pem`, `.key`, `.p12` or `id_rsa` file is tracked, and none was ever added in history.

Real secrets found: **none**. No rotation is recommended. If Abdullah wants belt-and-braces anyway, that is a decision for him; nothing was rotated.

Housekeeping note (not a secret): the repo is public by choice, and the n8n exports contain Google document and folder IDs. Those only matter if the documents are shared by link. Unconfirmed; the sharing settings were not checked (no live lookups).

## Provider flag defaults

| Flag | Where | Default |
|---|---|---|
| `OUTBOUND_ENABLED` | `crm/src/server/env.ts:34` | `false` (`booleanString.default(false)`) |
| `PROVIDER_MODE` | `crm/src/server/env.ts:162` | **`live`** (`z.enum(['live','stub']).default('live')`) |
| `OUTBOUND_ENABLED` | `crm/deploy/env.example:21` | `false` |
| `PROVIDER_MODE` | `crm/deploy/env.example:22` | **`live`** |
| `OUTBOUND_ENABLED` | `crm/.env.dev.example:13` | empty (comment at line 3 says set `PROVIDER_MODE` to `stub` and outbound to `false` for dev) |
| `PROVIDER_MODE` | `crm/.env.dev.example:12` | empty |
| both flags | `.env.example` (repo root) | not present |
| `OUTBOUND_ENABLED` | `crm/deploy/compose.yml:15`, `crm/deploy/prod/compose.yml:24` | `${OUTBOUND_ENABLED:-false}` |
| `PROVIDER_MODE` | `crm/deploy/prod/compose.yml:27` | `${PROVIDER_MODE:-live}` |
| both flags | `crm/deploy/dev/compose.yml:14-15`, `crm/deploy/preview/compose.yml:15-16` | `stub` and `'false'` |

Related guard: `crm/src/server/env.ts:226-228` rejects `PROVIDER_MODE=stub` combined with `OUTBOUND_ENABLED=true`. There is no guard the other way, so `live` with `OUTBOUND_ENABLED=false` is accepted, and outbound stays off only because of that second flag.

## Recommendations (none applied)

1. **`PROVIDER_MODE` defaults to `live` in code, `crm/deploy/env.example` and prod compose.** A missing variable therefore selects live providers. Sends remain blocked by `OUTBOUND_ENABLED=false`, but other live provider calls (for example LLM, per `env.ts:237`) are not covered by that flag. Recommend defaulting to `stub` and requiring an explicit `live` in the production env. This changes code and a deploy template, so it needs Abdullah's yes.
2. `crm/.env.dev.example:12-13` are blank. Recommend `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` in the template so a copy cannot start empty.
3. Add gitleaks (or detect-secrets with a baseline) to CI so this scan repeats. Fixtures would need an allowlist.

## Acceptance checks

- Report exists and contains no secret values: checked below by pattern grep and by eye.
- Flag defaults quoted with file:line: see the table above, taken from the files at `7c9c531`.
