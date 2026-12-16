# Phase 1 open questions (from the specs)

Blocking means the spec cannot be approved or built past that point. "Go-live" means real sending, which already waits for counsel (DN-09) and a per-client yes.

| Id | Question | Who | Blocks |
|---|---|---|---|
| OQ-1-01-1 | Expose subaccount provisioning through MCP? Recommended no for now | Abdullah | nothing |
| (SPEC-1-01) | Twilio subaccount cost and lead times, API field names | thread check of current Twilio docs | the smoke test |
| OQ-1-02-1 | One sending number per tenant or several | Abdullah | nothing (default one) |
| OQ-1-02-2 | Who owns a number when a client leaves | Abdullah, counsel | offboarding wording |
| OQ-1-03-1 | Standard brand or sole proprietor for small clients | Twilio docs, Abdullah | real submission |
| OQ-1-03-2 | Who signs carrier authorization for a client | counsel (DN-09) | real submission |
| OQ-1-04-1 | Where per-tenant webhook token verification runs (security-definer function vs worker) | Abdullah | SPEC-1-04 A5 build |
| OQ-1-04-2 | Store inbound for tenants with messaging modules off (default yes) | Abdullah | nothing |
| OQ-1-05-1 | Failure-rate alert threshold | Abdullah | nothing |
| OQ-1-05-2 | Does Twilio send final price in the callback or only on fetch | smoke test | nothing |
| OQ-1-06-1 | Counsel: START restoring consent without fresh written opt-in | counsel (DN-09) | go-live |
| OQ-1-06-2 | DNC scope across calls and texts for unknown senders | counsel | go-live |
| OQ-1-06-3 | Send our own STOP confirmation or rely on Twilio's | smoke test | nothing |
| OQ-1-07-1 | MMS: store inbound media, where, scan | Abdullah | media only |
| OQ-1-07-2 | Counsel: replies inside an inbound conversation without prior written consent | counsel | go-live of such replies |
| OQ-1-08-1 | Counsel: lawful basis to text a caller without consent | counsel (DN-09, KI-002) | go-live |
| OQ-1-08-2 | Default window (240 min) and delay (60 s) | Abdullah | nothing |
| OQ-1-09-1 | Counsel: full state table and timezone source | counsel | go-live |
| OQ-1-09-2 | Held-send expiry (24 hours proposed) | Abdullah | nothing |
| OQ-1-10-1 | Counsel: recording consent by state, disclosure wording, AI disclosure, unknown-state handling | counsel (DN-09, KI-002) | SPEC-1-10 build |
| OQ-1-10-2 | Recording retention default (30 days proposed) and the 24-month message retention in code vs DN-22 | Abdullah | retention change |
| OQ-1-11-1 | Default monthly cap for a new tenant | Abdullah | onboarding default |
| OQ-1-11-2 | Fail closed on cost query timeout (spec says closed) | Abdullah | nothing |
| OQ-1-AUTO-1 | Attempt caps (2 texts and 1 call per day, 4 and 3 per week, 25 contacts per day proposed) | Abdullah | nothing |
| OQ-1-AUTO-2 | Counsel: AI disclosure, inquiry-based consent | counsel | go-live |
| OQ-1-AUTO-3 | Does `contacts.source` already hold lead origin | build-time code check | nothing |
| OQ-O1-1 | Failed-run detail 90 days vs accepted 30 days | Abdullah | nothing |
| OQ-O1-2 | Platform read policy and `app_role()` names | build-time code check | nothing |
| OQ-O1-3 | Search-hash key storage | Abdullah | search by phone or email |
| OQ-O2-1 | Existing indexes on audit_log and activities | build-time code check | nothing |
| OQ-O2-2 | Deal and appointment history in same tab now or later | Abdullah | nothing |

Contradictions with DECISIONS-NEEDED.md: none found. One deviation from PHASE-1-MESSAGING.md: SPEC-1-02 extends `phone_numbers` instead of adding `tenant_numbers`; SPEC-1-07 adds no `message_attachments` or `conversations` table. Both are called out in the specs.
