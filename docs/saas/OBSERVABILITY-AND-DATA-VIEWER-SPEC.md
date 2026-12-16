# Observability and data viewer spec (the "see everything" layer)

Status: DRAFT for Abdullah's approval. No code until approved (PROTOCOL.md).
Requested 2026-12-10: "see every run before, during and after, with input and output, like n8n; bigger than automations; for everything; build some sort of database viewer."

## 1. Goal in one paragraph
Anything that happens in the portal, or is done to it by a person, a job, an AI, a webhook or n8n, can be opened and inspected: what triggered it, what went in, what each step did, what came out, what it cost, and what it touched. The owner can also open any record and any table and look at the data, safely, without SQL and without leaking one client's data to another.

## 2. What exists today (read from code 2026-12-10, not assumed)
| Piece | Where | What it gives | Gap |
|---|---|---|---|
| Audit log | `audit_log` (append-only, app role INSERT only), `/admin/audit`, MCP `search_platform_audit` | who did what, before/after JSON, IP | only human/staff writes; no runs, no reads, no per-step view |
| Activity timeline | `activity/timeline.ts` (`listActivities`) | per-contact/deal feed with actor type | summary text only; no input/output payloads |
| Contact decisions | `contact-decisions/index.ts` | each allow/deny with rule code, rule version | not shown anywhere as "why was this blocked" on the message |
| Webhooks | `webhook_events` (payload, attempts, last_error), `/admin/operations`, `list_failed_webhooks`, `replay_webhook` | inbound payload and retry state | failed ones only; no search, no success view, no link to what the webhook caused |
| Jobs | pg-boss via `listRecentJobs` | recent jobs, state, retry count | no payload view, no link to the entity, no per-tenant filter |
| Calls | `calls`, `call_result_receipts`, flagged calls | call rows, receipts | no end-to-end view of one call (webhook to job to message to booking) |
| LLM | `llm_usage`, `llm_audit` | cost and audit of model calls | not surfaced next to the run that made them |
| Monitoring | `monitoring/rules.ts`, alerts | alert rules | alerts do not link to the failing run |
| Agency side | `agency_*` tables, `/admin/prospecting`, `/admin/sales` | records and boards | no raw table view, no change history per record |

Conclusion: logs exist in pieces. Nothing ties one real-world event (a missed call) to all the things it caused. That tie is the missing core.

## 3. The core idea: a Run
A **Run** is one traced unit of work with a start, steps, and an end. Examples: one inbound webhook, one automation recipe firing, one outbound send attempt, one import, one AI call chain, one scheduled job, one n8n workflow execution reported back.

```
runs        id, tenant_id, kind, source, trigger_ref, status, started_at, ended_at,
            parent_run_id, correlation_id, entity_type, entity_id, cost_cents, error
run_steps   id, run_id, seq, name, status, started_at, ended_at,
            input jsonb (redacted), output jsonb (redacted), error, attempt
run_links   run_id, entity_type, entity_id, relation   -- what this run touched
```
Rules:
- **correlation_id** is created at the edge (webhook received, user action, scheduled tick) and passed through jobs, events, n8n calls and outbound sends. One id lets us show the whole chain for one real event.
- Tenant-scoped with forced RLS like every other table. Platform staff see across tenants only through the platform context, same as `withPlatform` today.
- Append-only for steps. Retention per kind (section 8).
- Input and output are stored **after redaction** (section 7), never raw secrets or full card, token or provider keys.
- Existing tables stay the source of truth for their domain. Runs are an index and a trace on top, not a replacement for `webhook_events`, `audit_log` or `calls`.

## 4. Where runs come from (instrumentation points)
1. Webhook ingest (`webhook_events` write): opens a run, step per handler.
2. pg-boss job wrapper: every job in `jobs/queues.ts` runs inside `withRun(kind, ids)` so start, attempts, retries, failure and result are recorded without each job writing its own logging.
3. Outbound gate (`checkOutbound`): each allow or deny becomes a step with the rule that fired (ties to `contact-decisions`).
4. Provider adapters (Twilio, Resend, Stripe, ElevenLabs, Cal.com): a step per provider call with redacted request and response and latency. Stub mode records the same shape.
5. LLM calls: step with model, tokens, cost (links `llm_usage`).
6. n8n: the portal gate and the portal "log back" endpoint accept `run_id` and step reports from n8n, so n8n executions show in the same viewer (Phase 4 hybrid). n8n keeps its own UI for deep debugging; the portal view is the one place the owner and clients look.
7. Staff and API actions: already audited; link the audit row to the run when the action caused one.
8. Imports, backups, restore drills, scrapers (agency side): each is a run kind.

## 5. Screens
### 5.1 Runs list (`/admin/runs`, and per-client `/runs` for the client's own tenant)
Filters: kind, status (running, ok, failed, retrying, skipped), tenant, entity, time range, cost, "has error". Search by correlation id, external id, phone or email (hashed lookup for PII, see 7). Live tail option while something is running.

### 5.2 Run detail (n8n-style)
Header: status, duration, trigger, cost, correlation id. Vertical step timeline: each step expands to **Input / Output / Error / Raw**. Buttons: **Replay** (only kinds marked safe), **Copy as JSON**, **Open entity**, **Open parent / children**. Replays create a new run linked to the original and are audited. Never replay an outbound send unless the gate passes again.

### 5.3 "Why" view on any record
On a contact, deal, message, call, appointment, invoice: a **History** tab with the merged feed (activities + audit + runs + decisions) for that record, newest first, each row opens its run. Answers "why did this text not send / why is this lead in this stage / who changed this".

### 5.4 Data viewer (`/admin/data`)
A safe table browser, not a SQL console.
- A **registry** (code, reviewed) lists which tables are viewable, which columns, which are redacted, which are searchable, and the human label. Tables not in the registry are invisible. A structural guard test fails the build if a new table is added without a registry decision (allow, redact, or hidden).
- Features: sort, filter builder (column, operator, value), saved views, column picker, row detail drawer with related rows one hop out (via foreign keys), JSON cell viewer, CSV export (audited, capped, role gated).
- Read-only. No edit, no delete here. Edits stay in the normal screens with their audit.
- Scope: a client sees only their tenant's allowed tables (RLS enforces, registry narrows). Staff see all tenants through the platform context and every open is audited. The agency workspace (Kynetic's own data) is a tenant like any other.
- Optional later: a read-only SQL box for the owner only, running on a read replica or read-only role with a statement timeout, off by default.

### 5.5 Files viewer
Documents, recordings, contracts, exports in R2: list by entity, preview (PDF, audio, image), size, uploaded-by, signed short-lived link, and "where is this file used". Covers the "my file" request. No public links; every open audited.

### 5.6 Health board (extends `/admin/operations`)
Failed and stuck runs by kind, queue depth and age, webhook backlog, provider error rate, cost today, spend vs cap per tenant. Each tile links to the filtered runs list. Alerts from `monitoring` carry the failing run id.

## 6. Everywhere this applies (portal map)
| Area | Runs shown | Records shown |
|---|---|---|
| Inbound calls and Alex | call webhook, AI summary, follow-up | calls, transcripts, receipts, summaries |
| Messaging | each send attempt with gate decision | conversations, messages, consent, DNC |
| Booking | availability check, booking, reminder | appointments |
| Money | invoice create, Stripe event, dunning | invoices, payments, billing events |
| Automations | recipe firing, each step | recipes, settings, enrollments |
| Forms and sites | submission to lead to follow-up | submissions, leads |
| Email and social | campaign send, per recipient | campaigns, recipients |
| Reviews | request, response, reply | review requests |
| Imports and exports | file parse, row results | import batches |
| Agency prospecting | scraper runs, call attempts, enrichment spend | prospects, campaigns, dialer logs |
| Agency money | contract, invoice drafts, expenses | agency finance rows |
| Platform | backups, restore drills, migrations, deploy checks | backup runs, usage, flags |
| AI | each model call and cost | llm usage and audit |
| Auth and access | sign-in, API key use, view-as | users, keys (hash only), sessions |

## 7. Safety rules (non-negotiable)
1. **Redaction at write time**: a shared `redact()` removes provider keys, auth headers, tokens, card data, full recording URLs, and masks phone and email in stored step payloads unless the registry marks the column as needed. Raw secrets never reach the database.
2. **PII access**: viewing unmasked contact fields is role gated and audited. Search by phone or email uses a keyed hash so we do not scan raw values.
3. **Tenant isolation**: runs, steps and links have `tenant_id` and forced RLS. A test proves tenant A cannot list tenant B's runs, rows or files, through the UI, API and MCP.
4. **Append-only**: the app role cannot update or delete steps or audit rows. Corrections are new rows.
5. **Replay safety**: only kinds flagged idempotent can be replayed; everything else offers "re-run from this step" disabled with the reason shown.
6. **Exports** are capped, audited and watermarked with who and when.
7. No client can see platform-only runs (backups, other tenants, staff actions) or other clients' costs.

## 8. Retention and cost
Postgres size matters on the $8.50 VPS (72 GB). Defaults, adjustable per kind:
- Run headers: 13 months. Step input and output: 30 days at full detail, then drop payloads and keep status, timing and cost.
- Webhook payloads follow the existing retention purge (`retention/purge.ts`, tenant scoped).
- Failed runs keep full detail 90 days.
- Add a daily size report and a hard cap that drops payloads first, never headers.
Estimate to be measured in Phase 0 on real volume before committing (not yet known; do not assume).

## 9. Access by role
| Role | Runs | Data viewer | Files | Replay | Export |
|---|---|---|---|---|---|
| Owner (Abdullah) | all tenants | all | all | yes | yes |
| Partner | all tenants, no secrets | all registry tables | yes | safe kinds | capped |
| Client owner | own tenant, client-safe kinds | own tenant, client-safe tables | own | no | own data, capped |
| Client staff | own, limited | limited | limited | no | no |
Client-safe kinds hide platform, staff and cost-of-provider detail.

## 10. Phasing (so it ships in slices, each testable)
- **O-1 Foundation** (Phase 0/1): `runs`, `run_steps`, `run_links` tables, RLS, `withRun` wrapper, `redact()`, correlation id at webhook and job entry; instrument webhooks, jobs, outbound gate. Staff runs list and run detail. Tests: isolation, redaction, append-only.
- **O-2 History tab** (Phase 1): the "why" view on contact, message, call; shows gate decision.
- **O-3 Data viewer** (Phase 1/2): registry, structural guard, table browser, row drawer, saved views, audited CSV export.
- **O-4 Provider and LLM steps** (with each provider spec): adapters report steps; cost shown.
- **O-5 Files viewer and health board** (Phase 2).
- **O-6 n8n log-back and client-facing runs page** (Phase 4, with the DN-06 decision).
- **O-7 Agency side**: scraper, dialer, import runs and ledger, matches the SOP "Run Ledger" idea (cost per verified owner number per run).

## 11. Acceptance (each line becomes a test, SPEC-OBS-nn-Ak)
- A-1 A webhook that fails shows its input, the failing step, the error and the retry history.
- A-2 Given a correlation id, the viewer shows every run and record that event caused.
- A-3 A text blocked by the gate shows the rule code and rule version on the message and in the run.
- A-4 A stored step payload never contains a provider key, auth header or full card number (property test over adapters).
- A-5 Tenant A cannot see tenant B runs, rows or files via UI, API or MCP.
- A-6 A new table without a registry decision fails the build.
- A-7 Replaying a non-idempotent kind is refused with the reason; replaying a safe kind creates a linked, audited run.
- A-8 CSV export is capped, audited, and role gated.
- A-9 Retention drops step payloads on schedule and keeps headers.
- A-10 Viewer pages load a 100k-row table page in under 300 ms (indexed sort and cursor paging).

## 12. Open decisions (added to DECISIONS-NEEDED.md)
- DN-20 Should clients see a Runs page for their own automations (recommended yes, client-safe kinds only, from Phase 4)?
- DN-21 Owner-only read-only SQL box in the data viewer, yes or no (recommended no for now)?
- DN-22 Retention defaults in section 8 (30 days payload, 13 months headers), accept or change?
- DN-23 Do partners get unmasked contact data, or masked by default?

## 13. Not in scope
Replacing n8n's own editor, building a general BI tool, editing data in the viewer, session replay of users.
