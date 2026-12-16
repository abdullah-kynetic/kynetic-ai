# O-2: History tab (the "why" view)

```
Module: History tab on records            Spec id: SPEC-O2
Phase: 1                                  Status: draft
PRD ids: F-47, F-60                       Known issues touched: none
Depends on: O-1, SPEC-1-07                Amends: OBSERVABILITY-AND-DATA-VIEWER-SPEC.md section 5.3
Approved by / date:
```

## 1. Purpose and non-goals
On a contact, a message and a call, a History tab answers "why did this text not send, why is this lead in this stage, who changed this" by merging activities, audit entries, gate and contact decisions and runs for that record, newest first, each row opening its run. Non-goals: deals, appointments, invoices (added with their phases using the same component), data viewer (O-3), editing anything, client-facing runs page (O-6).

## 2. Information flow
Sources, all existing except runs [code]: `listActivities` (`activity/timeline.ts`) per contact or deal with actor type; `audit_log` rows with `entity` and `entity_id` (written by `audit()`); `contact_decisions` ledger (`contact-decisions/index.ts`, per contact, `payload` jsonb with the decision); gate and `can_contact` rows inside `activities.meta` (`check`, `channel`, `reason`, `retryAt`, `purpose`; `outbound/gate.ts`, `consent/can-contact.ts`); `messages` (status, `error_code`, `error_message`); `runs` and `run_links` from O-1. The contact page is `app/dashboard/contacts/[id]/page.tsx` [code]; it already shows a thread (`listContactThread`). No flow-map row changes; this is a read view over rows A to F.

## 3. Data model
No new tables. Read-only composer `server/history/index.ts`: `getHistory(ctx, {entityType, entityId, cursor})` runs one query per source, merges in memory by timestamp, pages by cursor `<ts>|<source>|<id>`. Indexes to add in migration `1124_history_indexes.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b): `audit_log (tenant_id, entity, entity_id, created_at desc)` if absent [K: check existing indexes first], `activities (tenant_id, contact_id, occurred_at desc)` if absent [K], `run_links` index from O-1. Rollback: drop the indexes.

## 4. Tenant isolation and RLS
Every source is read under `withTenant`, so RLS applies per table. A client role gets the activities and decisions for its tenant plus runs of client-safe kinds only (via `runs_client`). The composer takes no tenant argument. A partner sees contact fields masked (DN-23), the owner can unmask with an audited action. Tests: tenant A cannot read B's history for a contact id of B (empty, not an error that leaks existence).

## 5. API surface
Server action `getHistory` (permission `contacts.read` plus `runs.read` for the runs portion; without `runs.read` the tab shows activities, audit and decisions only). Input: `entityType` in contact, message, call; `entityId` uuid; optional filter (all, blocked, changes, sends). Output rows: `{id, at, source: 'activity'|'audit'|'decision'|'run', title, detail, actor, reason?, ruleVersion?, runId?}`. 50 per page. MCP: extends `get_contact_activities` with an `include=runs,audit,decisions` option [K].

## 6. Events and jobs
None. Read only. No cache beyond a 5-second stale-while-revalidate on the server action.

## 7. Outbound and consent
No sends. The tab shows why a send was allowed or blocked, using plain words from `describeBlock` (`messaging/block-reasons.ts` [code]) for clients and the raw rule code plus rule version for staff.

## 8. Flags and kill switches
Module gates per record type (messages need a messaging module [code `MESSAGING_MODULES`]). `HISTORY_TAB_ENABLED` default true. If `RUN_RECORDER_ENABLED` is false the tab still shows activities, audit and decisions and a notice "Run details are off".

## 9. Provider contract
Not applicable because it makes no provider calls.

## 10. UI states
A tab on the contact page and a drawer on a message and a call row. Loading skeleton; empty ("Nothing has happened to this record yet"); error ("Could not load history. Try again."); partial (one source failed: show the rest with "Some history could not be loaded"); success (list with an icon per source, a "Blocked" or "Sent" chip with text, time in the tenant's timezone); no permission ("You can't see run details"); module off; flag off; phone width (single column, rows expand in place). Each row: title in plain language, who (person, Alex, automation, system), when, and "Open run" for staff and client-safe runs. Filters: All, Blocked sends, Changes, Messages. A blocked send reads: "Text not sent: no consent on file. Rule no_consent, version 2026-10-26-draft" for staff and "Text not sent: this person has not agreed to get text messages from you." for clients. Design per Frappe CRM reference; WCAG 2.2 AA, keyboard row expansion.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| One source query fails | partial notice | step error | user retry | none | |
| Duplicate rows (activity plus decision for one event) | merged into one row via shared event id | | | | |
| Huge history | cursor paging | | | | |
| Tenant suspended | readable | | | | |
| Run payload dropped | "Details removed after 30 days" | | | | |
| Timezone | times shown in tenant zone, tooltip shows UTC | | | | |
| Contact merged | history follows `merged_into_id` to the surviving contact | | | | |

## 12. Security and privacy
Shows PII only the viewer may already see; partners masked; unmasking audited. Never shows redacted-out fields. Runs shown are the redacted copies. Retention follows each source.

## 13. Compliance
Gives clients evidence of consent decisions and opt-outs for TCPA record requests; the rule version shown comes from the decision record. Counsel can ask for an export; export belongs to O-3 (capped, audited).

## 14. Observability
Metric: history load time (p95 under 400 ms for 50 rows [target to measure]). Run kind not used (read path). Slow-query log by source.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-O2-A1 | integration | `tests/integration/history.test.ts` | a blocked text shows the rule code and rule version for staff and the plain sentence for a client |
| SPEC-O2-A2 | integration | same | the feed merges activities, audit, decisions and runs newest first with stable cursor paging |
| SPEC-O2-A3 | isolation | `isolation.test.ts` | tenant A cannot read B's history |
| SPEC-O2-A4 | integration | same | a partner sees masked phone and email; owner unmask writes an audit row |
| SPEC-O2-A5 | integration | same | a client does not see non-client-safe runs |
| SPEC-O2-A6 | integration | same | one failing source still returns the others with a partial flag |
| SPEC-O2-A7 | integration | same | a merged contact's history includes the merged record |
| SPEC-O2-A8 | e2e | `tests/e2e/history.spec.ts` | tab works at desktop and 390 px, axe clean |

## 16. Acceptance
- SPEC-O2-A1 A text blocked by the gate shows, on the message and the contact, why it was blocked: rule and version for staff, plain words for clients.
- SPEC-O2-A2 The history lists activities, audit entries, decisions and runs in time order with working paging.
- SPEC-O2-A3 A client cannot see another client's history.
- SPEC-O2-A4 Partners see masked contact details and unmasking is recorded.
- SPEC-O2-A5 Clients never see platform-only runs.
- SPEC-O2-A6 If one source fails the rest still show with a notice.
- SPEC-O2-A7 A merged contact's history includes the earlier record.
- SPEC-O2-A8 The tab works on desktop and phone width and passes the accessibility scan.

## 17. Rollout and rollback
Ships after O-1 and SPEC-1-07; migration 1124 only adds indexes; flag on by default because it is read only. Rollback: hide the tab (flag), drop indexes.

## 18. Open questions
OQ-O2-1 Which existing indexes already cover `audit_log` and `activities` reads (check at build start). OQ-O2-2 Show deal and appointment history in the same tab now or later (default later). DN-23 decided (partners masked).
