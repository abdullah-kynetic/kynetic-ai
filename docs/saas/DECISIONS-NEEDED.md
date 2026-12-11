# Decisions needed from Abdullah

Each one blocks a named spec. "Rec" is my recommendation, not a decision. Vendor facts marked [K] are from my own knowledge and must be checked live before the dependent spec is approved. Answer in the thread by id, for example "DN-03: yes".

Already decided, not re-asked: stay on the VPS with its own Postgres 16 (2026-12-08); priorities map, back end, design (2026-12-08); no approval gating on the service API (2026-11-20); never touch AA Auto Body in mock-client cleanup (2026-11-26).

| Id | Question | Options | Rec and why | Blocks |
|---|---|---|---|---|
| DN-01 | Build our own scheduler or keep Cal.com | A: own booking page and availability engine. B: Cal.com for everything (one-way sync, flag off, unverified today [code]). C: own scheduler now, Cal.com adapter kept | A. A sub-account product needs a booking page that carries each client's branding, and the portal already stores appointments and opening hours. Cal.com adds a second source of truth and was never verified end to end | Phase 2 |
| DN-02 | How clients take money from their own customers | A: Stripe Connect, each client has a connected account. B: each client pastes their own Stripe keys. C: Kynetic collects and pays out | A [K: Connect lets the platform create payment links and take a fee without holding funds; needs Stripe platform review]. Avoid C, it makes Kynetic a money handler | Phase 3 |
| DN-03 | How Kynetic bills clients (setup fee, monthly, usage rebill) | A: Stripe Billing subscriptions on Kynetic's own Stripe account. B: invoices only, manual. C: both, manual first | C. Manual invoices already exist (`agency/billing.ts`); add Stripe Billing in Phase 3 once the webhook ingest is proven | Phase 3 |
| DN-04 | Twilio structure | A: one subaccount per client, numbers bought per client, A2P brand and campaign per client. B: keep one shared account and one campaign | A [K: carriers want each business registered as its own brand; one shared campaign across unrelated businesses is a filtering and liability risk]. Costs and lead times of A to be priced before approval | Phase 1 |
| DN-05 | Email platform for broadcasts and per-client sending domains | A: Resend for everything. B: Resend for transactional, a second provider for bulk | A first; decide B only if Resend terms or deliverability block bulk. Check Resend's marketing-email policy before approving [K] | Phase 6 |
| DN-06 | Workflow engine | A: build triggers and actions inside the portal (extends `automations/`). B: embed n8n per tenant. C: portal engine for client-facing automations, n8n only for Kynetic internal ops | C. Earlier decision "Portal = display/records; n8n does automation" is now partly overtaken by the GHL-replacement direction; please confirm it is replaced for client automations | Phase 4 |
| DN-07 | Where staging runs | A: Neon free tier with fake data. B: the free Oracle VPS (about 90% empty). C: a second container on the main VPS | B for fidelity (same Postgres 16 and Docker), A only if you want it off your servers. Neon free suspends after 5 minutes idle, fine for staging but not for the worker [K] | Phase 0 |
| DN-08 | Which niche family is built first | A: residential (remodeling, windows and siding, pools) first: lead speed, quotes, change orders, reviews. B: commercial first: needs the new commercial core engine | A first because the portal already covers more of it, then commercial as Track C after Phase 3. Your first prospect (AA Auto Body) is a third family, shop operations, already built | Order of Track C |
| DN-09 | Counsel review timing for TCPA and the Terms | Now, or after Phase 1 design | Now. KI-002 (emergency branch opt-out) and the Terms (KI-037 flag `TERMS_GATE_ENABLED`) gate real messaging and real client data | Phase 0, Phase 1 |
| DN-10 | Custom domains for white-label | A: Caddy on-demand TLS on the VPS. B: Cloudflare for SaaS custom hostnames | A while volume is small (Caddy already fronts the portal); revisit B at scale. Needs per-domain DNS instructions in the client UI | Phase 7 |
| DN-11 | Plans and pricing for resold accounts | Pricing per client, per user, usage-based, tiers | Not mine to recommend without cost data. Phase 3 produces a per-client cost report (SMS, voice minutes, LLM tokens, storage) to price from | Phase 7 |
| DN-12 | Production deploy of main | Hold until design is done (your 11-26 note), or deploy functionality now | Deploy the back-end fixes now behind unchanged UI; main has PRs #268 to #273 not live (migrations 1098, 1099). Needs your explicit yes per deploy | Phase 0 exit |
| DN-13 | Reactivation and AI voice outreach scope | Which calls the system may place by itself | Keep outbound off until DN-09 is answered and you give the rules (your 11-20 position) | Phase 1, Phase 4 |
| DN-14 | Real client data timing | When real client data is first allowed on the portal | After Phase 0 exit gate: restore drill repeated, isolation A/B manual test run (KI-006), terms live | Phase 0 exit |
| DN-15 | Is the existing internal agency workspace the permanent home for Kynetic as tenant zero? | **DECIDED 2026-12-10: Yes, keep it** | Agency track |
| DN-16 | Who besides Abdullah uses the agency side? | **DECIDED 2026-12-10: Abdullah plus partners (sales lead, COO). No VA tooling yet.** Role names and permissions still to list | Team and access spec |
| DN-17 | Which KPIs lead the agency Today screen? | **DECIDED 2026-12-10: signed per week, calls to audit booked, audit to proposal, proposal to signed, MRR, plus cash collected this month and clients at risk** | Today and funnel dashboards |
| DN-18 | Book audit calls on a Kynetic-hosted page instead of the Cal.com link? | **DECIDED 2026-12-10: Yes, once Phase 2 builds it; Cal.com stays until then** | Phase 2 |
| DN-19 | Pricing source of truth for proposals and invoices | **OPEN. Abdullah wants a deeper conversation first (2026-12-10).** Nothing assumed anywhere; proposals take a hand-typed price until then | Phase 3 |

## Not decisions, but things I need

- DB size per client (read-only query, offered 2026-12-08, not run). Needs your yes to run on the VPS.
- Access, when you say so, to a Stripe test-mode key and a Twilio test subaccount for the smoke tests. Never pasted in chat; a script run from your terminal.

| DN-20 | Clients see a Runs page for their own automations (client-safe kinds only)? | Recommended yes, from Phase 4. See OBSERVABILITY-AND-DATA-VIEWER-SPEC.md | Open |
| DN-21 | Owner-only read-only SQL box in the data viewer? | Recommended no for now | Open |
| DN-22 | Run retention defaults: payloads 30 days, headers 13 months | Recommended accept; measure size in Phase 0 | Open |
| DN-23 | Partners see unmasked contact data or masked by default? | Recommended masked by default | Open |

**DN-12 correction (2026-12-11, read from the live health endpoint):** production is not `main`. The live commit is `9574f06a` on `release/aa-sidebar-pricing-followups` (2026-12-01), which already includes migrations 1098 and 1099, is 12 commits ahead of `main`, and `main` is 21 commits ahead of it. Answered earlier: deploy `main` only after the Phase 0 checks, on a named yes. New question: which line is production, and how are the two merged back into one? Recommended: merge the release branch into `main` with a merge commit, resolve the 21-commit gap, then treat `main` as the only line again.

**DN-02 answered (Abdullah, 2026-12-11):** "just plug in whatever payment process they are using because they are not all using Stripe." Decision: the portal is processor-agnostic for client payments. Each client keeps the processor they already use and the portal plugs into it through a payment adapter. Stripe is one adapter, not the model. Options A, B and C above are replaced by this. Consequence recorded in `PHASE-3-MONEY.md` (payment adapter interface, per-processor list, build order). Kynetic's own billing of clients (DN-03) is a separate question and still open.

**DN-06 answered (Abdullah, 2026-12-11):** "For now n8n runs portal checks and then after we build it in." Decision: **n8n runs client automations for now, the portal gates every send, and the automations move into the portal engine later.** Option C above (portal engine for clients, n8n for Kynetic only) is replaced by this staged plan. Details in `PHASE-4-WORKFLOWS-AGENTS.md`, section "Stage 1: n8n runs, portal gates".

**DN-03 answered (Abdullah, 2026-12-11):** "I want to build out the invoice automation myself but for now stripe." Decision: **for now Kynetic bills its own clients through Stripe** (setup fee, monthly fee). **Later**, Abdullah builds his own invoice automation inside the portal. That later work is a follow-on, not part of the current build. This is separate from client payments (DN-02), which are processor-agnostic. Recorded in `PHASE-3-MONEY.md`, section "Kynetic billing its clients".
