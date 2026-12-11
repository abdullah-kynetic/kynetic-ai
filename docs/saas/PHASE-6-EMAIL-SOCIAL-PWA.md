# Phase 6: Email marketing, social, installable app

Goal: broadcasts and sequences by email with legal unsubscribe handling, a mobile experience that installs on a phone, and (only if kept) a social planner. Estimate 4 to 6 weeks [proposal].

Entry: Phase 5 exit; DN-05 answered (Resend, see below). Today email is transactional only (Resend, one-off) and there are no broadcasts [audit].

## Specs

| Spec id | Module | Summary |
|---|---|---|
| SPEC-6-01 | Sending domains | Per-tenant sending domain, SPF, DKIM, DMARC records shown with copy buttons, verification status polling |
| SPEC-6-02 | Broadcasts | Segment (tags, stage, last contact), template, schedule, throttle, per-send gate check, suppression list |
| SPEC-6-03 | Sequences | Email steps in the workflow engine (Phase 4), not a second engine |
| SPEC-6-04 | Unsubscribe and bounce handling | One-click unsubscribe header and link, hard bounce and complaint webhooks suppress the address, physical address footer (CAN-SPAM [K]) |
| SPEC-6-05 | Email editor | Block editor with plain-text part, preview in common clients, link tracking with opt-out of tracking per tenant |
| SPEC-6-06 | Deliverability monitor | Bounce and complaint rates per tenant; auto-pause a tenant above thresholds |
| SPEC-6-07 | PWA | Manifest, service worker for shell and offline read of today's schedule and conversations, install prompt copy, push notifications decision (web push support varies on iOS [K]) |
| SPEC-6-08 | Mobile field mode | Tech-facing screens for visits, notes with voice-to-note (S16), photo capture, sign-off; ties to Track C |
| SPEC-6-09 | Social planner (optional, cut line) | Post scheduling to a few networks through their official APIs; recommended to defer unless a client demands it |

## Acceptance (examples)

| Id | Acceptance | Level |
|---|---|---|
| SPEC-6-04-A1 | A hard bounce suppresses the address for the tenant and no later broadcast includes it | flow |
| SPEC-6-04-A2 | The unsubscribe link works without sign-in and lands on a confirmation that names the tenant | e2e |
| SPEC-6-06-A1 | A tenant crossing the complaint threshold is paused and an admin alert is raised | flow |
| SPEC-6-07-A1 | The app installs on a test phone and the schedule loads offline | manual with recorded evidence |

## Failure modes

Domain verification stuck; provider rate limit; segment changes between schedule and send (resolve at send time and log the count); list import with no consent (refuse marketing sends without recorded consent).

## Exit gate

A broadcast with unsubscribe and bounce handling on a test list, and the app installed on a real phone.

## Email platform (decided 2026-12-11, DN-05)
- **Provider:** Resend for all portal email. No second provider. No sending through a client's Gmail or Outlook account.
- **Domains:** each client verifies their own sending domain (SPF, DKIM, DMARC records) before any email goes from them. Until verified, the client sends nothing from their own domain and the portal shows "domain not verified".
- **Two streams, separate addresses or subdomains per client:** system email (sign-in links, confirmations, reminders, receipts, alerts) and marketing email (lead follow-ups, review requests, campaigns, broadcasts). Separation keeps spam complaints on marketing from hurting system delivery. Kynetic's own sending follows the same split.
- **Rules that follow (each becomes a spec line):** every marketing email carries a working unsubscribe and honors it before the next send; consent and suppression are checked by the outbound gate like any other channel; bounce and complaint webhooks from Resend update suppression and show on the contact; warm-up limits per new domain; per-client daily caps; all of it visible in the Runs viewer.
- **Resend facts to check against current docs before the spec:** per-domain limits, sending-domain count per plan, webhook events, and cost at our volume [K].
