# SPEC-1-07: Two-way inbox UI

```
Module: Two-way inbox UI                  Spec id: SPEC-1-07
Phase: 1                                  Status: draft
PRD ids: F-30, F-47                       Known issues touched: none
Depends on: SPEC-1-04, SPEC-1-05, SPEC-1-06   Amends: docs/DESIGN_SYSTEM.md (new screens)
Approved by / date:
```

## 1. Purpose and non-goals
A conversation list and thread view where a client's team reads and answers texts, assigns, marks read, uses templates, and sees why something did not send. Non-goals: email inbox (Phase 6), social DMs, AI auto-replies (Phase 4 and SPEC-1-AUTO), group messaging, scheduled sends.

## 2. Information flow
There is no conversations table. Messages are grouped by contact today: `listContactThread` and `getComposeState` in `messaging/contact-message.ts` serve the contact page; `listMessageLog` (`messaging/log.ts`) serves `/dashboard/messages`, a flat log with filters and cursor paging [code]. `sendContactMessage` validates (`composeSchema`: SMS body 1 to 1000 chars), calls `sendSms` through the gate, and turns a block into words via `describeBlock` [code]. Flow map C1 and C3 change: the inbox is the reading surface for C3.

Decision: no `conversations` table in v1. A conversation is the pair (tenant, contact) or (tenant, unknown number). Reason: avoids a second source of truth and backfill; the list is a query. Revisit if a second channel (email, DM) must share a thread (Phase 6).

## 3. Data model
Migration `1115_inbox.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b):
- `message_threads_view` (SQL view, security_invoker) grouping `messages` by `(tenant_id, coalesce(contact_id::text, counterpart_e164))` returning last message, unread count, last activity. Index on `messages(tenant_id, channel, read_at) WHERE direction='inbound' AND read_at IS NULL` for the unread count; `messages.read_at` from 1113.
- `thread_assignments`: `tenant_id`, `contact_id` (nullable), `counterpart_e164` (nullable, one of the two required by CHECK), `assignee_user_id uuid NULL`, `status text NOT NULL DEFAULT 'open'` CHECK (open, snoozed, closed), `snoozed_until timestamptz NULL`, `updated_at`; UNIQUE on the thread key.
- `message_templates`: `id`, `tenant_id`, `name`, `body` (max 1000), `created_by`, `created_at`, `archived_at`.
- `message_attachments`: not created. MMS policy v1: inbound media is recorded (`messages.media`) and shown as "Picture received, open in Twilio" disabled until a storage and virus-scan decision (OQ-1-07-1); outbound MMS is not supported. This keeps `message_attachments` for a later spec, as PHASE-1 says "if MMS is approved".
Rollback: drop view and tables.

## 4. Tenant isolation and RLS
All three new tables forced RLS with the standard policy; view is `security_invoker` so it inherits `messages` RLS. Assignee must belong to the same tenant (composite FK to `memberships` [K column names]). Tests in `isolation.test.ts` for the tables and a view test.

## 5. API surface
Server actions and routes (client user with `messaging.read`/`messaging.send` permissions [K names, derive from `auth/permissions`]): `listThreads({filter, cursor})`, `getThread(threadKey, cursor)`, `sendReply(threadKey, body)` (wraps `sendContactMessage`; unknown-number threads cannot be replied to until linked to a contact, because the gate needs a contact), `markRead`, `assignThread`, `setThreadStatus`, `listTemplates/saveTemplate/archiveTemplate`, `linkThreadToContact`. Input schemas in Zod; body trimmed 1 to 1000. Rate limit: 30 sends per user per minute. Idempotency: client sends a UUID `idempotencyKey` stored on `messages` [new column `client_key text`, unique per tenant]; a repeat returns the earlier message. MCP: `list_conversations`, `get_conversation_messages` exist [tool list]; keep and map to the new queries.

## 6. Events and jobs
`message.received` (existing) updates the unread badge via polling or SSE [K: what the app uses]; default: refetch every 15 seconds while the page is open. New event `thread.assigned` v1. No new queue.

## 7. Outbound and consent
Every reply is `sendContactMessage -> sendSms -> checkOutbound`, module `alex_core` or the messaging module of the tenant, purpose `manual_reply`. Compose box asks the gate with `audit:false` before sending to show "can't send because" [code option `audit`]. A reply inside a conversation the contact started is still a business-initiated send for consent purposes; it needs stored consent unless it answers within the Twilio session window and counsel confirms (OQ-1-07-2); until then the gate's existing consent rule applies. A staff user cannot bypass the gate.

## 8. Flags and kill switches
Module `messaging_core` (or any `MESSAGING_MODULES` member [code `modules/keys.ts`]). Page hidden when off ("Messaging is not part of your plan" via `ModuleDisabledError` [code]). Outbound off: compose disabled with `describeBlock` copy.

## 9. Provider contract
No new methods; uses `SmsProvider.send`. Stub shows sent messages immediately.

## 10. UI states
Screens: Inbox (`/dashboard/messages`, replaced log view with tabs Inbox | Log), Thread pane. Per screen: loading (skeleton rows), empty ("No texts yet. When someone texts <number>, it shows here."), error ("Could not load messages. Try again."), partial (thread loaded, send state failed), success, no permission ("Ask an owner for access"), module off, flag off ("Sending is switched off for now"), phone width (list then thread as separate screens, 44 px targets). Copy for blocked sends comes from `describeBlock`. Unread: bold plus dot plus text count, not colour alone. Keyboard: arrow keys move rows, Enter opens, `r` reply. Design tokens `docs/DESIGN_SYSTEM.md`, Frappe CRM influence for list/thread [project design direction]. WCAG 2.2 AA; live region announces new message.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Provider down on send | "Not sent. We will retry" for transient, failed state otherwise [code `sendSms` rethrow] | run step | job retry | staff if exhausted | resend |
| Double click send | one message | duplicate key | n/a | | |
| Crash after row insert before provider call | message stays `queued` | | reconcile (SPEC-1-05) | stuck-queued rule | resend |
| Tenant over cap | blocked with cap text | gate step | no | | raise cap |
| Tenant suspended | read only | | | | |
| Reply to unknown number | "Link to a contact first" | | | | link |
| Timezone | quiet-hours block shows "after 8:00 AM CT" using `describeBlock` [code] | | | | wait |

## 12. Security and privacy
Messages are PII. Only users with permission see them. Staff access through view-as is audited [code `impersonation`]. Templates cannot hold links in v1. Attachments not stored. Retention per DN-22.

## 13. Compliance
TCPA consent rule enforced by gate; opt-out visible in thread. Counsel OQ-1-07-2 (reply within conversation). CAN-SPAM n/a.

## 14. Observability
Metrics: time to first reply, unread older than 1 hour per tenant. The Health board shows sends blocked by reason. Run kind `messaging.send` per reply (O-1).

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-07-A1 | integration | `tests/integration/inbox.test.ts` | thread list groups messages per contact and counts unread |
| SPEC-1-07-A2 | integration | same | mark read sets `read_at` for inbound only |
| SPEC-1-07-A3 | isolation | `isolation.test.ts` | tenant A cannot list B's threads, templates or assignments |
| SPEC-1-07-A4 | integration | same | a double send with one client key creates one message |
| SPEC-1-07-A5 | integration | same | a reply without consent is blocked with the plain reason and no provider call |
| SPEC-1-07-A6 | e2e | `tests/e2e/inbox.spec.ts` | desktop and 390 px flows, axe scan clean |
| SPEC-1-07-A7 | integration | same | assign to a user of another tenant is refused |
| SPEC-1-07-A8 | integration | same | unknown-number thread cannot be replied to until linked |

## 16. Acceptance
- SPEC-1-07-A1 The inbox lists one row per contact with the right unread count.
- SPEC-1-07-A2 Opening a thread marks its inbound messages read.
- SPEC-1-07-A3 A client never sees another client's threads, templates or assignments.
- SPEC-1-07-A4 Sending twice with the same client key produces one text.
- SPEC-1-07-A5 A reply to a contact without consent is refused with a plain reason and no provider call.
- SPEC-1-07-A6 The inbox works at desktop and 390 px and passes the accessibility scan.
- SPEC-1-07-A7 A thread cannot be assigned to someone outside the tenant.
- SPEC-1-07-A8 A thread from an unknown number needs a contact link before reply.
- SPEC-1-07-A9 A snoozed thread leaves the open filter until its snooze ends.
- SPEC-1-07-A10 The 31st reply by one user in a minute is refused and sends nothing.

## 17. Rollout and rollback
Migration 1115 additive; ship behind module `messaging_core`; keep the old log tab. Rollback: hide the tab; drop view and tables; messages untouched.

## 18. Open questions
OQ-1-07-1 MMS: store inbound media? Where, scan? Blocking only for media. OQ-1-07-2 Counsel: replies inside an inbound conversation without prior written consent. Blocks go-live of reply to unknown or unconsented senders (DN-09).
