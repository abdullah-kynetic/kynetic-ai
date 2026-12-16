# SPEC-6-03 Email sequences

```
Module: Email steps in the workflow engine   Spec id: SPEC-6-03
Phase: 6                          Status: draft
PRD ids: F-30, F-81 (follow-up)   Known issues touched: none new
Depends on: SPEC-6-01, 6-04, 6-05, Phase 4 gated send endpoint (S4 Stage 1)   Amends: none
Approved by / date:
```

Code facts: `outbound/sequences.ts` `enrollInSequence` enrolls via `automations`, `automation_steps`, `automation_runs` and returns `not_available` when no sequence exists; `automations/` holds `quote-followup-steps.ts`, `reactivation.ts`, `rules.ts`, `worker.ts`; `sendEmailToContact` is the single email dispatch [code]. DN-06 (12-15): n8n runs client automations for the first few clients and the portal gates every send; the portal engine replaces it later. This spec therefore defines the email step ONCE, as a portal capability, so both engines call the same code. It does not build a second engine.

## 1. Purpose and non-goals
Add an "email" step type with the same semantics to whichever engine runs a recipe: a templated marketing or system email to one contact, gated, suppression-checked, idempotent, and cancelled when the contact unsubscribes, replies, bounces or opts out.

Non-goals: building the visual workflow builder (SPEC-4-05); its own scheduler or delay system (uses pg-boss delays / n8n wait); agent-written emails (SPEC-4-07, checkpoint first); sequences for Kynetic prospecting (human-dialed, D-007).

## 2. Information flow
Rows E-16..E-18: step executes -> portal send endpoint (`messages:send`, S4) or in-portal step handler -> `sendEmailToContact` -> `messages` row with `automation_run_id` and `step_key`. Exit events (`email.unsubscribed`, `email.suppressed`, inbound reply once Phase 1/inbox exists, `consent.revoked`) cancel pending steps for that contact.

## 3. Data model
Migration `1103_email_templates_and_step_links.sql (one file with SPEC-6-05)` (provisional; shared with 6-05 if the same thread builds both).
`messages` add nullable `automation_run_id uuid`, `automation_step_key text`, `template_id uuid`; unique partial index on (automation_run_id, automation_step_key) where both not null (exactly-once per step). `automation_steps.config` (jsonb, existing) validated for type `email`: `{templateId, stream: 'marketing'|'system', senderId?, subjectOverride?, requireConsent: true}`; no new table. Rollback: drop the three columns and index (history of which automation sent a message is lost).

## 4. Tenant isolation and RLS
No new table. Existing RLS on `messages` and `automation_*` apply. Test `SPEC-6-03-A6`: a step config referencing a template or sender of another tenant is rejected and sends nothing.

## 5. API surface
Portal side: the S4 send endpoint gains `channel: email` with fields `{contactId, templateId, stream, idempotencyKey, runId, stepKey}`; returns decision `{allowed, ruleCode, ruleVersion}` like SMS. Scope `messages:send` (S4) plus `email:send` for email specifically. Errors: BLOCKED (with reason code), TEMPLATE_NOT_FOUND, SENDER_NOT_VERIFIED, VALIDATION_FAILED. Idempotency key required. Rate limit per token. MCP: none (sending is not exposed to MCP, Q-9).

## 6. Events and jobs
Event `email.sequence_step_sent` (tenantId, runId, stepKey, messageId). Cancel subscriber on `email.unsubscribed`, `email.suppressed`, `consent.revoked`, `contact.deleted`: marks the contact's pending runs `cancelled` with reason; idempotent. Delay jobs reuse the engine's (pg-boss `automation.step` or n8n wait). A run whose step is blocked by the gate records `blocked: <reason>` and either retries at `retryAt` (quiet hours) or ends the run for permanent reasons (suppressed, no consent).

## 7. Outbound and consent
All sends via `checkOutbound` with module `email_marketing` (marketing stream) or the owning module for system emails; purpose `marketing` or `sequence`. n8n holds no Resend key (Stage 1 rule 1). First message to a new audience in a recipe needs a human checkpoint only when the step is agent-authored (SPEC-4-08); templated steps do not.

## 8. Flags and kill switches
Same as 6-02 (`EMAIL_BROADCASTS_ENABLED` is renamed in the build to `EMAIL_MARKETING_ENABLED` covering broadcasts and sequences, OPEN Q-13), module `email_marketing`, `OUTBOUND_ENABLED`, per-recipe `enabled` flag in `automations.enabled`.

## 9. Provider contract
Same adapter as 6-02. Exactly-once: Resend `Idempotency-Key = runId:stepKey`.

## 10. UI states
Until the builder exists (SPEC-4-05), steps are configured by staff via recipe settings; the client sees a read-only "Email follow-up" timeline per contact (loading, empty "No automated emails sent to this contact", error, module off, no permission). Contact page shows each step with sent/blocked/skipped and the reason in plain words ("Skipped: unsubscribed"). Phone width: timeline stacks.

## 11. Failure modes
| Fails | Result |
|---|---|
| Duplicate trigger | second run refused by unique index |
| Contact unsubscribes between steps | pending steps cancelled, none sent |
| Template deleted mid-run | step fails `TEMPLATE_NOT_FOUND`, run paused, owner notified |
| Gate quiet-hours deny | reschedule to `retryAt` |
| Provider outage | transient retry per queue policy |
| n8n retries a call | idempotency key returns the first result |
| Loop (step triggers its own event) | engine loop guard (SPEC-4-04) |

## 12. Security and privacy
Template merge fields whitelisted (6-02). Message body stored per retention decisions. n8n gets scoped per-client token only.

## 13. Compliance
As 6-04 for marketing stream; system-stream steps (appointment reminders) are transactional and exempt from unsubscribe but must not carry promotional content [K, counsel].

## 14. Observability
Each step is a run step in the Runs viewer with decision, rule code and rule version. Alert on a run stuck > 24 h.

## 15 and 16. Acceptance and test plan
| Id | Acceptance | Level / file |
|---|---|---|
| SPEC-6-03-A1 | Running the same step twice with one key sends one email | integration, `crm/tests/integration/email-sequence.test.ts` |
| SPEC-6-03-A2 | An unsubscribe between step 1 and step 2 cancels step 2 | flow |
| SPEC-6-03-A3 | A denied gate decision returns the rule code and sends nothing | integration |
| SPEC-6-03-A4 | A call with no key (n8n bypass attempt) is rejected, and no code path sends outside the endpoint | guard |
| SPEC-6-03-A5 | Quiet-hours deny reschedules to `retryAt` | unit |
| SPEC-6-03-A6 | Cross-tenant template or sender in a step is rejected | isolation |
| SPEC-6-03-A7 | The same step config yields the same result when invoked from the portal engine handler and from the HTTP endpoint | integration |

## 17. Rollout and rollback
Ships behind flags after Stage 1 send endpoint exists. Smoke test: one recipe with two steps to two Kynetic-owned addresses. Rollback: flag off.

## 18. Open questions
Q-9, Q-13. Blocking: the S4 gated send endpoint spec must exist (dependency, not a question).
