# SPEC-1-10: Call recording and disclosure

```
Module: Call recording and disclosure     Spec id: SPEC-1-10
Phase: 1                                  Status: draft (BLOCKED for build until counsel answers)
PRD ids: F-75                             Known issues touched: KI-002
Depends on: DN-09 counsel                 Amends: docs/SECURITY.md 3.5
Approved by / date:
```

## 1. Purpose and non-goals
Define what a client's recorded calls must say and keep: per-state consent handling, the spoken disclosure text, the retention window, and the human review of calls that may lack disclosure. This spec writes the design and the tests; no recording is turned on for any real call until counsel answers. Non-goals: choosing the voice provider, transcription quality, Alex's script (client-owned), outbound calling by a human (Kynetic's own prospecting is human-dialed and out of scope).

## 2. Information flow
What exists [code]: `tenants.recording_disclosure` (text, set by admin `account-templates.ts`). `compliance/disclosure.ts` hashes the text into `disclosureVersion` and `disclosureHeard` checks the transcript. `calls/process.ts` `checkDisclosure` runs when a call is stored: if the call had real conversation and a transcript, `disclosureGiven=true` only when the words are found and the version matches; otherwise the call is flagged for review (`flagged`, `flag_note`), never unflagged by code; calls store `recording_key`, `recording_provider_url`, `disclosure_given`, `disclosure_version`, `cost_cents`. `compliance/state-rules.ts` lists `twoPartyRecordingStates` (CA, CT, DE, FL, IL, MD, MA, MI, MT, NV, NH, OR, PA, WA), used to mark calls for review (F-75); the disclosure is meant to play on every call. `retention/purge.ts` clears `recording_key` and provider URL after a cutoff and deletes messages after 24 months and consents after 60 months [code `retentionCutoffs`]. MCP: `get_call_recording_link`, `flag_call`, `list_flagged_calls`, `mark_flagged_call_reviewed` exist [tool list].

Findings to carry into the build: (a) the check is after the fact (transcript), it does not stop recording a call that lacks disclosure; (b) the disclosure text is on `tenants` without a version column [code comment]; (c) the retention cutoff for call recordings is set by a window not restated here, read the function before the build [K: value not read]; (d) the DN-22 decision asks for a shorter retention and delete-on-request for message bodies and recordings, which differs from the 24-month message window in code.

## 3. Data model
Migration `1118_recording_policy.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b).
`tenant_recording_policy`: `tenant_id PK`, `recording_enabled bool NOT NULL DEFAULT false`, `disclosure_text text NOT NULL`, `disclosure_version text NOT NULL` (the hash, stored), `play_disclosure_every_call bool NOT NULL DEFAULT true`, `two_party_mode text NOT NULL DEFAULT 'disclose_all'` CHECK in (disclose_all, disclose_two_party_only, no_recording_two_party), `recording_retention_days int NOT NULL DEFAULT 30` CHECK 1..365 [value pending DN-22 and counsel], `updated_by`, `updated_at`.
`tenant_recording_policy_history`: append-only copy per change (version, text, who, when), so a call can prove which words applied.
`calls.recording_basis text NULL` CHECK in (disclosed_all, two_party_disclosed, no_recording): why the recording is lawful on this call. Backfill: existing rows NULL. Rollback: drop tables and column; `tenants.recording_disclosure` remains.

## 4. Tenant isolation and RLS
Forced tenant RLS on both new tables; history INSERT-only for the app role (like `audit_log`). Test per table in `isolation.test.ts`.

## 5. API surface
Staff and client owner: `saveRecordingPolicy` (permission `calls.recording_policy`, owner and staff only) writes the policy and a history row in one transaction and emits an audit event. Reading a recording: existing signed short-lived link (`get_call_recording_link`), every open audited (O-1 viewer rule). Delete on request: `deleteCallRecording(callId)` (owner), audited, removes the object and sets `recording_key=null`.

## 6. Events and jobs
Event `calls.recording_policy_changed` v1. Retention job `retention.purge` (existing queue) reads `recording_retention_days` per tenant instead of one global window. Flagged calls notify staff (existing).

## 7. Outbound and consent
Recording applies to inbound and AI-answered calls. Outbound AI calls remain gated by `checkOutbound` (SPEC-1-AUTO) and by recording policy. The spoken disclosure is not a consent to marketing.

## 8. Flags and kill switches
`recording_enabled` per tenant default false. Environment flag `RECORDING_ENABLED` (new, default false) requires counsel sign-off recorded in `docs/known-issues.md` KI-002 before any production value true. If either is false the voice provider is configured not to record [K: provider setting, handled by the voice adapter, no live change in this spec].

## 9. Provider contract
Voice adapters (`adapters/voice/elevenlabs.ts`, `retell.ts`, `fake.ts`) expose whether a recording exists and its URL; this spec adds nothing live. The ElevenLabs agent used by Alex is never edited by this work (hard rule); disclosure text lives in the portal policy and is passed in the per-call configuration only when the agent integration supports it [K].

## 10. UI states
Settings > Calls > Recording: toggle, disclosure text editor with preview and version label, two-party mode radio, retention picker, history table. Call detail: "Recording: available / not recorded / deleted", "Disclosure: said / not found (flagged)". Flagged queue (exists). States: loading, empty, error, no permission, module off, flag off ("Recording is switched off"), phone width. Copy for disabled: "Recording is off until your account is approved for it."

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Disclosure not found in transcript | call flagged | `flag_note` | no | staff notice | review and clear |
| Policy changed mid-call | flagged with "changed since placed" [code] | | | | review |
| Recording storage down | no playback | run error | yes | | |
| Duplicate webhook | one call | unique | n/a | | |
| Retention job crash | next run clears | | yes | | |
| Tenant suspended | policy readable, recording off | | | | |
| Timezone | n/a (retention in days) | | | | |

## 12. Security and privacy
Recordings and transcripts are sensitive PII. Stored in the existing storage adapter (`adapters/storage`) under a tenant key (`tenantKey(tenantId,'calls',callId,'recording')` [code]); never public links; every open audited; deletion path above; retention per policy. Never log transcripts.

## 13. Compliance
State recording laws (two-party list in code is a conservative draft, unreviewed), federal wiretap, and any AI-call disclosure rules [K]. Enforcement point: policy gate at call configuration plus after-the-fact check. Counsel list (DN-09, KI-002): which states need consent versus notice, the exact disclosure wording, whether to refuse recording when the caller's state is unknown, retention periods, and AI-disclosure requirements. This spec is not buildable past the migration until these are answered.

## 14. Observability
Metrics: calls recorded, flagged rate, disclosure-found rate. Alert: flagged rate over 5 percent in a day. Health board tile for flagged backlog.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-10-A1 | integration | `tests/integration/calls-recording.test.ts` | with `recording_enabled=false` a call stores no recording key |
| SPEC-1-10-A2 | integration | same | transcript containing the exact words sets `disclosure_given` and the policy version |
| SPEC-1-10-A3 | integration | same | transcript without the words flags the call |
| SPEC-1-10-A4 | integration | same | changing the text writes a history row and a new version |
| SPEC-1-10-A5 | isolation | `isolation.test.ts` | tenant A cannot read B's policy, history or recording link |
| SPEC-1-10-A6 | integration | same | retention clears recordings by each tenant's own days |
| SPEC-1-10-A7 | integration | same | delete-on-request removes object and key and writes an audit row |

## 16. Acceptance
- SPEC-1-10-A1 With recording off no recording is stored.
- SPEC-1-10-A2 A call whose transcript contains the disclosure is marked disclosed with the exact policy version.
- SPEC-1-10-A3 A call without the disclosure is flagged for human review.
- SPEC-1-10-A4 Every disclosure change is kept as a dated version.
- SPEC-1-10-A5 A client cannot see another client's policy or recordings.
- SPEC-1-10-A6 Each client's recordings are cleared on that client's own retention days.
- SPEC-1-10-A7 A recording can be deleted on request and the deletion is audited.

## 17. Rollout and rollback
Migration 1118 only after counsel input on defaults; flags off; no live provider change. Rollback: flags off; drop tables and column; recordings already stored remain until purge.

## 18. Open questions
OQ-1-10-1 Counsel answers listed in section 13 (DN-09, KI-002). Blocking. OQ-1-10-2 Default recording retention (30 days proposed) and whether the 24-month message retention in `retention/purge.ts` is replaced by DN-22 (blocking for the purge change).
