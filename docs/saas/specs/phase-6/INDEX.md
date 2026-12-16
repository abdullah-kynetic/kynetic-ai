# Phase 6 specs: email, PWA, field mode

Status: all draft, awaiting Abdullah's approval. Written 2026-12-16 by thread S6 from `PHASE-6-EMAIL-SOCIAL-PWA.md`, the decided email platform section (DN-05) and the current code under `crm/src/server/email`, `messaging/email.ts`, `adapters/email`, `outbound/gate.ts`. Nothing here has been built or run against Resend. Resend facts were checked against resend.com docs on 2026-12-16 (pages: webhooks event types and bounced event, send email, send batch, create domain, domains introduction, rate limit, pricing); those are marked confirmed. Facts still marked [K] could not be confirmed from those pages (OPEN-QUESTIONS Q-1).

| Spec | File | Migration (provisional) | Build thread | Depends on |
|---|---|---|---|---|
| SPEC-6-01 Sending domains | SPEC-6-01-sending-domains.md | 1240 | T6-A | none |
| SPEC-6-04 Unsubscribe and bounce handling | SPEC-6-04-unsubscribe-bounce.md | 1241 | T6-A | 6-01 |
| SPEC-6-02 Broadcasts | SPEC-6-02-broadcasts.md | 1242 | T6-A | 6-01, 6-04, 6-05 content |
| SPEC-6-06 Deliverability monitor | SPEC-6-06-deliverability-monitor.md | 1244 | T6-A | 6-02, 6-04 |
| SPEC-6-05 Email editor | SPEC-6-05-email-editor.md | 1243 (one file with 6-03) | T6-B | 6-01 |
| SPEC-6-03 Email sequences | SPEC-6-03-email-sequences.md | 1243 | T6-B | 6-01, 6-04, 6-05, Phase 4 gated send endpoint |
| SPEC-6-07 PWA | SPEC-6-07-pwa.md | none | T6-C | none |
| SPEC-6-08 Mobile field mode | SPEC-6-08-mobile-field-mode.md | 1245 | T6-C | 6-07, Phase 2 appointments |
| SPEC-6-09 Social planner | paragraph below | none | not scheduled | cut line |

Migration numbers are fixed by BUILD-EXECUTION section 1b: Phase 6 uses only 1240-1269.

## Design in one paragraph
Resend is the only email transport. The portal owns domains, senders, segments, templates, suppression, consent and the gate; Resend's own Audiences and Broadcasts products are not used, so isolation and suppression stay in our database (Q-7 asks Abdullah to confirm this reading of DN-05). Each tenant has two verified streams on separate subdomains (system, marketing). A marketing send passes in this order: `OUTBOUND_ENABLED` and flags, `checkOutbound` (module `email_marketing`, purpose `marketing`), suppression by stream scope, verified domain, provider. Unsubscribe is stateless and signed, one-click per RFC 8058, and the footer address is mandatory. Bounce and complaint webhooks reuse the existing signed route and `applyEmailEvent`, extended for hard versus soft bounces and stream scope. Sequences are one email step shared by n8n (through the gated send endpoint) and the future portal engine, so no second engine is built. The PWA is a manifest plus a small service worker with a self-unregistering kill switch and 24 hour per-user offline cache. Field mode is phone-first notes, photos and sign-off with an idempotent offline queue.

## Plan decision (Abdullah, 2026-12-16)
Specified against the Resend Free tier (3,000 emails per month, 100 per day, 3 domains). The platform budget, system-email reserve and the upgrade trigger are in SPEC-6-02; the domain-count limit is in SPEC-6-01; the admin budget view is in SPEC-6-06. Choosing and buying Pro or Scale is Abdullah's, nothing is purchased. Q-1b, Q-1c and Q-24 are closed on the recommended answers.

## New flags, env, module keys, gate reasons (all default off or absent)
Env: `EMAIL_DOMAINS_ENABLED`, `EMAIL_MARKETING_ENABLED` (broadcasts and sequences), `EMAIL_DELIVERABILITY_AUTOPAUSE` (default true), `EMAIL_PLATFORM_DAILY_LIMIT` (100), `EMAIL_PLATFORM_MONTHLY_LIMIT` (3000), `EMAIL_SYSTEM_RESERVE_DAILY` (40), `EMAIL_PLATFORM_DOMAIN_LIMIT` (3), `EMAIL_UNSUB_SECRET`, `EMAIL_LINK_SECRET` (or shared, Q-15), `PWA_ENABLED`, `FIELD_MODE_ENABLED`, `FIELD_VOICE_ENABLED`. Module keys: `email_marketing`, `field_mode`. Gate reasons: `email_domain_not_verified`, `email_paused`. Every outbound path stays blocked by `OUTBOUND_ENABLED=false` and `PROVIDER_MODE=stub`.

## Flow map rows to add (T6-A and T6-C update `INFORMATION-FLOW-MAP.md`; this thread did not)
E-1..E-21 (email), P-1 (PWA cache), F-1..F-4 (field). Each spec section 2 lists its rows.

## SPEC-6-09 Social planner (cut line, one paragraph only)
Recommended to defer. If a paying client demands it, build only scheduled posts to Facebook Pages, Instagram business accounts and Google Business Profile through their official APIs, one connection per tenant stored in `tenant_secrets` (or through the per-client Composio sub-account, DN-06 decision), with a human approval step before anything is published and no auto-generated reviews or engagement. Each network has app review, rate limits and policy changes that make it a standing maintenance cost [K]; it has no dependency on the other Phase 6 specs. No spec, data model or tests are written here; if kept, it gets a full SPEC-6-09 under this directory and its own approval first.

## Exit gate (from the phase plan, unchanged)
A broadcast with unsubscribe and bounce handling on a test list (stub plus one smoke test with Kynetic-owned inboxes under a named approval), and the app installed on a real phone (SPEC-6-07-A9, SPEC-6-08-A11 manual evidence).
