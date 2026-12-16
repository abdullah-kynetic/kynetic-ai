# O-1: Run recorder (runs, run_steps, run_links, withRun, redact, correlation id)

```
Module: Run recorder (observability foundation)   Spec id: SPEC-O1
Phase: 1 (needed first inside Phase 1)            Status: draft
PRD ids: F-60 (audit), F-77 (webhooks)            Known issues touched: none
Depends on: Phase 0 exit                          Amends: OBSERVABILITY-AND-DATA-VIEWER-SPEC.md sections 3, 4, 7, 8
Approved by / date:
```

Source: `OBSERVABILITY-AND-DATA-VIEWER-SPEC.md` (draft 2026-12-10) with decisions DN-20 to DN-23 (2026-12-15): clients see their own runs only; no SQL box; 30 days full detail then 13 months of summaries; shorter retention and delete-on-request for message bodies and recordings; partners see masked contact data; every CSV export audited.

## 1. Purpose and non-goals
One traced unit of work (a Run) with steps, links to what it touched, cost, and one correlation id that ties together everything one real-world event caused. Existing tables stay the source of truth for their domain; runs are an index and trace on top. Non-goals in this spec: data viewer (O-3), provider and LLM step detail beyond a generic adapter wrapper (O-4), files viewer and health board (O-5), n8n log-back and client Runs page (O-6), replay (built with O-3/O-6; this spec only records `replayable`), agency scraper ledger (O-7).

## 2. Information flow
What exists today [code]:
- `audit_log` (append-only; app role INSERT only) written by `audit(tx, input)` in `audit/index.ts`, tenant and actor taken from `app.*` session settings.
- `activities` timeline via `recordActivity` (`activity/`), including gate blocks (`outbound/gate.ts` `logBlocked`) and `can_contact` decisions (`consent/can-contact.ts`).
- `contact_decisions` ledger (`contact-decisions/index.ts`, unique on tenant + event id).
- `webhook_events` (payload, attempts, last_error, processed_at) written by `ingestWebhook` and run by `processWebhookEvent` (`webhooks/index.ts`).
- pg-boss jobs: queues declared in `jobs/queues.ts` (26 queues, `retrying` = 6 tries, 30 s base, exponential, max 3600 s); handlers registered through `registerWorker` in `jobs/index.ts`, which already catches exhausted jobs and calls `noteExhaustedJob` (`admin/alerts.ts`).
- Events: `emitEvent(tx, input)` enqueues `event.dispatch`; the envelope `envelopeSchema` (`events/index.ts`) has id, name, version, tenantId, occurredAt, actor, payload and no correlation field.
- `llm_usage` and `llm_audit` (`db/schema/operations-safety.ts`).
No shared payload redaction function exists (a search for redact or sanitize found only the notes HTML sanitiser) [K: partial grep].

New instrumentation points (this spec builds 1 to 4; 5 in O-4):
1. Job wrapper in `registerWorker`. 2. Webhook ingest and `processWebhookEvent`. 3. `checkOutbound` (each decision becomes a step with rule code and rule version). 4. `emitEvent` and `enqueue` propagate the correlation id. 5. Provider adapter calls.

## 3. Data model
Migrations `1121_runs.sql`, `1122_run_steps_links.sql`, `1123_correlation_columns.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b).

`runs`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| tenant_id | uuid | yes | | NULL for platform runs; FK `tenants` RESTRICT |
| kind | text | no | | dotted, e.g. `webhook.twilio.inbound`, `job.call.outbound`, `messaging.send`; must exist in the code registry |
| source | text | no | | `webhook`, `job`, `user`, `api`, `schedule`, `n8n` |
| trigger_ref | text | yes | | provider event id, job id, route |
| external_ref | text | yes | | pg-boss job id or `webhook_events.id`; UNIQUE with kind when not null |
| status | text | no | 'running' | CHECK running, ok, failed, retrying, skipped |
| started_at / ended_at | timestamptz | no / yes | now() | |
| parent_run_id | uuid | yes | | self FK |
| correlation_id | uuid | no | | one per real-world event |
| entity_type / entity_id | text / uuid | yes | | primary entity |
| cost_cents | int | no | 0 | provider and LLM cost attributed to this run |
| attempt | int | no | 1 | latest attempt |
| error | text | yes | | redacted, max 500 chars |
| replayable | bool | no | false | set by the kind registry; not used until O-3 |
Indexes: `(tenant_id, started_at desc)`, `(correlation_id)`, `(tenant_id, kind, started_at desc)`, partial `(tenant_id, started_at desc) WHERE status IN ('failed','retrying')`, `(entity_type, entity_id)`.

`run_steps` (append-only): `id`, `run_id` FK CASCADE-free (RESTRICT), `tenant_id` (copied, for RLS), `seq int`, `name text`, `status text CHECK in (ok, failed, skipped)`, `started_at`, `ended_at`, `attempt int`, `input jsonb NULL`, `output jsonb NULL`, `error text NULL`, `payload_dropped_at timestamptz NULL`. UNIQUE `(run_id, attempt, seq)`. CHECK `pg_column_size(input) < 16384` and same for output (the redactor truncates before).

`run_links`: `run_id`, `tenant_id`, `entity_type text`, `entity_id uuid`, `relation text` (caused, read, created, updated, blocked). PK `(run_id, entity_type, entity_id, relation)`. Index `(tenant_id, entity_type, entity_id)`.

`run_kinds` is code, not a table (`server/observability/kinds.ts`): kind, label, `clientSafe bool`, retention class, `replayable`. A guard test fails the build if a `withRun('x')` call uses an unregistered kind.

Correlation columns (1123): `webhook_events.correlation_id uuid NULL`; `activities.meta.correlationId` (jsonb, no column); `messages.run_id uuid NULL`; `calls.run_id uuid NULL` (the run that created the row). Backfill: none (NULL). Rollback: drop the three migrations in reverse; no business table depends on them.

## 4. Tenant isolation and RLS
Forced RLS on all three tables, tenant policy as other tables (`app_enable_tenant_rls`). `tenant_id IS NULL` rows are visible only to the platform policy. Platform staff read across tenants through a policy keyed on `app_role()` [K: role names; `withPlatform` alone grants no tenant rows by design, `tenancy/withPlatform.ts`], and every platform open of another tenant's run is audited. Client roles see only rows whose kind is `clientSafe` through the view `runs_client`; platform-only runs (backups, other tenants' staff actions, provider cost) never appear. Grants: app and worker roles INSERT on `run_steps`, `run_links`; INSERT and column-limited UPDATE (`status, ended_at, cost_cents, attempt, error`) on `runs`; no DELETE or UPDATE on steps except the retention function (`SECURITY DEFINER`, owned by the rollup role like `phone_number_tenant_lookup`) that nulls payload columns. Isolation tests in `isolation.test.ts` style for each table (A cannot read or write B), plus a test that a client role cannot read a non-client-safe kind.

## 5. API surface
Server actions (staff, partner, client owner; permission `runs.read`): `listRuns({kind?, status?, entity?, correlationId?, from?, to?, cursor})` (cursor paging, 50 per page, same pattern as `listMessageLog` in `messaging/log.ts`), `getRun(id)` (header, steps, links, children), `getCorrelation(correlationId)` (all runs and linked records). Search by phone or email uses a keyed hash column `runs.search_hash text` (HMAC of the normalised value, key from env, not stored data) [K: key management decided in the build; do not scan raw]. MCP (admin key): `list_runs`, `get_run`. Rate limit 60 requests per minute per user. No write API; runs are written only by `withRun`.

## 6. Events and jobs
`withRun` is not an event system. It emits nothing. Jobs: `runs.reap` (every 5 minutes): any run `running` for more than 15 minutes becomes `failed` with `error='abandoned'`. `runs.retention` (daily, inside `retention.purge`'s schedule): null `input` and `output` on steps older than 30 days (kinds in the failed class keep 90 days), set `payload_dropped_at`; delete runs and steps older than 13 months; run a size report and, when total table size passes a configured cap, drop payloads oldest first, never headers (per the draft spec, section 8). Retry policy: standard `retrying`. If the recorder itself throws, the business job continues (see failure modes).

## 7. Outbound and consent
This module sends nothing. It records what the gate decided; it never changes a decision.

## 8. Flags and kill switches
`RUN_RECORDER_ENABLED` (new env, default true in test and dev, false in production until the migration is applied and size is measured). When false `withRun` is a pass-through that still propagates the correlation id in memory. `RUN_STEP_PAYLOADS` (default `redacted`, alternatives `off`). Per-kind retention class in code.

## 9. Provider contract
Adapter calls are wrapped by `withStep` (O-4 adds detail). This spec defines the shape: `{provider, operation, durationMs, status, requestRedacted, responseRedacted}`. Stub mode records the same shape. Signature checks and replay rules of each adapter are unchanged.

### withRun (the API)
```
withRun(
  { kind, source, tenantId?, entity?, trigger_ref?, external_ref?, correlationId? },
  async (run) => { await run.step('name', async () => value); run.link('contact', id, 'caused'); run.addCost(cents); return result }
)
```
Behaviour: opens (or re-opens, by `kind + external_ref`) the run row in its own short transaction on the connection role of the caller, so a business transaction that rolls back still leaves a failed run. Steps are buffered and flushed at the end of the run, or every 20 steps, as one multi-row INSERT. Uses `AsyncLocalStorage` to carry `{correlationId, runId, tenantId}`; nested `withRun` creates a child with `parent_run_id`. A thrown error sets status `failed` (or `retrying` while retries remain, read from `JobContext.retryCount < retryLimit` [code `jobs/index.ts`]), stores a redacted error and rethrows. Never throws from its own bookkeeping: failures are caught, counted in a metric, and logged without payloads.

### Correlation id
Created at the edge: a webhook route (stored on `webhook_events.correlation_id` at insert in `ingestWebhook`), a user action (server action wrapper), a schedule tick, an API request (header `X-Correlation-Id` accepted if a UUID, else generated). Propagation: `enqueue()` adds `_corr` and `_run` to the payload (ids only; allowed by the "ids only" queue rule in `jobs/queues.ts`), `registerWorker` strips them before calling the handler; `emitEvent` adds `correlationId` to the envelope (new optional `z.uuid()` field in `envelopeSchema`, version stays 1 because it is optional) and `deliver` restores the context for subscribers. n8n and Composio calls carry the id as a header and body field (Phase 4).

### redact()
`server/observability/redact.ts`: `redact(value, {mode})` returns a JSON-safe copy.
1. Keys (case-insensitive, any depth) removed and replaced by `"[redacted]"`: authorization, cookie, set-cookie, x-twilio-signature, api_key, apikey, secret, password, token, auth_token, authtoken, access_token, refresh_token, client_secret, ciphertext, nonce, ein, ssn, card, cvc, cvv.
2. Values: 32-hex strings and anything matching `AC` or `SK` followed by 32 hex are masked to `AC…xxxx`; Luhn-valid 13 to 19 digit runs become `[card]`; URLs on recording or storage hosts lose the path and query (`https://host/…`); bearer and basic auth strings anywhere become `[redacted]`.
3. PII masking default: phone numbers keep country code and last 2 digits, emails keep first letter and domain; message and email bodies are replaced by `{length: n}`. A registry entry can mark a field `needed` for staff-only kinds; unmasked views are role gated and audited (DN-23: partners always masked, owner may unmask).
4. Size: a payload over 8 KB is truncated at the top level with `{"_truncated": true, "_bytes": n}`.
5. Pure, deterministic, covered by property tests with generated secrets.

## 10. UI states
Staff screens only in this spec: `/admin/runs` (list) and `/admin/runs/[id]` (detail). The client-facing Runs page is O-6 (DN-20: from Phase 4). List: filters kind, status, tenant, entity, time, "has error"; search by correlation id or external id. Detail: header (status, duration, trigger, cost, correlation id), vertical step timeline, each step expands to Input, Output, Error, Raw; buttons Copy as JSON, Open entity, Open parent and children. States: loading skeleton, empty ("No runs match"), error ("Could not load runs"), partial (steps dropped by retention shows "Details removed after 30 days. Status, timing and cost are kept."), success, no permission, module/flag off ("Run recording is off"), phone width (timeline stacked, JSON in a scroll box). Tokens `docs/DESIGN_SYSTEM.md`; status never by colour alone; WCAG 2.2 AA.

## 11. Failure modes
| Failure | What the user sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Recorder insert fails | business work continues; run missing | counter `run_recorder_errors` and an ids-only log line | none | rule fires when > 5 per hour | check db |
| Duplicate webhook | one run (same `kind+external_ref`) with attempt unchanged | | n/a | | |
| Worker crash mid-job | run `running` then `failed: abandoned` | reaper | job retry opens the same run, `attempt+1` | | |
| Tenant over cap | n/a (recording continues; payloads dropped first at size cap) | | | size alert | raise cap |
| Tenant suspended | runs still recorded, visible to staff | | | | |
| Bad input to redact | returns `"[unserialisable]"` | | | | |
| Clock | all timestamps from the database `now()`; duration from monotonic clock | | | | |

## 12. Security and privacy
Data classes: operational metadata, redacted payloads that may still contain business data. No secrets (A4). Message bodies and recordings: never stored in steps (lengths only). Retention: 30 days detail, 13 months headers, 90 days detail for failed runs (to confirm, OQ-O1-1). Deletion: delete-on-request for a contact removes `run_links` and nulls step payloads that reference the contact id [K: payloads hold ids only], via the same retention function. Logged: ids, kind, status. Never logged: payloads, tokens, bodies.

## 13. Compliance
Supports TCPA record-keeping: each allow or deny of a send is a retained step with the rule code and rule version (headers 13 months; the `contact_decisions` ledger and `consents` keep their own longer retention: consents 60 months [code `retention/purge.ts`]). Counsel (DN-09): confirm 13 months is enough evidence for gate decisions; otherwise decision rows stay in `contact_decisions` (immutable, already exists) and the run only links to them.

## 14. Observability
Metrics: runs per kind per day, failure rate, recorder error count, table size, oldest payload age. `monitor.check` rules (extend `monitoring/rules.ts`): recorder errors, runs table size over cap, `running` over 15 minutes (reaper failure). Admin: the runs list itself plus a tile on `/admin/operations`. Alerts carry the failing run id (deep link).

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-O1-A1 | integration | `tests/integration/runs.test.ts` | a failing webhook shows input, failing step, error and retry history |
| SPEC-O1-A2 | flow | `tests/flow/correlation.test.ts` | one correlation id links the webhook run, the job run, the event subscriber run and the send run |
| SPEC-O1-A3 | integration | `tests/integration/outbound-gate.test.ts` | a blocked send creates a step with the rule code and rule version |
| SPEC-O1-A4 | unit property | `tests/unit/redact.test.ts` | generated tokens, auth headers, SIDs, 16-digit cards, emails and phones never survive `redact` |
| SPEC-O1-A5 | isolation | `tests/integration/isolation.test.ts` | tenant A cannot list or read B's runs, steps, links by UI action, API or MCP tool |
| SPEC-O1-A6 | integration | `tests/integration/runs.test.ts` | the app role cannot UPDATE or DELETE a step |
| SPEC-O1-A7 | integration | same | retention nulls payloads after 30 days and keeps header, status, timing and cost |
| SPEC-O1-A8 | integration | same | a recorder failure does not fail the job |
| SPEC-O1-A9 | guard | `tests/guards/` | every `withRun` kind is in the registry |
| SPEC-O1-A10 | integration | same | the reaper turns a stale running run into failed abandoned |
| SPEC-O1-A11 | unit | same | the stripped `_corr` and `_run` never reach job handlers and are absent from stored payload typings |
| SPEC-O1-A12 | integration | same | a client role cannot read a non-client-safe kind |

## 16. Acceptance
- SPEC-O1-A1 A webhook that fails shows its input, the failing step, the error and the retry history.
- SPEC-O1-A2 Given one correlation id, every run and linked record the event caused is returned.
- SPEC-O1-A3 A text blocked by the gate shows the rule code and rule version in the run.
- SPEC-O1-A4 A stored step payload never contains a provider key, auth header, token or full card number.
- SPEC-O1-A5 Tenant A cannot see tenant B's runs, steps or links by any route.
- SPEC-O1-A6 Steps cannot be changed or deleted by the application role.
- SPEC-O1-A7 After 30 days step payloads are removed and run headers remain.
- SPEC-O1-A8 If recording fails, the underlying job still completes.
- SPEC-O1-A9 A run kind that is not registered fails the build.
- SPEC-O1-A10 A run stuck in running is closed as failed by the reaper.
- SPEC-O1-A11 Correlation metadata is invisible to job handlers.
- SPEC-O1-A12 A client never sees platform-only run kinds.

## 17. Rollout and rollback
Order: migrations 1121, 1122, 1123 (after SPEC-1-xx migrations are merged; renumber on conflict); deploy with `RUN_RECORDER_ENABLED=false`; measure size on staging with simulated volume (Phase 0 measure, DN-22); enable for webhooks first, then jobs, then the gate. Runbook `docs/runbooks/deploy.md`. Rollback: flag off, then drop in reverse order; nothing else depends on these tables. A rollback loses run history only.

## 18. Open questions
OQ-O1-1 Failed-run detail 90 days (draft spec) versus the accepted 30 days (DN-22): confirm. OQ-O1-2 Platform read policy and role names (`app_role()` values) to confirm in code at build start. OQ-O1-3 Search hash key storage. Related: DN-20 to DN-23 are decided; none blocks this spec.
