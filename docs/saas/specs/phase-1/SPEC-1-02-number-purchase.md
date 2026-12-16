# SPEC-1-02: Number purchase and assignment

```
Module: Number purchase and assignment    Spec id: SPEC-1-02
Phase: 1                                  Status: draft
PRD ids: F-74                             Known issues touched: none
Depends on: SPEC-1-01                     Amends: PHASE-1-MESSAGING.md data model sketch (see section 3)
Approved by / date:
```

## 1. Purpose and non-goals
Search, buy, assign and release a local number inside the tenant's subaccount, and record status and cost. Non-goals: A2P registration (SPEC-1-03), toll-free or short codes, number porting, voice routing to ElevenLabs.

## 2. Information flow
Flow map C5 (number purchase). Inbound routing already depends on `phone_numbers` through the SQL function `phone_number_tenant_lookup(e164)` [code `drizzle/0018_twilio_number_lookup.sql`], which returns the tenant for an unreleased number, and the gate and `messaging/sms.ts` read `phone_numbers.a2p_status` and `purpose` [code]. Nothing in `src/` inserts into `phone_numbers` today (grep of `insert(phoneNumbers)` returned none), so rows come from seed or SQL [K: confirm admin path].

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Search | staff action | none | Twilio AvailablePhoneNumbers (subaccount) | `TWILIO_SUBACCOUNTS_ENABLED` | none |
| Buy | job `messaging.provision` | `phone_numbers` | Twilio IncomingPhoneNumbers | same | `messaging.number_purchased` |
| Assign purpose | staff | `phone_numbers.purpose` | none | | `messaging.number_assigned` |
| Release (offboard) | job | `phone_numbers.released_at` | Twilio release | | `messaging.number_released` |

## 3. Data model
Decision: extend the existing `phone_numbers` table instead of creating the `tenant_numbers` table sketched in PHASE-1-MESSAGING.md. Reason: `phone_number_tenant_lookup`, `sms.ts`, `gate.ts`, `contact-policy/index.ts` and `admin/operations.ts` already read it [code]. Migration `1111_phone_numbers_provisioning.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b), additive only:
- `subaccount_id uuid NULL` FK `tenant_sms_accounts(id)`.
- `capabilities jsonb NOT NULL DEFAULT '{"sms":true,"mms":false,"voice":false}'`.
- `status text NOT NULL DEFAULT 'active'` CHECK in (reserved, active, releasing, released, failed).
- `purchased_at timestamptz NULL`, `monthly_cost_cents int NULL`, `purchase_cost_cents int NULL`, `last_error text NULL`.
- Existing columns unchanged: `e164` (global UNIQUE), `provider`, `provider_sid`, `purpose` (voice, sms, voice_sms), `a2p_status`, `released_at`.
Constraint: at most one active `sms` capable sending number per tenant in v1: unique partial index on `(tenant_id) WHERE purpose IN ('sms','voice_sms') AND released_at IS NULL` [open question OQ-1-02-1: a client may want two numbers]. Backfill: existing rows get `status='active'`, `subaccount_id` NULL (they live in the shared account). Rollback: drop the added columns and index.

## 4. Tenant isolation and RLS
`phone_numbers` already has tenant RLS via `app_enable_tenant_rls` [code `0003_baseline_ops.sql:397`]. New columns inherit it. Global e164 uniqueness leaks one fact across tenants (a duplicate insert error reveals the number exists); the buy flow therefore never inserts a number it did not just buy from Twilio, and the error is mapped to a generic message. Tests: `isolation.test.ts` already covers the table; add SPEC-1-02-A3 for the cross-tenant duplicate error text.

## 5. API surface
Server actions, staff only (`messaging.provision`): `searchNumbers({areaCode, contains?})` returns up to 20 candidates (no purchase); `buyNumber({tenantId, e164, purpose})`; `releaseNumber(id)`. Rate limit 10 searches per minute per staff user. Idempotency: buy uses key `buy:<tenantId>:<e164>`. Output never includes the Twilio SID to client roles.

## 6. Events and jobs
Purchase runs on queue `messaging.provision` (payload ids only). Retry policy as SPEC-1-01. Exhausted retry sets `status='failed'`, notifies staff. A `monitor.check` rule flags any number `releasing` over 1 hour.

## 7. Outbound and consent
No contact message. Purchasing a number is a provider administration action. A number cannot send until SPEC-1-03 sets `a2p_status='approved'` and the gate passes [code `gate.ts` sms_not_approved check].

## 8. Flags and kill switches
`TWILIO_SUBACCOUNTS_ENABLED` (default false). Per tenant module `messaging_core`. Spend guard: a purchase is refused when it would put the tenant's number rent above `tenant_messaging_settings.number_rent_cap_cents` (SPEC-1-11) [new].

## 9. Provider contract
`SmsAccountProvider` gains `searchLocalNumbers`, `buyNumber`, `releaseNumber`, executed with the subaccount credentials from `tenant_secrets`. Stub returns deterministic fake numbers in the 555 range. Errors: no inventory (permanent `no_inventory`), insufficient funds (config `provider_balance`), others per `ProviderError`. Webhook URLs set on purchase: voice not set; SMS inbound `APP_BASE_URL + /api/hooks/twilio/inbound` and status callback `/api/hooks/twilio/status` [code paths in `adapters/sms/twilio.ts`].

## 10. UI states
Staff build checklist row "Sending number". Loading skeleton; empty "No number yet" with area-code search; results list (number, locality); buying spinner; success shows number, "Registration: not started"; error shows the plain reason ("No numbers in that area code, try another"). No permission: disabled. Module off or flag off: explained. Phone width: single column. Client portal shows the number read-only on Settings.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Twilio down | "Try again" | run error | yes | staff | retry |
| Duplicate buy request | one number | `duplicate` step | n/a | none | none |
| Crash after Twilio bought, before insert | next run finds the number on the subaccount by e164 and inserts | step log | yes | monitor if >1h | reconcile job |
| Tenant over cap | refused with cap text | step | no | notice | raise cap |
| Tenant suspended | buy blocked | | | | |
| Bad e164 | validation error | | no | | |
| Clock | n/a | | | | |

## 12. Security and privacy
Data: business phone number (not PII of a person), provider SID. Retention: row kept after release for history. No secrets stored here.

## 13. Compliance
Number must be local and used for the tenant's own business messaging. Number ownership belongs to the Kynetic subaccount, not the client [K: carriers register the brand; confirm number-port rights for a client who leaves; list in counsel questions]. No other law in this spec.

## 14. Observability
Run kind `messaging.number` (O-1); cost on the run (`cost_cents`). Alert rule for `failed`/`releasing`.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-02-A1 | integration | `tests/integration/messaging-numbers.test.ts` | buy twice with the same key creates one row |
| SPEC-1-02-A2 | integration | same | a bought number routes inbound to its tenant through `phone_number_tenant_lookup` |
| SPEC-1-02-A3 | isolation | `isolation.test.ts` | cross-tenant duplicate e164 gives a generic error, no data leak |
| SPEC-1-02-A4 | integration | same | release sets `released_at`, lookup returns no tenant, gate denies `sms_not_approved` |
| SPEC-1-02-A5 | integration | same | purchase above the rent cap is refused |

## 16. Acceptance
- SPEC-1-02-A1 Buying the same number twice for one tenant produces one `phone_numbers` row and one Twilio purchase.
- SPEC-1-02-A2 After a purchase, an inbound webhook addressed to that number lands in the owning tenant only.
- SPEC-1-02-A3 Inserting a number owned by another tenant fails with a message that does not name the other tenant.
- SPEC-1-02-A4 A released number no longer routes inbound and the tenant cannot send from it.
- SPEC-1-02-A5 A purchase that would exceed the number rent cap is refused with a stored reason.

## 17. Rollout and rollback
Migration 1111 after 1110; flag off; stub tests; real purchase only in the Phase 1 smoke with a named yes. Rollback drops the new columns; purchased numbers stay on Twilio (note in rollback list; release them by hand or they keep billing).

## 18. Open questions
OQ-1-02-1 One sending number per tenant, or several (e.g. separate voice and text)? Non-blocking, default one. OQ-1-02-2 Who owns a number when a client leaves (port or release)? Needs counsel/commercial answer; blocks offboarding wording only.
