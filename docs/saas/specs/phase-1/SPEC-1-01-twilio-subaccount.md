# SPEC-1-01: Twilio subaccount per tenant

```
Module: Twilio subaccount per tenant      Spec id: SPEC-1-01
Phase: 1                                  Status: draft
PRD ids: F-74, F-30                       Known issues touched: KI-002 (counsel)
Depends on: Phase 0 exit, DN-04 (decided: A)   Amends: PROVIDER-SPECS.md (Twilio), docs/SECURITY.md 3.6
Approved by / date:
```

Evidence tags: [code] = read in the file named. [K] = not verified, check against current Twilio docs and a test subaccount before building. Migration numbers are provisional (see INDEX.md).

## 1. Purpose and non-goals
Give every tenant its own Twilio subaccount when it enters `Building`, so numbers, A2P registration, usage and webhooks are separated per business (DN-04 option A). Store the subaccount SID and auth token encrypted, readable only by the worker. Suspend on suspension, close on offboard.

Non-goals: buying numbers (SPEC-1-02), carrier registration (SPEC-1-03), any send (the gate and `messaging/sms.ts` stay the only path). No voice setup (Phase 2/ElevenLabs path is separate). No use of the Kynetic main account for a client's traffic after cutover.

## 2. Information flow
Flow map rows: C5 (number purchase, registration, MISSING) gains its first step; C1 to C4 change because the adapter must use per-tenant credentials. Today (a single Twilio account from env) [code `messaging/provider.ts`, `env.ts` TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN].

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| 1 Tenant moves to Building (client lifecycle, `client-lifecycle.ts` schema) | admin action | `tenants` | none | module `messaging_core` on | `tenant.stage_changed` [K name] |
| 2 Subaccount create job | worker | `tenant_sms_accounts`, `tenant_secrets` | Twilio `Accounts` API | `TWILIO_SUBACCOUNTS_ENABLED` (new, default off) and `PROVIDER_MODE` | `messaging.account_created` |
| 3 Suspend / close | worker | `tenant_sms_accounts` | Twilio | same | `messaging.account_suspended`, `messaging.account_closed` |

## 3. Data model
Migration `1110_tenant_sms_accounts.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b).

`tenant_sms_accounts`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| tenant_id | uuid | no | | FK `tenants(id)` ON DELETE RESTRICT; UNIQUE (one active account per tenant) |
| provider | text | no | 'twilio' | CHECK = 'twilio' |
| account_sid | text | yes | | set once created; UNIQUE when not null; CHECK `^AC[0-9a-f]{32}$` |
| status | text | no | 'not_created' | CHECK in (not_created, creating, active, suspended, closed, failed) |
| friendly_name | text | no | | `kynetic-<tenant slug>`; never the client's legal name [K: Twilio shows it on invoices] |
| last_error | text | yes | | provider error code and short message, no secrets |
| created_at, updated_at | timestamptz | no | now() | |
| closed_at | timestamptz | yes | | |

The auth token is NOT a column here. It goes to `tenant_secrets` (`provider='twilio'`, `name='auth_token'`; SID also stored as `name='account_sid'` so the worker needs one lookup path) [code `secrets/store.ts`: `writeTenantSecret`, `readTenantSecret`, envelope encryption with key version].

Index: `tenant_sms_accounts_status_idx (status) WHERE status IN ('creating','failed')` for the repair job. Backfill: none; existing tenants stay on the shared account until SPEC-1-02 migrates their numbers (rows are created `not_created`, then created on demand). Rollback: `DROP TABLE tenant_sms_accounts` (secrets rows are removed by the rollback script by `provider='twilio'` and the two names).

## 4. Tenant isolation and RLS
Use `app_enable_tenant_rls` (the helper used in `drizzle/0003_baseline_ops.sql`) on `tenant_sms_accounts`, forced RLS. App role: SELECT only own row (status only, no sid shown to clients; a view `tenant_sms_account_status` hides `account_sid`). Worker role: ALL for its tenant. Platform context (`withPlatform`) reads all. `tenant_secrets` keeps its existing worker-only policy `tenant_secrets_worker` [code `0001_baseline_tenancy.sql:301`]; the app role cannot read tokens.
Tests: `isolation.test.ts` extension row for `tenant_sms_accounts` (A cannot read or write B); a test that the app role gets zero rows from `tenant_secrets`.

## 5. API surface
No public routes. Server actions (staff only, `can(actor,'messaging.provision')` new permission): `provisionTenantSms(tenantId)`, `suspendTenantSms`, `closeTenantSms`. MCP: none in v1 (Open question OQ-1-01-1). All are idempotent: provisioning an existing active account returns it.

## 6. Events and jobs
New queue `messaging.provision` in `jobs/queues.ts` (`retrying` policy, `short`): payload `{tenantId, action}`; singleton key `tenantId:action` so a double click makes one job. Exhausted retries leave `status='failed'`, write `last_error`, raise an in-app notification (`notify`) to staff and a `monitor.check` finding. Subscribers: none. Events emitted inside the same transaction as the status write via `emitEvent` [code].

## 7. Outbound and consent
This module sends nothing to any contact. The only outbound it causes is an API call to Twilio's account endpoint, which is provider administration, not a contact message, and does not pass `checkOutbound`. A grep test asserts no other file imports the Twilio account-management client (same pattern as SEC-T-13 for `adapters/sms/twilio.ts`).

## 8. Flags and kill switches
`TWILIO_SUBACCOUNTS_ENABLED` env flag, default false (added to the Phase 0 flag registry). Module key `messaging_core` in `tenant_modules` [new key, default off]. Created only by staff. With `PROVIDER_MODE=stub` (and `OUTBOUND_ENABLED=false`) the fake provider returns a fake `AC...` sid; no network.

## 9. Provider contract
New interface `SmsAccountProvider` next to `SmsProvider` in `adapters/sms/types.ts`:
`createSubaccount({friendlyName}) -> {accountSid, authToken}`, `setSubaccountStatus(sid, 'active'|'suspended'|'closed')`, `getSubaccount(sid)`. Real: Twilio `POST /2010-04-01/Accounts.json` with the main account credentials, `POST Accounts/{sid}.json Status=` [K: field names]. Stub: `adapters/sms/fake.ts` extended. Timeouts 10 s. Errors map through `ProviderError` [code `adapters/errors.ts`]: network and 5xx/429 transient; 401/403 config; 400 permanent. Replay rule: creation uses a stored `creating` row first, then `friendly_name` lookup before creating, so a crash after Twilio created the account but before we stored it re-attaches instead of creating a second one [K: list-by-friendly-name supported].
Webhook signing: callbacks for a subaccount number are signed with that subaccount's auth token, not the main token [K, confirm]. The current `TwilioSmsProvider.verified()` signs with one `cfg.authToken` [code `adapters/sms/twilio.ts`], so SPEC-1-04 must choose the token per receiving number.

## 10. UI states
Staff only, on the client build checklist (admin onboarding steps in `admin/onboarding-steps.ts` [code]; exact route [K]): row "Texting account". Loading: skeleton row. Empty (`not_created`): "Not created" + button "Create texting account". Creating: spinner "Creating with Twilio". Active: "Active, created <date>". Suspended: amber. Failed: red with `last_error` plain text and "Try again". No permission: row visible, button disabled with "Only Kynetic staff". Module off: "Messaging is not on for this client". Flag off: "Twilio subaccounts are switched off". Phone width: stacked. Tokens per `docs/DESIGN_SYSTEM.md`. WCAG 2.2 AA; status not by colour alone.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Twilio down | row "Creating", then Failed after retries | run step error (O-1) | 6 with backoff | staff notification | button "Try again" |
| Duplicate job | nothing | `already_active` step | n/a | none | none |
| Worker crash mid-job | stays `creating` | run left `running` then reaped | job retry; repair job finds `creating` older than 10 min | monitor rule | re-run job |
| Tenant over cap | n/a | | | | |
| Tenant suspended | row Suspended; sends already blocked by gate `tenant_suspended` | | | | unsuspend action |
| Bad input (no tenant slug) | validation error | | no | | fix tenant |
| Clock | n/a | | | | |
Token store fails after Twilio created the account: status `failed` with `account_sid` set; repair fetches the token again from Twilio [K: auth token retrievable by main account] or rotates it.

## 12. Security and privacy
Data classes: provider credentials (secret), no PII. Token only in `tenant_secrets` ciphertext; never in logs, run step payloads (O-1 `redact` key list includes `auth_token`, `AuthToken`), env or the UI. Deletion: closed account keeps the row (history), secret rows deleted at closure after the export window. Rotation: `rotatedAt` is already supported by `writeTenantSecret`.

## 13. Compliance
Carrier and Twilio account terms: each subaccount must belong to one business [K]. No TCPA question here. Counsel: none for this spec.

## 14. Observability
Every provisioning action is a run of kind `messaging.provision` (O-1) with steps create, store secret, set status. `monitor.check` rule: any account `failed` or `creating` over 10 minutes. Health: admin operations screen row count by status.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-01-A1 | integration | `tests/integration/messaging-subaccount.test.ts` | provision creates one row and two secrets; second call creates none |
| SPEC-1-01-A2 | integration | same | token never appears in any table except `tenant_secrets` ciphertext (scan `runs`, `run_steps`, `audit_log`) |
| SPEC-1-01-A3 | isolation | `isolation.test.ts` | A cannot read or write B's account row; app role reads no secrets |
| SPEC-1-01-A4 | integration | same | crash after Twilio create re-attaches by friendly name, one Twilio account |
| SPEC-1-01-A5 | integration | same | suspend and close change status; gate still denies sends for a suspended tenant |
| SPEC-1-01-A6 | guard | `tests/guards/` | only `adapters/sms/*` imports the account client |

## 16. Acceptance
- SPEC-1-01-A1 Provisioning twice creates exactly one subaccount and two secret rows for the tenant.
- SPEC-1-01-A2 The auth token appears nowhere in plaintext in the database or in any stored run step.
- SPEC-1-01-A3 Tenant A cannot read or write tenant B's `tenant_sms_accounts` row, and the app role cannot read `tenant_secrets`.
- SPEC-1-01-A4 A crash between the Twilio create and the local store results in one Twilio account after retry.
- SPEC-1-01-A5 Suspending a tenant's account sets status `suspended` and sends remain blocked.
- SPEC-1-01-A6 No file outside `adapters/sms/` imports the account-management client.

## 17. Rollout and rollback
Order: migration 1110, deploy with flag off, staging test with the stub, then one real test subaccount under a named yes (Phase 1 smoke). Runbook `docs/runbooks/deploy.md`. Rollback: flag off; `DROP TABLE`; delete secret rows by name. A rollback loses the link to any already-created Twilio subaccount (list them in the Twilio console by friendly name before dropping).

## 18. Open questions
OQ-1-01-1 Expose provisioning through MCP (admin key)? Recommended no until the build checklist flow is proven. Link: new, non-blocking. DN-04 decided A; Twilio cost per subaccount and lead times still to be priced from current Twilio docs (blocking for the smoke, not for the spec).
