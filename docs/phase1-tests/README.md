# Phase 1 test tables

Dated 2026-12-23 (S4-D1). One table per Phase 1 system. Each row says what the system must get right, the bar below which it must not launch, the bar we accept as good enough, and how it is checked in stub mode (`PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`, nothing is sent).

## How to read a row
- **Launch-blocking bar**: if this fails, the system does not go live for any client. No exceptions.
- **Good enough bar**: the level we are happy to ship at. Missing it does not block launch but gets a ticket.
- **Stub check**: the test or fixture that proves it. `exists` names a current test file. `to build` means no test exists yet and S4-D3 or a build thread must add one. Rows whose test is `to build` count as unproven until then.
- Row ids are `<system>-Rn` so the S4-D3 runner can cite them.

- Runner conventions: put test files in backticks; `good: \`file.test.ts\`` after them names the good-enough test; end "Must get right" with `[ai]` for an AI reasoning step. Run `bun run phase1:eval` in `crm/`; it writes [REPORT.md](REPORT.md). See `.claude/skills/phase1-eval/SKILL.md`.

## Systems here
| File | System | Recipe |
|---|---|---|
| [speed-to-lead.md](speed-to-lead.md) | Speed to lead | S1, `speed_to_lead` |
| [missed-call-text-back.md](missed-call-text-back.md) | Missed-call text-back (bundled with speed to lead) | S3 |
| [quote-follow-up.md](quote-follow-up.md) | Quote follow-up | S4 |
| [reactivation.md](reactivation.md) | Reactivation | `reactivation` |
| [review-requests.md](review-requests.md) | Review requests | S20 |
| [seo.md](seo.md) | Full SEO | SPEC-SEO, `seo` |
| [ai-receptionist.md](ai-receptionist.md) | AI receptionist, inbound only | SPEC-S4-A2, `ai_receptionist` |
| [estimate-reminders.md](estimate-reminders.md) | Estimate reminders | SPEC-ER-01 |
| [referral-requests.md](referral-requests.md) | Referral requests | SPEC-RR-01, `referral_requests` |
| [quote-calculator.md](quote-calculator.md) | Instant quote calculator | SPEC-S4-A5, `quote_calculator` |

The five newer systems (SEO, AI receptionist, estimate reminders, referral requests, quote calculator) got their tables in S4-D2.

## AI steps
None of these ten systems has an AI reasoning step (the AI receptionist's replies come from policy code and fixed lines, no model). All are linear (recipes S1, S3, S4, S20 say "Reasoning step: None"). The voice conversation in speed to lead runs in the voice adapter and is outside these tables. So nothing here is flagged for cutting; the S4-D3 runner still checks that rule for the new systems.

## Source of truth
Rows come from `docs/saas/recipes/*/CONTEXT.md` and `cases.md`, `crm/src/server/automations/*`, `crm/src/server/missed-call/service.ts`, `crm/src/server/reviews/auto.ts`, and the pricing specs. Where the code and a recipe disagree the row says so under Open points. No behavior was invented.
