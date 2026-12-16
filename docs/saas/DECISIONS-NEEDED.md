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

**DN-05 answered (Abdullah, 2026-12-11): confirmed.** Resend for all portal email, system and marketing. Each client verifies their own sending domain. System email (sign-in links, confirmations, reminders, receipts, alerts) and marketing email (lead follow-ups, review requests, campaigns) go out from separate sending addresses or subdomains, so marketing complaints cannot hurt system delivery. No second email provider. No sending through clients' Gmail or Outlook. Recorded in `PHASE-6-EMAIL-SOCIAL-PWA.md`, section "Email platform (decided)".

**DN-08 answered (Abdullah, 2026-12-11):** residential or commercial remodelers first? He picked **"Both at once."** The remodelers niche is planned to cover residential and commercial remodelers together. Spec: `REMODELERS-NICHE-SPEC.md` (new). This is also the first of the two sides mapped in full; the other is Kynetic's own agency side (`AGENCY-SIDE-SPEC.md`). Other niches wait.

**DN-10 answered (Abdullah, 2026-12-11):** custom domains. Client-facing pages (booking pages and similar) work on each client's own web address. Security certificates are issued automatically when the client points their domain at our server, using **Caddy on-demand TLS**. Recorded in `PHASE-7-PRODUCTIZE.md` (SPEC-7-05) and flagged for Phases 2 and 5, which publish client-facing pages first.

**DN-13 answered (Abdullah, 2026-12-11):** "Calls and texts, within each client's settings." The AI may place calls and send texts to a client's leads by itself, inside limits each client configures. The existing guardrails stay as part of those settings. Recorded in `PHASE-1-MESSAGING.md` ("Autonomy settings") and `COMMERCIAL-CORE-ENGINE.md` notes. Two boundaries kept on purpose, flagged for Abdullah to confirm because they come from his standing rules: (1) this covers a client's own leads (people who contacted the business or consented), not cold outreach; Kynetic's own prospecting stays phone only, by a human (D-007), until three clients are signed; (2) real sends stay off (`OUTBOUND_ENABLED=false`, `PROVIDER_MODE=stub`) until counsel has answered (DN-09, after the Phase 1 design) and he gives a named go-live yes per client.

## Decision batch from Abdullah, 2026-12-15 (all recorded as decided unless marked)
| Id | Decision |
|---|---|
| DN-13 | Confirmed both boundaries: the AI contacts only a client's own consenting leads, never cold outreach; Kynetic's own prospecting stays human-dialed. No real sends until counsel answers and he gives a go-live yes per client. |
| DN-20 | Yes: clients see their own runs only (client-safe kinds). |
| DN-21 | No SQL box in the data viewer. |
| DN-22 | Accepted: 30 days full detail, 13 months summaries. Added: separate shorter retention and delete-on-request for message bodies and recordings. |
| DN-23 | Partners see masked contact data; full data is owner-only; every CSV export is audited. |
| DN-05 | Native broadcasts on Resend, with unsubscribe and suppression lists from v1 (extends the 12-11 answer). |
| DN-08 | **Changed from "both at once" to residential remodelers first** (12-15). Commercial follows after the residential flow works. `REMODELERS-NICHE-SPEC.md` is re-ordered accordingly. |
| DN-10 | Per-client custom domains with automatic certificates, built in Phase 7 (design of the host mapping stays in Phase 2). |
| DN-11 | Stays parked (plans and pricing). DN-19 stays open (pricing). |
| DN-06 | n8n (self-hosted) only for the first few clients, then replaced by our own code. Business logic stays in the portal; n8n workflows only orchestrate and call the portal and Composio, so leaving n8n is cheap. Clients never log into n8n or build their own workflows. Replaces the "Stage 1" move triggers in `PHASE-4-WORKFLOWS-AGENTS.md` with: replace n8n after the first few clients. |
| New DN-24 | **Client tool connections:** one Composio sub-account per client, called by the AI over MCP. Only the tools each client uses are enabled. Anything that sends (SMS, email, calls) goes through the portal's gate and `OUTBOUND_ENABLED`, never directly through Composio. |
| New DN-25 | **Positioning:** the portal is features of Kynetic's growth consulting service, not a standalone SaaS. Clients never log into n8n or build their own workflows. Phase 7 (self-serve sign up, resale plans) is therefore parked unless he reverses this. |
| Housekeeping | Restore `docs/map` and `docs/icm` (rebuilt fresh), open a PR for this branch and merge on green CI (docs only, no deploy). Fix the 2 date-dependent tests by freezing the clock (no skipping, no loosening). Write a read-only triage proposal for the 248 unmerged branches (delete nothing). Abdullah makes the repo private and locks the MCP admin key to the VPS IP himself. After the repo is private, move `crm-ci` to the Oracle runner. Counsel email after the Phase 1 design. n8n license email only if 3 or more clients end up on n8n. |

## Blockers for starting Phase 0 (only Abdullah can decide), 2026-12-15
1. **Production line (DN-12):** is the live release branch the line to keep, and may I merge it into `main` with a merge commit (P0-17)? Recommended: yes.
2. **Staging on the Oracle box (DN-07):** yes to add a second Postgres and an app container there (P0-09). Recommended: yes.
3. **Manual A/B isolation run on production (P0-05):** yes to a read-only run with two test clients on the live portal. Recommended: yes, after staging proves it.
4. **KI-033:** keep email-code sign-in for owner and partners, or restore the authenticator step. Recommended: restore TOTP for owner and partners.
5. **Repo private and MCP admin key lock:** you said you are doing both. Tell me when done so I can start P0-18.
6. **External uptime monitor (P0-13):** yes to one free external check from the Oracle box. Recommended: yes.
7. **Secrets history scan (P0-21):** yes or no. Recommended: yes, read-only, before the repo goes private.
8. **Deploy (P0-14):** a separate named yes at the time, not now.
9. **Branch cleanup (P0-20):** yes or no to deleting merged branches after archive tags. Not blocking Phase 0.
10. **Written yes to start Phase 0** (nothing starts without it).

## Blockers answered and build directive (Abdullah, 2026-12-15 evening PT)
All eight Phase 0 blockers answered yes: (1) merge the live release branch `9574f06a` into `main`; (2) staging, second Postgres and app container on the Oracle box; (3) read-only isolation test with two test clients on production; (4) restore the authenticator step; (5) he makes the repo private and locks the MCP admin key himself, then `crm-ci` moves to the Oracle runner; (6) one free uptime monitor; (7) read-only secrets scan of git history; (8) Phase 0 approved.
Build directive: write `BUILD-EXECUTION.md` first (every phase 0 to 7 split into threads, 1 to 2 at once, build threads on Sonnet 5.5 at low effort, copy-paste kickoff prompts), add the frontend items (PR #275, restyle deploy after Phase 0, 44px buttons), add the Composio spec (`COMPOSIO-SPEC.md`, DN-24), fix the Phase 0 task count, and make the spend-cap clock injectable in production code (P0-22). Then execute Phase 0 and continue through the phases in plan order without stopping between threads. Stop only for: production deploys, any live outbound send, real client data, secrets or `.env` or Caddy or DNS or n8n or Honcho, changing `PROVIDER_MODE` or `OUTBOUND_ENABLED`, or 3+3 failed fix attempts on the same check. Never weaken or skip tests.
