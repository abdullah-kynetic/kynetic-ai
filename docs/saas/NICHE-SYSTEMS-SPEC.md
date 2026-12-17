# Niche systems: which sellable system needs which modules

Source: the S1 to S22 library in `/mnt/project-files/saas/niche-ai-systems-research-2026-12-09.md` and the pass-2 pain-point notes. Most pain-point evidence there is secondary or my own knowledge; no verified forum quotes were reachable, so treat fit scores as hypotheses to confirm on discovery calls. Core positioning (Abdullah 2026-11-23): audit a business, find what wastes the most money or time, then build a custom solution; this document does not replace that, it says what must exist in the platform so a custom build is not a custom codebase.

## The 22 systems and what they depend on

Agentic means a model reasons and acts with tools; linear means fixed steps. HITL is the human checkpoint the guardrails require.

| Id | System | Type | Modules it needs (spec ids) | Human checkpoint | Earliest phase live |
|---|---|---|---|---|---|
| S1 | Instant lead response (call and text within a minute) | Linear plus voice agent | Flow A, voice adapter, SPEC-1-01..06, gate | Quiet hours and consent via gate | 1 |
| S2 | Receptionist and emergency triage | Agentic | S1 plus SPEC-1-10 recording consent, routing rules, KI-002 | Emergency script reviewed by owner; counsel on emergency branch | 1 (after KI-002) |
| S3 | Missed-call text-back | Linear | SPEC-1-08 | none beyond gate | 1 |
| S4 | Quote follow-up | Linear | Quotes (SPEC-3-04), workflow engine, SPEC-1 | first follow-up auto, later ones configurable | 4 |
| S5 | Booking and reminders | Linear | SPEC-2-01..03 | none | 2 |
| S6 | Quote drafting from notes or call | Agentic | SPEC-4-07, SPEC-3-04 | Owner approves every quote | 4 |
| S7 | Deficiency to repair proposal | Agentic | SPEC-C-08 | Approval before sending | C |
| S8 | Contract and deposit | Linear | SPEC-3-04..06, e-sign flow | Owner reviews terms | 3 |
| S9 | Compliance and renewal tracker | Linear | SPEC-C-02..05, 11 | Rule content owned by client | C |
| S10 | Compliance report submission | Agentic | SPEC-C-09 | Licensed sign-off mandatory | C |
| S11 | Dispatch and ETA | Linear | SPEC-C-06, SPEC-1 | none | C |
| S12 | Project status and change orders | Linear plus agentic drafting | Project/job stages, quotes for change orders, SPEC-3-06, customer portal | Change orders signed by customer | 3 to 4 |
| S13 | Permit tracker | Linear | Job tasks, document store, reminders | none | 4 |
| S14 | Supplier lead-time chaser | Linear | Job materials list, email, tasks | none | 4 |
| S15 | Asset portal for customers | Linear | SPEC-C-10 | none | C |
| S16 | Voice-to-job-notes | Agentic | SPEC-6-08, SPEC-4-07 | Tech confirms summary | 6 |
| S17 | Collections | Linear plus agentic wording | SPEC-3-09 | Human approval past first reminder | 3 |
| S18 | Milestone payments | Linear | SPEC-3-06 | Owner defines schedule | 3 |
| S19 | Job costing | Linear | Ledger SPEC-3-07, job costs entry | none | 3 to 4 |
| S20 | Reviews with no star filtering | Linear | SPEC-2-07 | none | 2 |
| S21 | Reactivation of old leads and customers | Linear | Segments, consent, SPEC-1, SPEC-4 | Consent check; contact-policy rules (SECURITY 3.8); counsel | 4 |
| S22 | Owner morning brief | Agentic summary | Metrics (`metrics.daily`), SPEC-4-07 | none (read-only) | 4 |

If a system does not truly need an agent it is marked Linear on purpose and sold as simpler automation, per the project principle.

## Niche to system map (proposal; confirm per niche on discovery calls)

| Niche | Lead with | Then | Needs Track C |
|---|---|---|---|
| Commercial plumbing and backflow | S9, S10, S15 | S3, S5, S17 | yes |
| Commercial HVAC | S9, S11, S7 | S3, S5, S17 | yes |
| Fire sprinkler and alarm | S9, S10, S7 | S11, S17 | yes |
| Overhead and dock doors | S7, S11, S9 | S3, S5, S4 | yes (lighter) |
| Remodeling | S1, S4, S12 | S6, S8, S18, S20 | no |
| Windows and siding | S1, S4, S6 | S5, S8, S20 | no |
| Pool builders | S1, S12, S18 | S13, S14, S20 | no |

Shop operations (AA Auto Body, first real prospect) is a separate, already-built family (`shop_ops`, auto body template, 9 fields [memory]) and is not in the seven.

## Per-system spec rule

Before a system is sold as live, it needs a recipe folder `docs/saas/recipes/<S-id>-<name>/` (its `CONTEXT.md` plus stage folders and `cases.md`; layout in `recipes/CONTEXT.md`, 2026-12-17) with: trigger, perception inputs, reasoning step (or "none, linear"), actions and the tool allow-list, feedback and error handling, human checkpoint, consent basis, the evaluation set, KPIs, and the claim we may make to a client (only what the verified platform does). No recipe, no sale of that system as live.

## Sales guardrails reflected in the platform

No fabricated leads, calls, reviews, or revenue in demos; no implied past clients; no star filtering; no autonomous high-risk financial or legal action without a checkpoint; state in client-facing copy when a feature is not yet live.
