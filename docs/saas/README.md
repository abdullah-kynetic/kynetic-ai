# SaaS build documents (index)

Status: draft for Abdullah's review, written 2026-12-09. Nothing here is approved until Abdullah says so in writing in the thread.

Goal: turn the Kynetic portal (`crm/`) into a multi-tenant agency backend where each client is a sub-account, GoHighLevel style, without vibe coding. Priorities, in his order: (1) the flow of information is mapped end to end, (2) the back end really works behind every screen, (3) a premium design.

## The one rule

**No code is written for a module until its spec is approved, and no spec is approved until every acceptance line in it names a test.** A screen without a live back end does not count as done.

## Reading order

| # | Document | What it answers |
|---|---|---|
| 1 | [SAAS-ROADMAP.md](SAAS-ROADMAP.md) | The phases, their order, why that order, entry and exit gates |
| 2 | [DECISIONS-NEEDED.md](DECISIONS-NEEDED.md) | Choices only Abdullah can make, with my recommendation and what each one blocks |
| 3 | [INFORMATION-FLOW-MAP.md](INFORMATION-FLOW-MAP.md) | Every step a piece of information takes, who writes it, which table, which provider, which flag, and where it breaks today |
| 3b | [PROTOCOL.md](PROTOCOL.md) | The build loop, stop rules, deploy hand-off |
| 4 | [SPEC-TEMPLATE.md](SPEC-TEMPLATE.md) | The fixed shape of every module spec, and the definition of done |
| 5 | [TEST-STRATEGY.md](TEST-STRATEGY.md) | How a spec line becomes a test, the flow conformance suite, the CI gate |
| 6 | [PHASE-0-PLAN.md](PHASE-0-PLAN.md) | Safety and truth work before any new feature, in full detail |
| 7 | [PHASE-1-MESSAGING.md](PHASE-1-MESSAGING.md) to [PHASE-7-PRODUCTIZE.md](PHASE-7-PRODUCTIZE.md) | One plan per phase |
| 8 | [COMMERCIAL-CORE-ENGINE.md](COMMERCIAL-CORE-ENGINE.md) | Assets, service agreements, visits, deficiencies, compliance submissions (needed by the four commercial niches) |
| 9 | [NICHE-SYSTEMS-SPEC.md](NICHE-SYSTEMS-SPEC.md) | Which sellable system (S1 to S22) needs which modules, per niche |
| 9b | [AGENCY-SIDE-SPEC.md](AGENCY-SIDE-SPEC.md) | How Kynetic runs on its own portal (tenant zero): what exists, the agency loop, dogfood matrix, what helps scale, agency front end |
| 9c | [OBSERVABILITY-AND-DATA-VIEWER-SPEC.md](OBSERVABILITY-AND-DATA-VIEWER-SPEC.md) | Run viewer (every run with input and output), history tab on every record, safe data viewer, files viewer, health board, redaction and retention |
| 9e | [BUILD-EXECUTION.md](BUILD-EXECUTION.md) | Every phase split into build threads with order, specs, acceptance tests and copy-paste kickoff prompts |
| 9f | [COMPOSIO-SPEC.md](COMPOSIO-SPEC.md) | One Composio sub-account per client, allowed-tools list, sends only through the portal gate |
| 9d | [REMODELERS-NICHE-SPEC.md](REMODELERS-NICHE-SPEC.md) | Remodelers niche, residential and commercial together (DN-08): leaks, systems, stages, documents, guardrails, first-client done |
| 9g | [recipes/CONTEXT.md](recipes/CONTEXT.md) | Written SOP per sellable system (S1, S3, S4, S5, S12, S20 so far), each as ICM stage folders with test cases |
| 10 | [PROVIDER-SPECS.md](PROVIDER-SPECS.md) | Twilio, Stripe, Cal.com or own scheduler, Resend, Google Business Profile: what we call, what can fail |

Evidence behind these: `/mnt/project-files/saas/ghl-vs-portal-audit-2026-12-09.md`, `niche-ai-systems-research-2026-12-09.md`, `niche-pain-points-pass2-2026-12-09.md`.

## How to read claims in these documents

- **[code]** I read the file named, on 2026-12-09, on branch `claude/project-thread-szs4cv`. Re-check before building, because main moves.
- **[docs]** Stated in a repo document (`docs/known-issues.md`, `docs/ARCHITECTURE.md` and so on). Several of those are dated, so they may be stale.
- **[K]** My own knowledge of a vendor or a law. Not checked against a live source. Must be verified before a spec that depends on it is approved.
- **[decision]** Abdullah decided it. Source and date given.
- **[proposal]** My recommendation. Not decided.

## Existing documents these build on (do not duplicate, do not contradict)

`docs/ARCHITECTURE.md` (event contract section 6, adapter interfaces section 7), `docs/SECURITY.md` (tenant isolation 2.3, module gating 2.4, SMS gating 3.7, kill switches 3.9), `docs/DATABASE.md`, `docs/PRD.md` (F-xx ids), `docs/TESTING.md`, `docs/DESIGN_SYSTEM.md`, `docs/runbooks/`. Where a SaaS spec changes one of these, the spec lists the exact section it amends, and the amendment is made in the same change as the code.

## Repo rules that apply to all of this

From `CLAUDE.md`: commits authored `abdullah-kynetic <abdullah@kyneticai.com>`, no AI trailer, no force-push, merge commits only; no live-system change without a named yes; never deploy without a yes; `bun run verify` in `crm/` before any merge.

## Retired documents (2026-12-09)

On Abdullah's instruction the Nov 2026 planning docs were removed: `docs/phases/`, `docs/plans/`, `docs/audit/`, `docs/coordinator/`, `docs/icm/`, `docs/map/`, `docs/BUILD_PLAN.md`, `docs/audit-M12-M20.md`, and the unused map-check tool. They remain in git history. The AA shop build record moved to `docs/aa-shop/`. Still in place as reference for what the code does, until each is rewritten into this set: `docs/PRD.md`, `ARCHITECTURE.md`, `DATABASE.md`, `SECURITY.md`, `TESTING.md`, `DESIGN_SYSTEM.md`, `CODE_STYLE.md`, `runbooks/`, `STATUS.md`, `progress.md`, `decisions.md`, `known-issues.md`.
