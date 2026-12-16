# Phase 1 build notes: T1-A messaging core (2026-12-16)

Branch `claude/t1-a-messaging-core`. Stub mode only: no Twilio calls, no secrets, no sends. Migrations 1115 to 1120 (T1-A range 1115-1139; T1-C holds 1110-1114, so the spec numbers 1110 to 1119 were shifted by +5 to 1115 to 1120, and 1-04/1-05 share 1118, 1-06 and 1-11 settings share 1119).

## Built
- SPEC-1-01 `messaging/accounts.ts`, table `tenant_sms_accounts`, flag `TWILIO_SUBACCOUNTS_ENABLED` (env.ts, default off), queue names `messaging.provision` and `messaging.price_fetch` declared in `jobs/queues.ts`.
- SPEC-1-02 `messaging/numbers.ts`, `phone_numbers` extended, one active sms number per tenant (unique partial index).
- SPEC-1-03 `messaging/a2p.ts`, `a2p_registrations`, CHECK on `phone_numbers.a2p_status`.
- SPEC-1-04 ambiguous and unknown-sender storage, media fields (`twilio-events.ts`).
- SPEC-1-05 `adapters/sms/twilio-errors.ts`, error class, segments, carrier opt-out (21610) becomes a consent revoke.
- SPEC-1-06 START handling, reply templates (`messaging/templates.ts`), 60 second reply loop control.
- SPEC-1-11 `messaging/cost.ts` (estimate at send, month usage, cap decision, 80 percent warning, price true-up), `messaging/segments.ts`, `messaging_rates` (seed values are estimates, [K] verify).
- Tests: `tests/integration/messaging-core.test.ts`, `tests/unit/messaging-core.test.ts`; ids in test titles.

## Not built, and why (questions for the coordinator)
1. SPEC-1-04-A5 (per-tenant webhook token verification): blocked on OQ-1-04-1 (Abdullah decides where verification runs).
2. SPEC-1-11-A1 gate refusal: `outbound/gate.ts` is owned by P0-22. `smsCapDecision(tx, tenantId, now, {replyToInbound})` in `messaging/cost.ts` is ready and tested; P0-22 (or the next gate thread) must call it for `channel='sms'` and deny `spend_cap`, and call `maybeWarnCap80` from `monitor.check`. A6 (opt-out confirmation allowed at the cap) is tested at decision level only.
3. SPEC-1-05-A6 (reconcile job for messages stuck in `sent`): needs a provider fetch-status method not in the spec's interface. Not built. `getMessageCost` exists on the fake only.
4. SPEC-1-06-A8 (contact merge keeps opt-outs, no consent): lives in `contacts/`, outside this scope. Not built.
5. Real Twilio `SmsAccountProvider` (HTTP): deliberately not written (stub only, counsel and a named yes first). Only `FakeSmsAccountProvider` exists.
6. Worker handlers for the two new queues, the staff screen row, the `messaging.provision` permission and the admin server actions: not wired (`worker.ts`, nav and admin files are outside scope).
7. SPEC-1-09 quiet hours: deferred by the coordinator (edits the gate).
8. `phone_numbers` has a partial unique index (one sms number per tenant). Production data was not inspected; run `select tenant_id, count(*) from phone_numbers where purpose in ('sms','voice_sms') and released_at is null group by 1 having count(*) > 1` before deploy.
