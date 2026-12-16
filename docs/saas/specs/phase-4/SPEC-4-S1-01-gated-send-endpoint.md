# SPEC-4-S1-01: Gated send endpoint (`messages:send`)

```
Module: Gated send endpoint         Spec id: SPEC-4-S1-01
Phase: 4 (Stage 1, DN-06)            Status: approved
PRD ids: F-47 (manual message), F-70 (modules)   Known issues touched: KI-002, KI-037
Depends on: SPEC-1-xx autonomy settings (S1 thread), O-1 run recorder   Amends: PHASE-4-WORKFLOWS-AGENTS.md "Stage 1"
Approved by / date: Abdullah, 2026-12-15 (thread message, 7:15 PM PT)
```

Facts below are read from the code on branch `main` at ddddacf unless marked [K] (unverified) or [proposal].

## 1. Purpose and non-goals
n8n (and later the portal engine and agents) must be able to ask "send this text or email to this contact" without holding any provider key. This endpoint is that single door. It wraps the existing send path (`messaging/sms.ts` `sendSms`, `messaging/email.ts` `sendEmailToContact`), which already calls `checkOutbound` (`outbound/gate.ts`), and returns the gate decision to the caller in a stable shape.
Non-goals: no phone calls (call placement stays in the Alex/voice path, SPEC-4-S1-01 may add `channel: "call"` later under its own spec); no bulk or broadcast send (Phase 6 owns that); no bypass flag of any kind; no reply-to-inbound shortcut (`replyToInbound` is never accepted from the API); no provider keys in n8n; no change to the gate rules themselves.

## 2. Information flow
Relevant flow-map rows: outbound message (any module -> gate -> adapter -> `messages` row -> `activities` row) and inbound webhook. Changes: a new writer, "n8n via service API", enters before the gate.
1. n8n receives a signed event (SPEC-4-S1-02), decides to send, and calls `POST /api/service/messages/send` with its per-client token.
2. Route: `withServiceAuth` (scope `messages:send`) -> `runIdempotent` -> `sendSms` or `sendEmailToContact` with `actor {type:'automation', id:<recipe key>}`.
3. Gate: `checkOutbound` (env kill switch, shop away, portal pause, tenant kill, suspended, spend cap (calls only), module off, Alex paused, A2P not approved, caps, then `canContact`: consent, DNC, quiet hours).
4. Writes: `messages` row (sent or failed), a "blocked: reason" activity row on deny (existing), `service_idempotency` row, one run step (O-1).
5. Event emitted: `message.sent` / `message.blocked` [proposal], with `payload.origin = 'service-api'` so the n8n subscriber does not echo it back (`integrations/n8n.ts` already skips that origin).

## 3. Data model
No new business table. Additions:
- `service_tokens.scopes` already holds scope strings; adding `messages:send` is code only (see 5).
- New column on `messages` [proposal]: `source_run_id uuid null` (the O-1 run that caused it) and `source_recipe text null`. Index on `(tenant_id, source_run_id)`. Backfill: null. Rollback: drop both columns.
- Migration: next free number at build time (after 1099; other Phase threads reserve numbers, see OPEN-QUESTIONS Q1). File name `NNNN_messages_source_run.sql`.
- `GATE_RULES_VERSION`: a constant in `outbound/types.ts` [proposal], bumped by hand whenever any rule in `gate.ts` or `consent` changes; a test pins it to a hash of the rule list so a change without a bump fails.

## 4. Tenant isolation and RLS
No new table, so no new policy. `messages` is already tenant-scoped with forced RLS; the route runs in `withServiceTenant`, so the tenant comes from the token, never the body. Test `SPEC-4-S1-01-A6`: a token for client A sending to a contact id of client B returns 404 and writes nothing in B.

## 5. API surface
`POST /api/service/messages/send`
- Auth: client service token with scope `messages:send` (new in `SERVICE_TOKEN_SCOPES`, `service-auth/scopes.ts`; new row in the "Messages" group of `scope-groups.ts`, whose hint "Sending is not offered yet" is rewritten). Admin key: refused with 403 until Abdullah decides (OPEN-QUESTIONS Q2).
- Headers: `Authorization: Bearer`, `Idempotency-Key` (8-128 url-safe chars, required, `runIdempotent`; same key same bytes replays; same key different bytes is 409; records purged after 24h).
- Input (zod `strictObject`):
  `contactId uuid`, `channel 'sms'|'email'`, `body string 1..1000 (sms) | 1..5000 (email)`, `subject string 1..200 (email only)`, `module` one of the automation modules `quote_followup|after_hours|missed_call_textback|reactivation|followup_bundle` (never `crm`, never `alex_core`), `purpose string<=64`, `recipe string<=64`, `runId uuid optional`, `correlationId uuid optional`, `dryRun boolean default false`.
- Output (HTTP 200 for both outcomes; the business answer is data, the HTTP status is for protocol errors):
  `{ ok:true, data:{ decision:'allowed'|'denied', reason:null|<gate reason code>, reasonText:null|<plain words>, retryAt:null|<iso>, ruleVersion:<GATE_RULES_VERSION>, status:'sent'|'blocked'|'failed'|'dry_run', messageId:null|uuid, replayed:boolean } }`
- Errors: 400 validation (`ValidationError`), 401 token, 403 scope or admin key, 404 contact not in tenant, 409 idempotency conflict, 429 rate limit, 503 service API stop-all switch (`serviceApiEnabled`). A provider failure after an allow is `status:'failed'` in a 200, never a retry hint that could double-send; the caller retries only with the same Idempotency-Key.
- `dryRun:true` calls `checkOutbound` with `audit:false` (existing option) and sends nothing; it never writes a blocked activity row. Used by the recipe tests and by the SOP "would this send" step.
- Rate limit: new `RATE_LIMITS.serviceSend` 30 per minute per tenant [proposal], on top of `serviceWrite`.
- MCP tool: `send_message` (see SPEC-4-10 for the decision on exposure).

## 6. Events and jobs
Emits `message.sent` and `message.blocked` (version 1, ids only, inside the same transaction as the write via `emitEvent`). Subscribers: the n8n push (skips `origin: service-api`), the O-1 recorder. No new queue: the send is synchronous inside the request so the caller sees the decision. A worker crash after the provider accepted and before the `messages` row commit is the known double-send window; it is covered by section 11.

## 7. Outbound and consent
This endpoint is an outbound path and goes through `checkOutbound` through the existing send functions, never a provider adapter directly. Consent basis: the contact's own consent or inquiry per `canContact`; DN-13 says the AI contacts only a client's own consenting leads. The autonomy settings (SPEC-1 autonomy section) decide whether automation sends are allowed at all for the client; the endpoint reads them and denies with reason `autonomy_off` [proposal, depends on S1 spec] before the gate. `OUTBOUND_ENABLED=false` makes every call `denied: outbound_disabled`, which is the state tonight and in staging.

## 8. Flags and kill switches
`OUTBOUND_ENABLED` (env, wins always), portal pause (`platform_settings.outbound_paused`), tenant kill (`tenant_modules` 'platform' config `outbound_kill_switch`), service API stop-all switch, per-client token revoke, module flags. New flag: none. Default for the new scope: off (a token gets it only when the owner ticks it).

## 9. Provider contract
No new adapter. Uses `SmsProvider` / `EmailProvider` as today; stub mode (`PROVIDER_MODE=stub`) records the same shape. Error mapping: `ProviderError` -> `status:'failed'` with `errorCode`.

## 10. UI states
Token page: the Messages group shows a `messages:send` tick-box with plain text "Lets this connection send texts and emails. Every send is still checked for consent, quiet hours and your pauses." States: scope off (default), scope on, token revoked. Run detail (O-1) shows the decision step. Phone width: tick-box rows stack. WCAG 2.2 AA. No other new screen.

## 11. Failure modes
| What fails | Caller sees | Logged | Retry | Alert | Hand repair |
|---|---|---|---|---|---|
| Provider down | `status:'failed'` | run step + `messages.status=failed` | caller, same key | `monitor.check` failed-send rate | resend from contact page |
| Duplicate request | same response, `replayed:true` | none | n/a | none | n/a |
| Crash after provider accept, before commit | retry with same key re-sends once [risk] | run step missing | n/a | reconciliation job compares provider ids to `messages` [proposal, KI to open] | mark manually |
| Tenant over spend cap | denied `spend_cap` (calls only today) | blocked activity | no | existing notice | raise cap |
| Tenant suspended | denied `tenant_suspended` | blocked activity | no | none | unsuspend |
| Bad input | 400 | none | fix | none | n/a |
| Quiet hours or timezone edge | denied `quiet_hours` with `retryAt` | blocked activity | caller waits to `retryAt` | none | n/a |

## 12. Security and privacy
Body text is stored in `messages` as today (retention per DN-22 follow-up for bodies). Request logging never prints `body`. n8n must not log it either (SOP rule). Token carries only `messages:send`-style scopes it was given. Secrets: none new.

## 13. Compliance
TCPA, 10DLC (`sms_not_approved` until a number is approved), CAN-SPAM (email unsubscribe and suppression, `isEmailSuppressed`), state quiet-hour windows (`STATE_RULES`). Counsel timing: DN-09, KI-002. Real sends stay off until counsel answers and Abdullah gives a named per-client go-live yes.

## 14. Observability
Each call is a run step under the caller's `runId` (or a new run, kind `service.send`). Metrics: sends by decision and reason per recipe. Alert: denied-rate spike, failed-rate spike. Screen: Runs viewer.

## 15. Test plan
| Test id | Level | File [proposal] | Asserts |
|---|---|---|---|
| A1 | integration | `tests/integration/service-send.test.ts` | opted-out contact gives `denied`, `reason` set, no provider call (spy), blocked activity row |
| A2 | integration | same | same Idempotency-Key and body sends once, second call `replayed:true` |
| A3 | integration | same | same key different body is 409 |
| A4 | integration | same | `OUTBOUND_ENABLED=false` gives `outbound_disabled` and zero provider calls |
| A5 | unit | `tests/unit/service-send-schema.test.ts` | `module:'crm'`, unknown fields, `replyToInbound`, oversize body rejected |
| A6 | isolation | `tests/integration/isolation.test.ts` | cross-tenant contact is 404 |
| A7 | flow | `tests/flow/n8n-cannot-bypass-gate.test.ts` | with no provider keys in the n8n fixture, the only path to a `messages` row with `status=sent` runs through the route; grep guard: no `n8n/` workflow JSON contains a Twilio or Resend credential type |
| A8 | unit | `tests/unit/gate-version.test.ts` | `GATE_RULES_VERSION` equals the pinned hash |
| A9 | integration | service-send | `dryRun:true` sends nothing and writes no blocked row |
| A10 | integration | service-send | admin key is 403 |

## 16. Acceptance
- SPEC-4-S1-01-A1 A denied send returns the rule code and plain reason and calls no provider.
- A2 A repeated request with the same key creates one message.
- A3 Reusing a key for different content is refused.
- A4 With the global kill switch off, no send leaves in any mode.
- A5 The endpoint cannot be used to send as a staff user, to reply-bypass, or under the `crm` module.
- A6 A token cannot reach another client's contact.
- A7 No path from n8n reaches a provider except through the route.
- A8 The rule version in every answer matches the code.
- A9 Dry run is side-effect free.
- A10 The admin key cannot send.

## 17. Rollout and rollback
Order: migration, code with scope present but no token holding it, tests green, staging smoke in stub mode, Abdullah ticks the scope per client later. Deploy runbook `docs/runbooks/deploy.md` (needs a named yes). Rollback: revoke the scope from tokens, redeploy previous build, drop the two columns. Data lost: the `source_*` columns only.

## 18. Open questions
OPEN-QUESTIONS Q1 (migration numbering), Q2 (admin key may send?), Q3 (autonomy flag name), Q4 (double-send reconciliation job).
