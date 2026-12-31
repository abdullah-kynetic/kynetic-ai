---
type: plan
title: The finished product, its journeys and its performance targets
updated: 2026-12-31
status: part of the plan approved 2026-12-31; added at Abdullah's ask the same day
---

# The finished product, its journeys and its performance targets

Every Claude Code session reads this before it builds a part. It describes what the portal looks and behaves like when all 13 parts are done, so each part builds toward the same end product and can check itself against it. Each part's "Done when" names the journeys (J) and targets (P) it touches.

The back end does not change. Everything below runs on today's server code with `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false`, so in tests a "sent" text is a held or stubbed send, and a "payment" is Stripe test mode or the stub.

## Who uses it

| Who | Where | What they come for |
|---|---|---|
| Client owner (a remodeler) | `/dashboard` and its areas | See new leads, answer them, book estimates, send quotes and invoices, get paid, see how each Kynetic system is doing |
| Client staff | `/dashboard`, limited by role | Work the inbox, calendar and tasks they are allowed to |
| Kynetic admin (Abdullah) | `/admin` and Kynetic HQ at `/admin/hq` | Run the agency: clients, sales, money, and the AI workers behind every client |
| Kynetic VA (Taha) | `/admin`, without admin only areas | Support and client operations, never money, prospecting, sales or HQ |

## How it looks everywhere

- One theme: Kynetic's warm brand from `kynetic.css`, light by default with dark mode. Cream canvas, espresso sidebar in both themes, orange only for fills and the active marker.
- Studio Admin's layout discipline: one page header with title, short description and the page's main action on the right; tabs under it from `area-nav.ts`; content in cards on a steady spacing scale; tables with a toolbar (search, filters, view switch) above and paging below.
- Client branding: the client's logo, primary color and business name, nothing else.
- Every page has exactly one main action, and it is the primary button.

## States every screen must handle

| State | What the user sees |
|---|---|
| Loading | A skeleton in the page's real shape (no spinner over a blank page, no jump when data lands) |
| Empty | One short line saying what will show up here and how it gets there, plus the main action if there is one. No fake rows. |
| Error | The page's own error screen with a plain sentence and a Try again button. No stack trace, no error code, no provider name. For clients it never says that a system failed; it says the page could not load. |
| Module off | The area, tab, card or nav item is gone with no gap and no "upgrade" teaser (DESIGN_SYSTEM.md rule 3) |
| No access | The portal's existing forbidden screen |
| View as | The espresso and gold banner on top, every write control visibly disabled with a tooltip |
| Phone (390 px) | One column. Tables become cards or scroll inside their card, never the whole page. Split screens (inbox, calendar side panel) become one screen at a time with a back control. Bottom of the page never hides behind a fixed bar. |

## What clients must never see

- Agency areas, Kynetic HQ, other clients, or anything about Kynetic's own sales.
- Technical runs, step logs, raw errors, provider names, model names, token counts, costs to Kynetic, retry counts or failure states of a system (Dec 12 rule). Clients see simple results per system, for example "12 new leads answered this week".
- Feature flags, stub or test wording, or seeded demo labels outside a demo tenant.

## Journeys

Each journey is a path a real person takes from start to finish. A part is not done until every journey it names works end to end on demo data at 1280 px and 390 px.

**J1. A new lead arrives and gets a fast reply.** A test lead comes in through a form or a missed call (stub). It shows up in the client's inbox with the reply that Speed to Lead or Missed Call Text Back drafted or sent (held, because outbound is off, with the reason shown), on the pipeline board in the first stage, and in the dashboard's new lead count.

**J2. The owner answers and books an estimate.** From the inbox thread, the owner replies (held send, reason shown), opens the contact, books an estimate on the calendar in the business time zone, and sees the appointment on the calendar and on the contact. The reminder is scheduled, not sent.

**J3. Quote, invoice, paid.** From the deal, the owner creates a quote; the public quote page shows it; the customer accepts (test); the owner creates an invoice with a deposit; the payment is recorded in test mode; the money pages, the deal and the dashboard all show the same amounts to the cent.

**J4. The owner's morning check.** The owner opens the dashboard on a phone and sees, in under a minute, what came in, what is booked today, what tasks are due, and how each system did, with no technical detail. Tapping a number opens the list behind it.

**J5. The owner adds a team member.** The owner invites a staff member, picks a role, sees what that role can do in the read only roles table, and the staff member's view hides what the role does not allow.

**J6. Find a document.** The owner finds a signed estimate or contract in documents by group or search and downloads it through a signed link.

**J7. Abdullah's morning in Kynetic HQ.** Abdullah opens Kynetic HQ and, on one screen per tab, sees his own tasks and key numbers (Command), every AI worker and what waits for a person across all clients (Agents), AI usage and cost per day (Usage), and what is stuck (Blockers). Each waiting item opens the existing screen where he decides. HQ itself sends and approves nothing.

**J8. The agency sales and money day.** Abdullah opens Today, moves a prospect on the sales pipeline, answers in the agency inbox, and checks agency invoices and billing.

**J9. Taha's support shift.** The VA handles a support request and client operations, and cannot open Money, Prospecting, Sales or Kynetic HQ (forbidden, and not in the sidebar).

**J10. View as a client.** Abdullah views a client's portal read only, sees exactly what the client sees, and cannot change anything.

**J11. Everything on a phone.** J1 to J10 also work at 390 px with 44 px touch targets and no sideways page scroll.

## Performance targets

Each target says where its number comes from. "Repo" means the number is already decided or enforced in this repo. "Common standard" means a widely used public threshold. "Plan proposal" means I picked it for this plan; Abdullah can change it.

| # | Target | Number | Source | How to measure here |
|---|---|---|---|---|
| P1 | Page load on a mid range phone | Largest Contentful Paint at or under 2.5 s | Repo: PRD decision 13 ("mobile LCP at or under 2.5 s at p75 on seeded data") and `crm/src/lib/public-surface/budget.ts` (`vitals.lcpMs: 2500`) | The perf spec from Part 1: Playwright Chromium with 4x CPU slowdown and network at 1.6 Mbps down, 750 Kbps up, 150 ms round trip (the Lighthouse mobile preset), seeded demo data, 5 runs per route, report the 75th percentile |
| P2 | Response to a tap, click or key | Each interaction in the journeys paints a response within 200 ms; total blocking time on load at or under 200 ms | Common standard: Core Web Vitals "good" INP is 200 ms. Repo: `budget.ts` `vitals.tbtMs: 200` | The perf spec reads `event` timing entries and long tasks through PerformanceObserver in the page during the journey steps |
| P3 | No layout jump | Cumulative Layout Shift at or under 0.1 | Repo: `budget.ts` `vitals.cls: 0.1`. Common standard: Core Web Vitals | The perf spec reads `layout-shift` entries from load until the page is idle |
| P4 | JavaScript per route | No route's first load JavaScript (gzip, as transferred) grows more than 10% over its Part 1 baseline; a new route ships at most 200 KB gzip | Plan proposal (no app route budget exists today; public pages have a 45 KB ceiling in `budget.ts`) | The perf spec sums transferred bytes of script responses on first load per route and compares with `crm/tests/perf/baseline.json` |
| P5 | Realistic amounts of data | List reads p95 under 500 ms with 10,000 contacts; screens meet P1 to P3 with 10,000 contacts, 500 open deals, 2,000 inbox threads, 1,000 tasks and 1,000 documents, using paging, never rendering every row at once | Repo: PRD decision 13 and `tests/integration/contacts-list.test.ts` (10,000 contacts, p95 under 500 ms). The other counts are a plan proposal sized above a busy remodeler | Existing integration test for reads; the perf spec seeds the larger counts for the list screens it measures |
| P6 | Accessibility | WCAG 2.2 AA, zero serious or critical axe findings, 44 px targets, every action reachable by keyboard with a visible focus ring, contrast per `DESIGN_SYSTEM.md` | Repo: PRD decision 13, `fe0-controls-44px.spec.ts`, `m10-a11y-security.spec.ts`, `phase-1-a11y.spec.ts` | Existing e2e and axe tests, plus axe on every new or changed screen |
| P7 | Server reads behind busy screens | Dashboard and HQ reads p95 under 800 ms with errors under 0.5% under the load test | Repo: `crm/src/server/platform/scale-run.ts` (section 16 thresholds) and `bun run scale:test` | `bun run scale:test` on a local database only (it refuses anything else), plus timing of the new HQ reads in their integration tests |

The perf spec and `baseline.json` are built in Part 1 on today's `main`, before any screen changes, so every later part compares against the same starting point. The perf spec runs locally in each part's loop; adding it to CI is a later choice for Abdullah.

## Which part touches what

| Part | Journeys | Targets |
|---|---|---|
| 1 Theme guard | J11 (looks unchanged) | P6, and builds the P1 to P4 harness and baseline |
| 2 Shell | J4, J7, J8, J9, J10, J11 | P1, P2, P3, P4, P6 |
| 3 Pipeline | J1, J3, J8, J11 | P1, P2, P3, P4, P5, P6 |
| 4 Inbox | J1, J2, J8, J11 | P1, P2, P3, P4, P5, P6 |
| 5 Calendar | J2, J11 | P1, P2, P3, P4, P6 |
| 6 Money | J3, J8, J11 | P1, P2, P3, P4, P6 |
| 7 Team and roles | J5, J9, J11 | P1, P4, P6 |
| 8 Documents | J6, J11 | P1, P4, P5, P6 |
| 9 Tasks | J4, J11 | P1, P2, P4, P5, P6 |
| 10 Dashboards | J4, J8, J11 | P1, P3, P4, P6, P7 |
| 11 HQ agents and usage | J7, J9, J11 | P1, P4, P6, P7 |
| 12 HQ blockers and Content Lab | J7, J11 | P1, P4, P6, P7 |
| 13 Final pass | J1 to J11 | P1 to P7 |
