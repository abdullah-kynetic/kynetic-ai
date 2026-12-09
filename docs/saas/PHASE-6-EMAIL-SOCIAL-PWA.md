# Phase 6: Email marketing, social, installable app

Goal: broadcasts and sequences by email with legal unsubscribe handling, a mobile experience that installs on a phone, and (only if kept) a social planner. Estimate 4 to 6 weeks [proposal].

Entry: Phase 5 exit; DN-05 (email platform). Today email is transactional only (Resend, one-off) and there are no broadcasts [audit].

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
