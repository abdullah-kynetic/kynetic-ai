# Message rules compliance tests (KOS-85)

Status: tests only, branch `t3/message-rules-compliance-tests`, branched from `origin/feature/message-rules-flows` (origin/work is stale and does not contain the code under test). Not merged, not deployed. No flag default and no wording was changed. `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` are untouched; tests that need the flag on set it for the test process only and reset it afterward.

Test file: `crm/tests/integration/message-rules-compliance.test.ts` (28 tests). It adds to, and does not replace, `message-rules.test.ts` (unit and integration) from the flows branch. All leads are synthetic ("Test Lead A", "Test Lead STOP", numbers in a 555 range) and every provider is the in-memory fake.

Tests labelled CHARACTERIZATION record what the code does today for rules that are not decided. They are not a statement that the behavior is right.

## What is checked

| Done-means check | Result |
|---|---|
| Outbound disabled means nothing is sent | Pass for missed-call text, Speed to Lead automation step, quote follow-up step, review request and referral request. Review and referral requests stay queued (held). |
| A lead marked STOP receives nothing (outbound on) | Pass for missed-call text, Speed to Lead step, quote follow-up step, review request and referral request (the queued ones are cancelled). Control leads without STOP do send, so the zeros are not vacuous. |
| Reactivation without prior consent is blocked | Pass. An imported contact with no consent and one who sent STOP: requested 2, enrolled 0, blocked 2, no runs created, zero sends. |
| Review requests go to every synthetic customer without gating | Pass. Five customers (including a landline, an unknown line, a null line, and one with a negative note) all queued and sent; every link is unique; no gating words; the review code has no rating or sentiment read. |
| Fake providers show zero sends across blocked cases | Pass. The shared blocked SMS and email fakes recorded 0 sends across every blocked case in the file. |

## phone_line_type behavior table

Observed for synthetic lead "Test Lead A" with consent on file, gate and flags on, unless noted.

| phone_line_type | Missed-call text (Speed to Lead) | Speed to Lead step / quote follow-up step | Review request | Referral request | Reactivation |
|---|---|---|---|---|---|
| mobile | Scheduled | Sent | Sent | n/a (not line-dependent) | Enrolled |
| voip | Scheduled | Sent | Sent | n/a | Enrolled |
| landline | Skipped, reason `landline`, not flagged. Zero sends | Sent | Sent | Queued and sent | Enrolled |
| unknown | Skipped, reason `line_type_unknown`, flagged for a person | Sent | Sent | n/a | Enrolled |
| null (never looked up) | Same as unknown | Sent | Sent | n/a | Enrolled |

"n/a" means the combination was not run separately because the code never reads the line type in that flow; the landline row proves it.
A lead marked opted out produced zero fake sends in every flow.

## Questions for Abdullah (yes or no)

1. Line type is only enforced by the missed-call text. A landline lead still gets Speed to Lead steps, quote follow-ups, review asks, referral asks and reactivation texts. Should landlines (and unknown) be blocked in all SMS flows? **Yes (recommended)** / No.
2. The review text that is actually sent ("...would you leave us a review? <link>") is not the draft `REVIEW_ASK_DRAFT_TEMPLATE` and has no "Reply STOP to opt out" line, although the README says the draft is the default. Should the sender use the draft wording with the STOP line? **Yes (recommended)** / No. (I did not change any wording.)
3. A missed call from a caller who already sent STOP is still planned as "scheduled" and only blocked when it is about to send (zero sends either way). Should it be skipped at planning, with reason `unwanted_caller`? **Yes (recommended)** / No.
4. STOP revokes SMS only. After an SMS STOP a customer still gets review asks by email, and a new referral ask is queued on the email channel. Is that wanted, or should STOP also pause email asks? **Pause email too (recommended)** / Keep channel-scoped.
5. Reactivation enrolls a landline with consent. Same question as 1, applied to reactivation. Covered by answer 1.
6. Only step 1 of the quote follow-up draft carries "Reply STOP". Is that enough, or should every text carry it? **Every text (recommended)** / Step 1 only.
7. VoIP is treated as textable (open item 2 in `docs/message-rules/README.md`). Keep? **Keep (recommended)** / Treat as unknown.

Carried over from the flows branch README and not re-tested: nothing fills `phone_line_type` yet (so every missed call is currently "unknown" and skipped), and no review follow-up sender exists.

## Commands run and results

From `crm/`, local throwaway Postgres 16 (`TEST_DATABASE_ADMIN_URL`):

- `bun run test:integration` on `message-rules-compliance`, `message-rules`, `p3-review-requests`, `referral-requests`, `t1d-messaging-autonomy`, `review-auto`, `automation-retries-m7`: 7 files passed, 105 tests passed.
- `bun run test tests/unit/message-rules.test.ts`: 26 passed.
- The known `ai_daily_cap` failure did not occur in these files.

Test-harness note: `getEnv()` caches its first parse, so a test that changes `OUTBOUND_ENABLED` must call `resetEnvCacheForTests()`; the new tests do. An earlier draft that did not was silently testing with the flag off.
