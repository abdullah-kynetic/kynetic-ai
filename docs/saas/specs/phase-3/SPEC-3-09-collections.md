# SPEC-3-09: Collections

```
Module: Collections                    Spec id: SPEC-3-09
Phase: 3                               Status: draft
PRD ids: none yet                      Known issues touched: none
Depends on: SPEC-3-05, SPEC-3-01       Amends: NICHE-SYSTEMS-SPEC S17
Approved by / date:
```

Shared conventions: `INDEX.md`.

## 1. Purpose and non-goals

Help a client get overdue invoices paid: a sequence of reminders to the customer, where the **first** reminder may be automatic (opt-in) and **every later reminder, and any escalation, is drafted by the portal and held for the owner's approval**. Non-goals: no automatic contact beyond the first reminder; no threats, no mention of liens, credit reporting or legal action in any generated text; no third-party debt collection (Kynetic collects nothing and sends nothing on its own behalf, only the client's own reminders to the client's own customers); no phone calls by AI (DN-13 keeps outbound calling off); no Kynetic-to-client dunning (SPEC-3-02 handles that internally, admin only); no payment plans in v1.

## 2. Information flow

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Invoice becomes overdue | daily job | `collection_cases` | none | module `collections` | `collections.case_opened` |
| First reminder | worker, only if `first_reminder_auto` on | `collection_actions(sent)` | email or SMS through gate | gate, `COLLECTIONS_SEND_ENABLED` | `collections.reminder_sent` |
| Later reminders drafted | worker | `collection_actions(pending_approval)` | none | none | `collections.reminder_drafted` |
| Owner approves, edits or skips | client owner click | `collection_actions` | gate on send | gate | `collections.reminder_approved|skipped` |
| Payment arrives | SPEC-3-01 | `collection_cases(closed)` | | | `collections.case_closed` |
| Owner pauses or disputes | owner | case status | | | `collections.case_paused` |

## 3. Data model

Migration `1168_collections.sql`.

`collection_policies` (per tenant): `tenant_id pk`; `first_reminder_auto boolean not null default false`; `first_reminder_after_days int not null default 1 check between 0 and 60`; `cadence_days int[] not null default '{7,14,30}'` (days after due date at which later drafts appear; a starting suggestion editable by the owner, not a legal or pricing claim); `channels text[] not null default '{email}'`; `template_ids jsonb`; `updated_by`, `updated_at`.

`collection_cases`: `id`; `tenant_id`; `invoice_id unique`; `contact_id`; `status` (`open`,`paused`,`disputed`,`closed`,`written_off`); `opened_at`; `closed_at`; `next_draft_on date null`; `reminders_sent int default 0`.

`collection_actions`: `id`; `tenant_id`; `case_id`; `step int`; `channel`; `body text` (message text, stored); `status` (`pending_approval`,`approved`,`sent`,`skipped`,`blocked`,`failed`); `drafted_at`; `decided_by null`; `decided_at null`; `gate_decision jsonb null`; `sent_at null`; `provider_message_id null`. Unique `(case_id, step)`.

Templates: reminder bodies come from the client's approved templates (existing message templates table; variables limited to name, invoice number, amount, link). Backfill none. Rollback: drop tables (no money state in them).

## 4. Tenant isolation and RLS

By `tenant_id`; owner and staff with `collections` permission read; approve and send need owner or `collections:approve`. Tests: cross-tenant read and write refused; staff without approve permission cannot approve.

## 5. API surface

| Route | Auth | Notes |
|---|---|---|
| `GET /api/collections/cases` | user `collections` | filters, cursor |
| `GET/PATCH /api/collections/policy` | owner | |
| `POST /api/collections/actions/[id]/approve` | owner or `collections:approve`, session only | optional edited `body`; revalidates through the gate at approval time (not draft time); idempotent |
| `POST /api/collections/actions/[id]/skip` | same | |
| `POST /api/collections/cases/[id]/pause` and `/dispute` and `/close` | owner | dispute stops all reminders |
| MCP `list_collection_cases` | read | no tool approves or sends |

## 6. Events and jobs

Events v1 listed in section 2. Queue `collections.daily` (fanout per tenant, 09:00 tenant-local, never inside quiet hours): opens cases for invoices past `due_on` and still unpaid; drafts the next action when `now >= next_draft_on`. Queue `collections.send` (payload `{actionId}`) runs after approval or for an auto first reminder, re-checks that the invoice is still unpaid, not disputed and the case is open immediately before sending (payment may have arrived since drafting). Retry `retrying`; exhausted: action `failed`, owner notified. A paid invoice closes its case and cancels pending drafts in the same transaction as the payment event.

## 7. Outbound and consent

Every send passes `outbound/gate.ts`, module key `collections` (new `OutboundModule` value), checked at **send time**: consent record for SMS, DNC and opt-out, tenant pause, kill switch `OUTBOUND_ENABLED`, quiet hours 8 am to 9 pm tenant-local plus state rules (a blocked action is rescheduled to the next open window, not dropped). Cadence caps: at most one reminder per invoice per 5 days and a hard stop of 5 reminders per invoice (constants, owner can lower, not raise; OQ-3-12 asks Abdullah to confirm numbers). Consent basis: existing customer who owes for a delivered or contracted job; SMS still needs stored consent; a customer who replied STOP is never contacted by SMS and the case shows "Customer opted out of texts". Text content is template-based and fixed in tone: factual, no threats, no mention of fees or legal steps the owner has not set; generated drafts are checked by a banned-phrase test (`lien`, `lawsuit`, `credit bureau`, `collections agency`, `attorney`, `legal action`) and blocked into `pending_approval` with a warning if they match.

## 8. Flags and kill switches

`COLLECTIONS_SEND_ENABLED` default false; tenant module `collections` default off; policy `first_reminder_auto` default false; `OUTBOUND_ENABLED`. Per case pause and dispute. Turn-on: Abdullah per client; the auto first reminder is the owner's own switch inside Settings.

## 9. Provider contract

Email and SMS adapters via the gate (stub in tests, real providers only when outbound is on). No payment provider writes. `readStatus` of the invoice at send time (stub or adapter) to catch a payment the webhook has not yet delivered; if unreadable, send is held, not sent.

## 10. UI states

Screen: Money, Collections.

| State | Copy |
|---|---|
| loading | skeleton |
| empty | "Nothing overdue. Nice." |
| error | "Could not load collections." |
| partial | cases load, send state unknown: chip "Checking" |
| success | list of cases with days overdue, balance, last action, next draft date; detail with timeline |
| pending approval | card: draft text (editable), channel, "Approve and send", "Skip", warning chips (outside quiet hours: "Will send at 9:00 tomorrow", opted out of SMS) |
| no permission | read-only, no approve buttons |
| module off, flag off | "Collections are not switched on." Approve shows "Sending is off" |
| dispute | banner "Reminders are stopped" |
| phone width | approval cards, buttons 44 px |

WCAG 2.2 AA.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Payment arrives after draft | draft cancelled, case closed | | | | |
| Payment arrives between approval and send | send re-check cancels | `collections.send_cancelled_paid` | | | |
| Gate blocks | action `blocked` with reason, rescheduled for quiet hours | gate row | next window | | fix consent |
| Provider down | action `failed`, retry button | | queue | warn | retry |
| Double approve | one send | idempotent | | | |
| Worker crash after send before status write | message-id idempotency from provider, status repaired by `provider_message_id` lookup | | queue | | |
| Customer disputes | owner marks dispute, all stop | | | | |
| Tenant suspended | no sends | | | | |
| Clock | schedule in tenant timezone; DST safe by dates not hours | | | | |
| Unknown tenant policy | defaults (all off) | | | | |

## 12. Security and privacy

Data classes: customer contact data, amounts owed, message text. Stored bodies are PII; retention 13 months for action bodies, then body blanked and metadata kept (aligns DN-22 default pending). Never logged: body text, phone numbers. Template variables are whitelisted; no free text from AI is sent unapproved.

## 13. Compliance

TCPA and 10DLC for SMS, CAN-SPAM for email (unsubscribe honoured even for transactional-adjacent reminders where counsel advises), quiet hours, DNC, state call and text rules. FDCPA applies to third-party debt collectors, not to a business collecting its own debts [K, counsel to confirm], which is why the portal must never send as, or imitate, a collector, must not add threats, and must not be offered as a service that collects for others. Enforcement points: gate (consent, quiet hours, DNC), banned-phrase test, human approval for step 2 and later. Counsel items: OQ-3-05 (KI-002 Terms review).

## 14. Observability

Metrics: overdue amount per tenant, reminders sent, approval latency, reminder-to-payment conversion within 7 days, blocked count by reason, opt-outs triggered. Alert: approval backlog over 3 days (internal notice to owner).

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-09-A1 | flow | `crm/tests/flow/collections-sequence.test.ts` | a second overdue reminder is held for approval and not sent |
| SPEC-3-09-A2 | flow | same | first reminder is auto only when the policy is on; default off sends nothing |
| SPEC-3-09-A3 | integration | `crm/tests/integration/money/collections.test.ts` | send-time gate refusal (quiet hours, DNC, no consent) blocks and reschedules |
| SPEC-3-09-A4 | integration | same | payment between approval and send cancels the send |
| SPEC-3-09-A5 | integration | same | dispute and pause stop all drafts and sends |
| SPEC-3-09-A6 | unit | `crm/tests/unit/money/banned-phrases.test.ts` | every banned phrase flagged, case-insensitive |
| SPEC-3-09-A7 | integration | collections.test.ts | cap of one per 5 days and five per invoice enforced; owner cannot raise |
| SPEC-3-09-A8 | integration | `isolation.test.ts` | cross-tenant refused |
| SPEC-3-09-A9 | integration | collections.test.ts | double approve sends once |
| SPEC-3-09-A10 | guard | `crm/tests/guards/gate-only.test.ts` | collections send path calls the gate; no approve code path callable by a service token |
| SPEC-3-09-A11 | unit | `crm/tests/unit/money/billing-screens.test.ts` | collections screen offers Approve and Skip only on a reminder waiting for approval |

## 16. Acceptance

1. Only the first reminder can be automatic and only by opt-in (A1, A2). 2. Every send is gate-checked at send time (A3, A10). 3. A payment always stops a reminder (A4). 4. Disputes stop everything (A5). 5. Threatening language is blocked (A6). 6. Volume caps hold (A7). 7. Isolation and idempotency hold (A8, A9).

## 17. Rollout and rollback

Order: migration 1168; flags off; tenant zero dry run with stub; first client with approvals only (auto first reminder off); auto first reminder only after Abdullah's yes for that client. Rollback: module off stops everything; pending drafts stay; no money state touched.

## 18. Open questions

OQ-3-05 (counsel: collections wording, FDCPA scope, unsubscribe on reminders), OQ-3-12 (reminder caps and cadence numbers), DN-13 (voice outbound stays off), DN-22.
