# SPEC-4-08: Human checkpoints

```
Module: Human checkpoints (approvals)   Spec id: SPEC-4-08
Phase: 4                                Status: approved
PRD ids: F-70            Known issues touched: KI-002
Depends on: SPEC-4-07, SPEC-4-S1-02   Amends: PHASE-4 row 4-08
Approved by / date: Abdullah, 2026-12-15 (thread message, 7:15 PM PT)
```

## 1. Purpose and non-goals
A pending-approvals inbox and a rule that certain actions cannot happen until a named person approves. Mandatory for: money (invoice, refund, price quote above a threshold), legal exposure (contract text, warranty or compliance statements), licensed sign-off (anything a license holder must attest), and the first message to a new audience (first send of a recipe to a client's list, or to a contact never messaged). Non-goals: not a general task manager; no approval by anyone outside the client's own staff and Kynetic staff; no auto-approve rules in v1.

## 2. Information flow
Agent or recipe reaches a checkpoint -> `approvals` row `pending` + run `awaiting_approval` -> notification to approvers (in-app, email through existing notification path) -> person approves, edits-and-approves, or rejects in the inbox -> `approval.decided` event (hook to n8n, or internal continuation) -> run resumes or ends -> any resulting send goes through SPEC-4-S1-01. Existing mechanism [code]: `llm_audit.approval_status` with `decideLlmOutput` (stamps approver and writes `llm.approved|rejected` audit); this spec generalizes it.

## 3. Data model
New [proposal]: `approvals(id, tenant_id, kind ('money','legal','licensed','first_message','other'), subject_type, subject_id, run_id, agent_run_id null, llm_audit_id null, summary text, payload_ref, required_role text, status ('pending','approved','rejected','expired','cancelled'), decided_by uuid null, decided_at null, decision_note text null, edited_payload_ref null, expires_at, created_at)`. Indexes `(tenant_id, status, created_at)`. Unique `(run_id, subject_type, subject_id, kind)` so a retried run does not create twins. Migration reserved at build time. Existing pending `llm_audit` rows link by `llm_audit_id`; no backfill needed since no live data. Rollback: drop table.

## 4. Tenant isolation and RLS
Forced RLS by `tenant_id`; clients see their tenant's approvals if their role meets `required_role`; Kynetic staff see per platform context. Test: tenant A cannot list or decide B's approval; a role below `required_role` cannot decide.

## 5. API surface
- Portal: `GET /api/approvals?status=pending`, `POST /api/approvals/:id/decision` `{ decision:'approved'|'rejected', note?, editedPayload? }`; session auth with permission `approvals.decide` (new in `auth/permissions`), CSRF as other portal writes. Idempotent: deciding an already-decided approval returns 409 with the stored decision.
- Service: `POST /api/service/approvals` (scope `approvals:write`, `Idempotency-Key`) lets n8n request a checkpoint `{ kind, subjectType, subjectId, summary, payload, runId }`; `GET /api/service/approvals/:id` (scope `approvals:read`). A token can never decide (no `approvals:decide` scope exists; a test asserts that scope name is absent).
- Rate limit `serviceWrite`. Errors 400/401/403/404/409/429.

## 6. Events and jobs
`approval.requested`, `approval.decided`, `approval.expired`. Job `approvals.expire` (cron, every 15 minutes) expires after `expires_at` (default 72 hours [proposal]); expired means the action did not happen and the run ends `cancelled: approval_expired`. Reminder notification at 24 hours.

## 7. Outbound and consent
An approval authorizes content, not delivery. After approval the send still passes the gate; a quiet-hours or consent deny after approval leaves the draft approved but unsent with the reason shown. "First message to a new audience" is detected by the portal (no prior outbound `messages` row for the recipe and tenant, or a list never messaged), not by the model.

## 8. Flags and kill switches
Checkpoints cannot be turned off for the four mandatory kinds by anyone (hard-coded list; a test fails if a recipe manifest marks one of them `none`). `other` is per recipe. No flag; the module follows the agent flags.

## 9. Provider contract
None. Email and in-app notification use existing adapters in stub mode.

## 10. UI states
Inbox (client and staff): list by newest, kind chip, summary, age, "Needs you" count in the sidebar; detail with the proposed content, the reason it needs approval, the inputs the agent saw (redacted), Approve, Edit and approve, Reject (reason required). States: loading, empty ("Nothing waiting"), error, expired, already decided by someone else, no permission, module off, phone width (buttons 44px). Copy is plain, no jargon. WCAG 2.2 AA, focus management after decision.

## 11. Failure modes
| What fails | Sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Nobody decides | expires, run cancelled | audit | none | reminder, then owner | re-run |
| Two people decide | second gets 409 | audit | none | none | n/a |
| Duplicate request from retry | same approval returned | none | n/a | none | n/a |
| Approver loses permission mid-way | decision refused | audit | none | none | reassign |
| Notification fails | inbox still shows it | log | job retry | none | n/a |
| Edited payload fails schema | 400, stays pending | none | user fixes | none | n/a |
| Tenant suspended | decisions blocked | none | none | none | unsuspend |

## 12. Security and privacy
Approver identity is the signed-in person, recorded with time (never a shared login). Payloads redacted in lists, full view only to permitted roles. Retention: approval rows kept 13 months as summaries (DN-22); payload bodies follow the shorter body retention.

## 13. Compliance
Supports licensed-trade rules (a license holder attests), contract and warranty exposure, and TCPA first-contact care. Counsel decides the exact list of "legal exposure" examples (KI-002, DN-09) and AI disclosure.

## 14. Observability
Metrics: pending count, median time to decide, expiry rate. Alert when an approval sits over 24 hours.

## 15. Test plan
| Id | Level | File [proposal] | Asserts |
|---|---|---|---|
| A1 | flow | `tests/flow/approval-money.test.ts` | a workflow reaching a money action pauses until approved and does nothing if rejected or expired (SPEC-4-08-A1 from PHASE-4) |
| A2 | integration | `tests/integration/approvals.test.ts` | second decision is 409 |
| A3 | isolation | `isolation.test.ts` | cross-tenant |
| A4 | unit | `tests/unit/approval-kinds.test.ts` | no recipe manifest can mark a mandatory kind as no checkpoint |
| A5 | integration | approvals | no service scope can decide; `approvals:decide` not in `SERVICE_TOKEN_SCOPES` |
| A6 | integration | approvals | approved send is still denied by the gate when the contact opted out |
| A7 | integration | approvals | expiry cron cancels the run and no action occurs |
| A8 | integration | approvals | first message to a never-messaged contact creates a `first_message` approval |

## 16. Acceptance
SPEC-4-08-A1 Money actions wait for a person. A2 Decisions are final once. A3 Tenants are separate. A4 Mandatory checkpoints cannot be removed. A5 Machines cannot approve. A6 Approval never overrides consent. A7 Silence means no action. A8 First contact is always reviewed.

## 17. Rollout and rollback
Migration, routes, inbox, then agent and recipe integration. Rollback: redeploy previous build; pending approvals remain unactioned (safe default). Data lost: none.

## 18. Open questions
OPEN-QUESTIONS Q18 (money threshold), Q19 (who approves for a one-person client), Q20 (expiry default).
