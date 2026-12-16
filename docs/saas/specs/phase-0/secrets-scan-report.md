# Phase 0 secrets scan report (P0-21)

Date: 2026-12-16. Read-only. No secret value appears here; entries give file, commit, line, type and a masked prefix of at most 4 characters.

## Method

- Tool: gitleaks v8 (default rules), `git --all` over every local and remote branch plus both tags.
- Scope: 1,417 commits scanned (about 161 MB), 307 remote branches, 2 tags.
- Raw output stayed in `/tmp` and was not committed. Findings were de-duplicated by file, rule and value hash.
- Extra checks: committed `.env`, `.pem`, `id_rsa`, `.p12`, `credentials.json` files (none found other than examples), and `BEGIN ... PRIVATE KEY` blocks (none found).
- Result: 74 raw hits, 38 unique. One is a likely real credential. The rest are tests, examples, IDs or placeholders.

## Needs your attention

| # | File | Commit | Line | Type | Prefix | Verdict |
|---|------|--------|------|------|--------|---------|
| 1 | `automations/retell-trade-receptionist/Retell Voice Agent - retell.json` | 16dfc7f389 (and 41c95e13 area) | 49, 55 | Cal.com live API key (41 chars) | `cal_` | Likely real. Not on `main`, but reachable from about 300 branches and the tag `archive/pre-reorg-2026-10-17`. The repo is public, so treat it as exposed. |

## Probably safe, worth a glance

| File | Commit | Line | Type | Prefix | Note |
|------|--------|------|------|--------|------|
| `providers/elevenlabs/snapshots/2026-10-19-blitz/*.json` (3 tool files, 2 agent files) | 6cac0fd80c, 8d8cd5fe30 | 23, 256 | `secret_id` | `F8s2` | ElevenLabs workspace secret reference id, not the secret value. Includes the live Alex agent snapshot. |
| `providers/elevenlabs/snapshots/2026-10-17/*.json` | 76bd6740cf | 23, 76, 269 | `secret_id` | `YCZp` | Same kind. |
| `retell/builds/kynetic-restoration/build-ids.md` | f8b68c0400 | 21, 22 | "credential:" id, 16 chars | `pPuC`, `aoIj` | Looks like n8n credential ids, not values. No-touch folder, not edited. |
| `docs/roadmap/notes/build-plan-14-...md` | f8b68c0400 | 92 | "credentials:" id, 16 chars | `MOqT` | Same. |
| `retell/builds/outbound-speed-to-lead/n8n-vapi-workflow.ts` | 5e4f65c09d | 6 | `vapiAssistantId` | `8e51` | An assistant id, not a key. |
| `docs/coordinator/free-audit-blueprint.md` | d0966e27aa | 166 | `idempotency_key` | `n8n-` | A sample value, not a secret. |

## Test fixtures and vendored examples (false positives)

- `crm/tests/integration/{auth,email-otp,staff-two-factor,admin-users}.test.ts`: test secret strings, prefix `inte`. Not real.
- `platform/seldonframe/**` (vendored third-party project, commit 48ce1b0fb7, 2026-08-24): `.env.docker.example` (`AUTH_SECRET`, `ENCRYPTION_KEY`, prefixes `463d`, `d893`), the OpenAI apps challenge token (`qcgP`), the IndexNow key (`a2b7`), unit-test fixtures (`test`, `whse`, `sk_l`, `re_t`, `re_l`, `v1.e`, `eyJh` JWT), `curl` examples with `wst_` placeholders, and three strings in `personality.ts` that are plain words. None looks like a live credential. Not confirmed by calling any service.

## Recommended follow-ups (for you to decide; nothing was rotated or changed)

1. Consider rotating the Cal.com API key in finding 1 yourself in Cal.com. It is in public git history and cannot be removed without a history rewrite, so rotation is the real fix.
2. Decide whether to delete the stale branches that carry it (about 300 branches reach it) once the repo goes private. Rewriting history is not recommended and would need your explicit yes.
3. Check that the ElevenLabs `secret_id` values are references only. Rotating them is optional.
4. Add gitleaks to `crm-ci` so new commits are scanned (separate task, not done here).
5. The Treg token is already rotated. Do not rotate it again.
6. Make the repo private as planned. Do this before sharing the link anywhere.
