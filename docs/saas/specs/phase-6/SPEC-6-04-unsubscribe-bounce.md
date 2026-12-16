# SPEC-6-04 Unsubscribe and bounce handling

```
Module: Unsubscribe, suppression, bounce and complaint handling   Spec id: SPEC-6-04
Phase: 6                          Status: draft
PRD ids: F-30, F-35, F-62         Known issues touched: none new
Depends on: SPEC-6-01             Amends: crm/src/server/email/events.ts behavior (spec only)
Approved by / date:
```

Code facts: `email_suppressions` exists (`db/schema/email.ts`: tenant_id, address lower-case, reason, provider_message_id, unique per tenant+address). `applyEmailEvent` suppresses on any `email.bounced` and on `email.complained`, then revokes email consent for matching contacts. `isEmailSuppressed(tenantId, address)` is checked by `sendEmailToContact` after the gate. Webhook route `/api/hooks/resend` maps only delivered, bounced, complained. `ConsentChannel` has `email` with no marketing or transactional purpose [code].

## 1. Purpose and non-goals
Make unsubscribe, bounce and complaint handling correct enough that marketing email is legal and safe from v1: a working one-click unsubscribe, immediate suppression, bounce type awareness, and a stream-aware suppression check.

Non-goals: preference centers with topics (v2); inbound reply handling; re-permission campaigns; sending a "we miss you" email to unsubscribed addresses (never).

## 2. Information flow
New rows E-5..E-8 in the flow map:
| Step | Writer | Table | Gate | Event |
|---|---|---|---|---|
| E-5 Recipient clicks unsubscribe link or mail client sends one-click POST | public route | `email_suppressions` (scope marketing), `consents` revoke | none (public, signed token) | `email.unsubscribed` |
| E-6 Hard bounce webhook | `applyEmailEvent` | `email_suppressions` (scope all), `messages` | signature | `message.status_changed` |
| E-7 Soft bounce webhook | `applyEmailEvent` | `email_soft_bounces` counter, `messages` | signature | `message.status_changed` |
| E-8 Complaint webhook | `applyEmailEvent` | `email_suppressions` (scope all), consent revoke | signature | `email.complained` |
Row A6 and any system-email row are unchanged: system stream ignores scope=marketing rows.

## 3. Data model
Migration `1101_email_suppression_scope.sql` (provisional).
`email_suppressions` add columns:
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| scope | text | no | 'all' | check in ('all','marketing') |
| source | text | no | 'provider' | check in ('provider','unsubscribe_link','one_click','manual','import','reply_stop') |
| broadcast_id | uuid | yes | | FK `email_broadcasts` when known |
Existing reasons stay (`bounced`, `complained`); add `unsubscribed`, `manual`, `invalid`. Backfill: all existing rows scope `all`, source `provider`. Precedence on conflict (existing unique tenant+address): `all` beats `marketing`; `complained` beats everything; a marketing unsubscribe never downgrades an `all` row. Re-subscribe: only by an explicit staff action on a contact with fresh recorded consent; a bounce/complaint row (`scope all`) cannot be lifted by re-subscribe, only by staff with a note.
New table `email_soft_bounces` (tenant_id, address, message_id, occurred_at, code; index tenant+address+occurred_at). Rule: 3 soft bounces to one address in 30 days promote to suppression `bounced` scope `all` [K, tune later].
New table `email_unsub_tokens` is NOT used: tokens are stateless HMAC (below), so nothing to store.
Token format: `base64url(tenantId.addressHash.broadcastId.issuedAt).hmac` using `EMAIL_UNSUB_SECRET` (new env, optional; absent means marketing sends refuse). No expiry (unsubscribe links must keep working; CAN-SPAM requires 30 days minimum [K]). Rollback: drop the three columns and the soft-bounce table; precedence logic reverts to old behavior (every row suppresses everything).

## 4. Tenant isolation and RLS
`email_suppressions` already tenant-scoped; keep forced RLS. The public unsubscribe route has no session, so it resolves tenant from the verified token and runs `withTenant({tenantId, role:'system'})`. `email_soft_bounces`: same policy as other tenant tables. Tests: `SPEC-6-04-A8` isolation (tenant A unsubscribing address X does not suppress X for tenant B); token for tenant A cannot be replayed to write a row for tenant B (HMAC covers tenant id).

## 5. API surface
| Route | Method | Auth | Input | Output | Errors | Rate limit |
|---|---|---|---|---|---|---|
| `/u/[token]` | GET | public | token | page naming the tenant with a "Confirm unsubscribe" button (scanners that prefetch links must not unsubscribe on GET) | 404 on bad token (same page for all failures, no oracle) | `RATE_LIMITS.publicToken` per IP |
| `/api/email/unsubscribe` | POST | public, signed token | `List-Unsubscribe=One-Click` form body (RFC 8058) and token in query | 200 empty | 400 | per IP + per token |
| `/u/[token]/done` | GET | public | token | confirmation naming the tenant, link to resubscribe request (staff-mediated) | | |
Idempotency: repeating the POST returns 200 and writes nothing new. Existing `/api/hooks/resend` unchanged in path; handler extended to read `bounce.type` (field name confirmed).
Scope: `email:suppressions:read` and `:write` (staff manual add/remove). MCP: `list_email_suppressions` read-only.

## 6. Events and jobs
Events: `email.unsubscribed` (tenantId, contactId?, address hash, broadcastId?), `email.complained`, `email.suppressed` (reason, scope). Emitted inside the transaction that writes the suppression. Subscribers: sequence engine exits enrollments for that contact (SPEC-6-03); broadcast sender skips queued recipients (SPEC-6-02); notification to owner on first complaint. Duplicate delivery: idempotent upsert, event emitted only when a row is created or upgraded. Queue: none new (webhook processor already queued via `ingestWebhook`).

## 7. Outbound and consent
Every marketing email is built with: `List-Unsubscribe: <https://portal.../api/email/unsubscribe?t=TOKEN>, <mailto:...>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers, plus a visible footer link and the tenant's physical address (from `email_senders.business_address`). Gate: marketing sends call `checkOutbound` with `channel: email, module: email_marketing, purpose: 'marketing'`. Gate extension (spec for T6-A): `canContact` must treat email consent per purpose so a marketing unsubscribe does not stop an appointment confirmation (OPEN Q-4). Consent basis for marketing: recorded email marketing consent or documented existing-customer relationship (OPEN Q-5); lists imported without consent are refused (PHASE-6 failure modes).
Order inside the send path: gate -> `isEmailSuppressed(tenant, address, stream)` -> domain check (6-01) -> provider.

## 8. Flags and kill switches
`EMAIL_UNSUB_SECRET` must be set or marketing sends refuse. No separate flag; follows `email_marketing` module and `OUTBOUND_ENABLED`. The unsubscribe routes work even when outbound is off (a link in an old email must still work).

## 9. Provider contract
Resend events handled (event list confirmed 2026-12-16: `email.sent, delivered, delivery_delayed, bounced, complained, suppressed, failed, opened, clicked, received, scheduled`): delivered, bounced, complained; `delivery_delayed` and `suppressed` (Resend's own suppression) logged and, for `suppressed`, mirrored into `email_suppressions` source `provider`; others ignored. `email.bounced` carries `bounce.type` with values "Permanent" and "Temporary" (docs examples) plus `bounce.subType` (e.g. Suppressed, MessageRejected), `bounce.message` and `bounce.diagnosticCode`. Mapping: Permanent -> hard (suppress scope all); Temporary -> soft counter; any other or missing type -> treated as soft, logged. The full list of type values was not on the page read [K]. Signature check unchanged (Svix, 300 s tolerance). Unknown type -> `ignored_event` 200. Stub: `FakeEmailProvider` gets `simulateEvent(kind, address)` for tests. Replay: processed by `webhook_events` external id (svix-id).

## 10. UI states
Public pages (unauthenticated, tenant-branded, English v1):
- Confirm: "Stop emails from {Business name}? You will no longer get marketing email at {masked address}. You will still get messages about appointments and service you asked for." Button "Unsubscribe".
- Done: "You are unsubscribed from {Business name} marketing email."
- Error/bad token: "This link is not valid. If you keep getting email you do not want, reply to the email or contact {Business name}."
- Already unsubscribed: same Done page.
- Phone width: single column, button 48 px. AA contrast, no JS required.
Staff UI: contact page shows "Email: unsubscribed {date}" or "Email: bounced" chips and the suppression history; Settings > Email > Suppressions list with search, add (manual) and remove (needs note). States: loading, empty ("No suppressed addresses"), error, no permission, module off.

## 11. Failure modes
| Fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Resend down | n/a (inbound webhook retried by Resend [K]) | | provider | none | |
| Duplicate webhook | nothing | dedupe | n/a | | |
| Worker crash mid-event | event retried by webhook queue | | pg-boss | monitor | |
| Tenant suspended | links still work | | | | |
| Bad token | generic invalid page | rate-limit counter | | | |
| Mail scanner prefetches GET | no unsubscribe (needs POST/confirm) | | | | |
| Address in different case or with `+tag` | normalized to lower-case; `+tag` kept as distinct address | | | | |
| Complaint on an address with no matching contact | suppression row still written | | | | |

## 12. Security and privacy
Data: email addresses (PII) in suppressions; keep indefinitely (suppression must outlive contact deletion; delete-on-request stores only a salted hash for suppression match [K, counsel]). Secret `EMAIL_UNSUB_SECRET` in env/`tenant_secrets` platform-level. Never log token or full address (mask `a***@d***.com`). Public routes rate limited; constant response for invalid tokens.

## 13. Compliance
CAN-SPAM: honor opt-out within 10 business days (we do immediately), unsubscribe mechanism works 30 days after send, no fee or login required, physical address, accurate headers [K, counsel review KI-002]. RFC 8058 one-click for Gmail/Yahoo bulk sender rules [K]. State laws and CASL are out of scope while outreach is US-only. Counsel list: wording of the unsubscribe page, the contact-deletion-versus-suppression retention rule.

## 14. Observability
Metrics: unsubscribes, hard/soft bounces, complaints per tenant per day. Log events `email.suppressed`. Alert: first complaint for a tenant, any suppression spike (> 3x trailing average). Admin screen: client detail > Email deliverability (shared with SPEC-6-06). Runs viewer shows webhook-driven runs.

## 15 and 16. Acceptance and test plan
| Id | Acceptance | Level / file |
|---|---|---|
| SPEC-6-04-A1 | A hard bounce suppresses the address for the tenant (scope all) and no later broadcast includes it | flow, `crm/tests/flow/email-bounce.test.ts` |
| SPEC-6-04-A2 | The unsubscribe link works without sign-in and lands on a confirmation that names the tenant | e2e, `crm/tests/e2e/unsubscribe.spec.ts` |
| SPEC-6-04-A3 | A GET on the link alone does not unsubscribe; only the confirm POST does | integration |
| SPEC-6-04-A4 | A one-click POST with a valid token suppresses marketing scope and revokes marketing consent; a second POST changes nothing | integration |
| SPEC-6-04-A5 | After a marketing unsubscribe, a system-stream email (appointment confirmation) to the same address is still allowed | integration |
| SPEC-6-04-A6 | A soft bounce does not suppress; the third in 30 days does | unit |
| SPEC-6-04-A7 | A complaint suppresses scope all and revokes email consent for matching contacts | integration |
| SPEC-6-04-A8 | Unsubscribing an address in tenant A leaves tenant B unaffected; a token cannot be replayed across tenants | isolation |
| SPEC-6-04-A9 | Every marketing email carries List-Unsubscribe, List-Unsubscribe-Post and the physical address; a send without a business address is refused | unit |
| SPEC-6-04-A10 | A bad or tampered token returns the same generic page as an unknown one | unit |
| SPEC-6-04-A11 | Suppression precedence: marketing never downgrades `all`; complained beats bounced | unit |

## 17. Rollout and rollback
Migration 1241 first, deploy with behavior behind `email_marketing` off (old bounce behavior preserved for the system stream: any bounce still suppresses). Real-provider smoke test: send to a Resend test mailbox [K] and a Kynetic-owned inbox, unsubscribe via link, bounce via Resend's bounce simulator address [K]. Rollback: revert deploy; migration is additive and safe to leave.

## 18. Open questions
Q-4 (consent purpose in `canContact`), Q-5 (marketing consent basis for existing customers), Q-6 (suppression retention after delete-on-request).
