# Provider specs

For each provider: what we use it for, the adapter, what exists today [code], what we need, failure behavior, and what must be verified live before a spec depends on it. Vendor behavior is [K] until verified against current vendor documentation; the first task of the owning phase is to read it and record URLs and dates here.

Adapter interfaces: `docs/ARCHITECTURE.md` section 7 and `crm/src/server/adapters/*` (SmsProvider, EmailProvider, CalendarProvider, voice, LLM). `PROVIDER_MODE=stub` is the default; every adapter has a stub that behaves deterministically for tests.

## Twilio (SMS, numbers, A2P)

| Item | Detail |
|---|---|
| Today | One Twilio account from env; number +16692660586; campaign CJUDEQY recorded as verified 2026-10-28 [docs, not rechecked]; no subaccounts, no number purchase, no registration code |
| Needed | Subaccount per tenant, number search and purchase, brand and campaign registration per tenant, inbound and status webhooks with signature validation, messaging service per tenant, opt-out handling |
| Errors to map | Carrier filtering, invalid number, unsubscribed recipient, queue overflow, account suspended, insufficient funds |
| Webhook security | Validate the provider signature header on every inbound and status callback; reject and store nothing on failure |
| Cost | Per segment, per number monthly, registration fees; capture on each message for caps and rebilling |
| Verify live first | Current ISV/subaccount registration flow, fees, approval times, rate limits per campaign type |
| Smoke | Test subaccount, one number, round trip with STOP and START |

## Voice (ElevenLabs agent through n8n today; Retell parked)

| Item | Detail |
|---|---|
| Today | Alex outbound via ElevenLabs through n8n on the VPS; the live agent `agent_8201m5afn2rbeb7v29xfkhh1pjef` must not be changed or invoked (hard rule) |
| Needed | Per-tenant agent config through the portal, inbound call routing, call result webhook with signature, recording retention |
| Decision pending | Whether voice stays through n8n or moves to direct calls from the worker; not decided, not part of Phase 0 |
| Verify live first | Current API, concurrency limits, per-minute cost, recording and consent features |

## Stripe (Phase 3)

| Item | Detail |
|---|---|
| Today | Nothing in code |
| Needed | Webhook ingest, customers, subscriptions, checkout or payment links, connected accounts (DN-02), refunds, disputes, test and live key separation in `tenant_secrets` or env |
| Never | Card numbers in our database or logs; state changes from redirect pages |
| Verify live first | Connect account types and platform requirements, fees, webhook retry behavior and event ordering, payout timing |
| Smoke | Test mode full cycle; live mode only under its own named yes |

## Email (Resend)

| Item | Detail |
|---|---|
| Today | Transactional and one-off sends through EmailProvider; key set on the VPS; real reset email delivered 2026-10-17 [docs] |
| Needed | Per-tenant domains, bulk sending policy confirmation, bounce and complaint webhooks, unsubscribe, suppression |
| Verify live first | Resend's policy and limits for marketing email; if blocked, DN-05 option B |

## Calendar (Cal.com now; own scheduler per DN-01; Google Calendar)

| Item | Detail |
|---|---|
| Today | CalendarProvider with one-way sync to Cal.com, flag off, never verified end to end (KI-027); reconcile queue `calendar.reconcile` no-ops unless enabled [code] |
| Needed | Google Calendar OAuth (tokens in `tenant_secrets`), conflict reads, event write-back; decide Cal.com keep or retire |
| Verify live first | Google OAuth app verification requirements for calendar scopes, token refresh rules |

## LLM (OpenRouter)

| Item | Detail |
|---|---|
| Today | Adapter exists, off, all models null; per-client LLM cap exists [code] |
| Needed | Model per agent step, cost capture per call, timeouts, structured output validation, fallback model, prompt and response storage with retention |
| Rule | All LLMs via OpenRouter [memory]; no tenant PII in prompts beyond what the recipe needs; logs hold ids only |

## Google Business Profile (reviews)

| Item | Detail |
|---|---|
| Today | Review request with a link; no feed back |
| Needed | Store the review link per tenant; optional reading of reviews through the official API if access is granted |
| Verify live first | Whether API access is available to us and under what approval; if not, link-only stays the design |

## Cloudflare and storage

R2 for recordings, files, backups under tenant key prefixes [code]; DNS and Pages for the marketing site. Not used for the core app (decision 2026-12-08).

## Provider change protocol

Any new provider or any change to how one is called: spec section 9 filled in, adapter and stub written first, signature verification test, error mapping table, smoke result recorded, kill switch in the flag registry.
