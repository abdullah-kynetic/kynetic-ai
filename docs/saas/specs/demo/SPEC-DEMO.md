# SPEC-DEMO: sample-data remodeler demo, sending off

```
Module: sample remodeler demo (GTM)       Spec id: SPEC-DEMO
Phase: GTM (not a client phase)           Status: draft
Source: Demo-Spec in the private brain (Delivery/Demo-Spec.md), read 2026-12-23
Steps: S1-02 to S1-06 in docs/BUILD-CHECKLIST.md   Branch: gtm/sample-remodeler-demo, PR left unmerged
```

The demo tenant "Sample Remodeling Co." and its "before" twin, loaded with fake data, so videos and screen shares show the Phase 1 systems with nothing leaving the portal. It is never deployed to production and its PR stays unmerged until Abdullah says so.

## What it adds

| Piece | Where |
|---|---|
| Constants, guards, deterministic data builder, remodel copy | `crm/src/server/demo/sample-remodeling.ts` |
| Seed and remove (ledgered, idempotent, tenant-scoped) | `crm/src/server/demo/sample-remodeling-seed.ts` |
| CLIs: `bun run db:seed:sample-remodeling`, `bun run db:remove:sample-remodeling` (dry run unless `--apply`) | `crm/src/server/db/seed/sample-remodeling-cli.ts` |
| Follow-up runs with Stop, reactivation preview, simulate-a-lead | `crm/src/server/demo/views.ts` |
| Screens `/dashboard/demo/{lead,followups,reactivation,estimate}`, banner, Not sent badge | `crm/src/app/dashboard/demo/`, `crm/src/components/demo/` |

A demo tenant is recognised by its slug only (`sample-remodeling`, `sample-remodeling-before`). No migration, no new table, no new flag. The demo screens return 404 for any other client.

## Choices made where the Demo-Spec left room

1. The "Not sent" badge replaces the status on every outbound message and review request of a demo tenant, and sits next to every follow-up step, because sending is off there. A row marked sent or delivered would never read as a real send.
2. The reactivation recipe stays switched off in both tenants. The preview reads the audience (`source = past_customer_import`) and counts a contact eligible with a current written consent and no do-not-call or AI stop. The real launch re-checks every contact through the gate and is never called from the demo.
3. Reactivation contacts are email only (`@example.com`); 47 of 800 have no consent on file so the eligible count is below the audience count.
4. "Simulate a form lead" asks the real outbound gate with outbound forced off. It denies, records `blocked: ...` in the contact history, and the drafted text stays `queued`.
5. The remove script deletes the tenant's data rows and ledger rows. It leaves the tenant shell, pipeline and module rows so a reseed is quick.
6. The guarantee card is hidden for demo tenants. Whether to remove it for everyone is Abdullah's call (Demo-Spec D01).
7. D08 (audit numbers form), D09 (booking page), D12 (public-info audit board) and D13 (five systems overview) are built as static demo screens and seed rows (T-S4-B1). D08, D12 and D13 are server-rendered pages under `/dashboard/demo/` with no stored data and no price. D12 uses only the redacted findings and the name "Remodeler X". D09 is the existing public booking page for the sample tenants, fed by a seeded consultation service (90 minutes, the sample hours); it only shows when `BOOKING_PUBLIC_ENABLED` is on, which is a local or staging setting and never production. Booking itself is not exercised: no Cal.com sync, no calendar, no provider call.

## Acceptance

| id | check | test |
|---|---|---|
| SPEC-DEMO-A1 | The demo runs only with `PROVIDER_MODE=stub` and every send flag off; `OUTBOUND_ENABLED=true` with stub still fails | unit |
| SPEC-DEMO-A2 | The seed refuses a production-looking, unknown or unreadable database URL and `NODE_ENV=production`, before any connection; demo screens are 404 for other clients | unit, integration, e2e |
| SPEC-DEMO-A3 | Seed then remove leaves zero tagged rows; reseeding adds no duplicates; other tenants untouched; before tenant has no drafts, runs or review requests | integration |
| SPEC-DEMO-A4 | Every flow (simulate lead, follow-ups, reactivation preview, review request) makes zero provider and network calls | integration (spies), e2e |
| SPEC-DEMO-A5 | Every seeded contact is first name plus last initial, phone in 555-0100 to 555-0199, email `@example.com`; counts match the Demo-Spec | unit, integration |
| SPEC-DEMO-A6 | "Sample data. Demo only. Sending is off." on every dashboard page at 390 px and 1280 px | e2e |
| SPEC-DEMO-A7 | Every drafted message, review request and follow-up step reads Not sent; nothing is sent or has a provider id | integration, e2e |
| SPEC-DEMO-A8 | The guarantee card does not render for a demo tenant | e2e |
| SPEC-DEMO-A9 | A 1-star and a 5-star customer both get a queued review request; no star filter on any review screen | integration |
| SPEC-DEMO-A10 | Follow-up view lists steps in order with Sent, Next, Pending; stops on reply; Stop works once, is audited, and needs an owner, staff or admin | integration, e2e |
| SPEC-DEMO-A11 | The reactivation Launch button is disabled; previewing starts no batch and enrolls nobody | integration, e2e |
| SPEC-DEMO-A12 | The estimate page shows the disclaimer line directly under the numbers at the same size | unit, e2e |
| SPEC-DEMO-A13 | No real business name in demo code, seed or screenshots. The public repo holds only a check for names already public in this repo; the real list stays local (`DEMO_PRIVATE_NAMES_FILE`) | unit |
| SPEC-DEMO-A14 | Nora, Emily, the live Alex agent and the Kynetic Restoration Demo are not referenced or changed | unit, diff check |
| SPEC-DEMO-A15 | `bun run verify` passes; PR left unmerged; nothing deployed | run by hand |
| SPEC-DEMO-D08 | The audit numbers page has the eight inputs, sample values labelled sample or blank, nothing saved, and no price | unit, e2e |
| SPEC-DEMO-D09 | The sample tenants have a public 90-minute consultation service with the sample hours and no Sunday slots; seed then remove leaves none; the public page shows it with a sample label | integration, e2e |
| SPEC-DEMO-D12 | The audit board lists seven gaps, each mapped to a system or marked not Phase 1, says "Remodeler X", and carries no identifying detail | unit, e2e |
| SPEC-DEMO-D13 | The overview lists the five Phase 1 systems as sample activity with no claimed results, each linking to its demo screen | unit, e2e |
