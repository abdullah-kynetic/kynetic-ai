# Module spec template and definition of done

Every module (a unit of product behavior, for example "inbound SMS inbox") gets one file `docs/saas/specs/<phase>-<module>.md` with exactly the sections below, in this order. A section that does not apply says "Not applicable because ..." and is never deleted. A spec with an empty section is not approvable.

## Header

```
Module: <name>            Spec id: SPEC-<phase>-<nn>
Phase: <n>                Status: draft | approved | built | verified
PRD ids: F-xx, ...        Known issues touched: KI-xxx
Depends on: SPEC-...      Amends: <doc + section>
Approved by / date:
```

## Sections

1. **Purpose and non-goals.** One paragraph on the job, one list of things it deliberately does not do.
2. **Information flow.** Copy the relevant rows of `INFORMATION-FLOW-MAP.md` and say which rows change. Each step lists: writer, table, provider, gate or flag, event emitted.
3. **Data model.** Every table and column: type, nullability, default, index, constraint. `tenant_id` on every table. Migration number and file name (the next free number after 1099). Backfill plan for existing rows. Rollback statement.
4. **Tenant isolation and RLS.** Policy per table, written out. Which role reads and writes (app, worker, auth, owner). A test id in `isolation.test.ts` style for each table (client A cannot read or write client B).
5. **API surface.** Each route or server action: method, path, auth (staff, client user, service token with scope, admin key, public with HMAC), input schema, output schema, error codes, rate limit, idempotency rule. New service scopes are listed (`service-auth/scopes.ts`). MCP tool names if exposed.
6. **Events and jobs.** Events emitted (name, payload, version, emitted inside which transaction). Subscribers (name, idempotency key, behavior on duplicate). Queues (name, payload with ids only, retry policy, what happens when retries are exhausted and who is told).
7. **Outbound and consent.** Any call, text or email this module can cause. It must pass through `outbound/gate.ts`. State which gate checks apply and what the consent basis is. A module that sends without the gate is rejected.
8. **Flags and kill switches.** Environment flags, per-tenant module key (`tenant_modules`), default value, what turns it on, who turns it on. Default for anything outbound is off.
9. **Provider contract.** Which adapter interface, which methods, stub behavior, real behavior, timeouts, what each provider error maps to, webhook signature check, replay rule.
10. **UI states.** For every screen: loading, empty, error, partial, success, no permission, module off, flag off, phone width. Copy for each. Design tokens used (`docs/DESIGN_SYSTEM.md`). Accessibility target WCAG 2.2 AA.
11. **Failure modes.** A table: what fails, what the user sees, what is logged, what retries, who is alerted, how it is repaired by hand. At least: provider down, duplicate webhook, worker crash mid-job, tenant over cap, tenant suspended, bad input, clock or timezone edge.
12. **Security and privacy.** Data classes stored (PII, recordings, payment data), retention window, deletion path, secrets and where they live (`tenant_secrets`), what is logged and what must never be logged.
13. **Compliance.** Law or carrier rule that applies (TCPA, 10DLC, CAN-SPAM, state call recording, state licensing), and the enforcement point in code. Anything needing counsel is listed with the KI id.
14. **Observability.** Metrics, log events, alert rules (`monitor.check`), the admin screen that shows health.
15. **Test plan.** A table with one row per acceptance line (section 16): test id, level (unit, integration, flow conformance, end to end, manual), file path, what it asserts. See `TEST-STRATEGY.md`.
16. **Acceptance.** Numbered, each testable, each mapped to a test id. Written as observable facts ("a duplicate delivery of webhook X creates no second row"), never as intentions.
17. **Rollout and rollback.** Migration order, flag sequence, the deploy runbook used (`docs/runbooks/deploy.md`), the exact rollback steps, and what data a rollback loses.
18. **Open questions.** Each links to a `DECISIONS-NEEDED.md` id. A spec cannot be approved while one of its blocking questions is open.

## Definition of done (a module is "built" only when all are true)

1. Spec approved in writing by Abdullah.
2. Migration applied to a staging copy and to a fresh database; down path tried.
3. Every acceptance line has a passing automated test, or an explicitly agreed manual check recorded in the spec.
4. RLS isolation test exists for every new table and passes.
5. The flow conformance step for each affected row of the flow map passes in stub mode.
6. `bun run verify` passes in `crm/`.
7. No outbound path bypasses the gate (grep check in the test suite, see `TEST-STRATEGY.md`).
8. Flag defaults are safe; kill switch tested.
9. All UI states in the spec exist and were looked at on desktop and phone width.
10. `docs/progress.md` entry written; `docs/known-issues.md` updated for anything left open.
11. A real-provider smoke test was run once under a named approval, with the result written in the spec. Until then the module is "built, not live" and the roadmap shows it that way.

"Verified" means item 11 is done. The coverage numbers in the roadmap count only verified modules as live.
