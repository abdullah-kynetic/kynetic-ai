# SaaS roadmap

Baseline (audit 2026-12-09): about 45% of the GHL feature set by count and effort, about 23% actually live today, because outbound is off (`OUTBOUND_ENABLED=false`), providers are stubbed (`PROVIDER_MODE=stub`), and several built modules were never tried against a real provider. Source: `/mnt/project-files/saas/ghl-vs-portal-audit-2026-12-09.md`. Effort figures below are my estimates in engineer-weeks, not commitments, and should be re-estimated when each spec is approved.

## Ordering logic

1. **Truth before features.** Phase 0 makes what already exists provably work and safe, and sets up the spec and test machinery.
2. **Messaging before everything else.** Every niche system (lead response, missed-call text-back, reminders, reviews, collections) is a text or call. Without per-client numbers and carrier registration, none of them can go live.
3. **Booking and reviews** turn messages into revenue events.
4. **Money** next, because quotes, deposits, invoices and billing each client are what make the agency a business.
5. **Workflow and agents** after the pieces they orchestrate exist and are proven.
6. **Commercial core engine** (Track C) after money, because service agreements and visits bill through it.
7. Forms, sites, email marketing, PWA, then productize (snapshots, domains, self-serve signup).

## Phases

| Phase | Name | Outcome | Est. | Entry gate | Exit gate |
|---|---|---|---|---|---|
| 0 | Safety and truth | Spec machinery in place; every existing flow step proven or listed as broken; staging exists; go-live gaps closed | 2 to 3 | This doc set approved | Flow map has no unknown rows; `spec-trace` and guards in CI; KI-006 items closed; isolation A/B run; main deployed with a yes |
| 1 | Messaging core | Per-client numbers, two-way SMS inbox, STOP handling, missed-call text-back, A2P per client | 4 to 6 | Phase 0 exit; DN-04, DN-09 | A real text round trip on a test subaccount; STOP honored; campaign registration submitted for a test client |
| 2 | Booking and reviews | Public booking page, availability, reminders, review requests with link, calendar sync | 3 to 4 | Phase 1 exit; DN-01 | A stranger books on a public page, gets a confirmation and reminder, appointment shows in the portal |
| 3 | Money | Stripe: Kynetic bills clients; clients send quotes, invoices, deposit links; payments reconcile | 4 to 6 | Phase 2 exit; DN-02, DN-03 | Test-mode payment reaches the right tenant ledger; refund and failed payment paths proven |
| C | Commercial core engine (Track C) | Assets, agreements, recurring visits, deficiencies, compliance submissions | 6 to 8 | Phase 3 exit; DN-08 | One commercial tenant runs a full agreement year in the simulator |
| 4 | Workflow builder and agents | Trigger and action model; agent runtime with human checkpoints; templates | 5 to 7 | Phases 1 to 3 exit; DN-06 | A client automation built in the UI runs end to end with every action gated |
| 5 | Forms, surveys, sites | Form and survey builder, simple funnels and sites | 4 to 6 | Phase 4 exit | A public form creates a lead through the same intake path |
| 6 | Email marketing, social, PWA | Broadcasts, sequences, social planner (if kept), installable mobile app | 4 to 6 | Phase 5 exit; DN-05 | A broadcast with unsubscribe and bounce handling to a test list |
| 7 | Productize | Snapshots with content, white-label domains, self-serve sign up, plans, rebilling, help center | 5 to 7 | Phase 6 exit; DN-10, DN-11 | A new client account created from a snapshot with its own domain and no staff steps |

Track A, agency dogfood (`AGENCY-SIDE-SPEC.md`), also runs alongside every phase: each phase spec states how Kynetic itself will use the feature, and a feature with no agency use is flagged. Agency "Live" means Abdullah or the team used it for real work for two weeks.

Track D, design (premium feel), runs alongside every phase and is not a separate phase: each spec's UI section uses `docs/DESIGN_SYSTEM.md` and the Frappe CRM influence recorded 2026-11-26. A design pass on a screen happens only after its back end is verified.

## What each phase must write before code

For every module in the phase: a spec from `SPEC-TEMPLATE.md`, approved. The phase plan lists the modules and the spec ids that will exist. No phase starts coding until its entry gate and the specs it needs are approved.

## Tracking "live", not "built"

| State | Meaning |
|---|---|
| Spec only | Spec approved, no code |
| Built | Code merged, tests pass, stub providers |
| Verified | Real-provider smoke test done under a named yes, result recorded |
| Live | Verified, flag on for at least one real tenant |

The roadmap percentage, and anything I tell Abdullah about coverage, counts Verified and Live only.

## Risks I am watching

| Risk | Why | Mitigation |
|---|---|---|
| Carrier registration lead time | A2P brand and campaign approval takes days to weeks and can reject [K] | Start registration as the first Phase 1 task, in parallel with code |
| Counsel not answered | TCPA, Terms, call recording block live messaging | DN-09 now |
| Single VPS | One box runs app, worker, n8n, MCP and Postgres | Restore drill each phase; staging on the second box; offsite backups already nightly to R2 [docs] |
| Scope growth toward "everything GHL" | 20 capability rows, many low value for the seven niches | Build order follows the niche pain research, not GHL's menu; social planner and funnels are last and cuttable |
| Back end lagging UI | The exact failure Abdullah named | Definition of done item 5 and 11; UI work after verified back end |
| Provider cost per client | SMS, voice, LLM costs scale with usage | Spend caps exist (`tenant` caps, [code] gate); Phase 3 adds a cost report to price from |
