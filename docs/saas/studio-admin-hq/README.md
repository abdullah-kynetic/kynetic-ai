---
type: plan
title: Portal on Studio Admin screens, plus a Kynetic HQ section
updated: 2026-12-31
status: APPROVED by Abdullah on 2026-12-31 (plan only, code is built part by part in Claude Code)
---

# Portal on Studio Admin screens, plus a Kynetic HQ section

Asked by Abdullah on Dec 31, 2026: "take the backend of the portal the frontend of studio admin and add in founder os". Then: "write the plan part by part and then push the actual code and making it happen through Claude Code."

So this folder is the plan only. No portal code changes are in this branch. Each part below has its own file with the goal, the files it touches, how it wires to the back end, when it counts as done, and a prompt ready to paste into a Claude Code session. The Claude Code session does the build.

Background: `research/portal-vision-and-similar-projects-2026-12-31.md` in the main channel's shared folder (sections 1, 2 and 10). Portal facts below were checked against `main` at commit `328852b` (Dec 29, 2026). Studio Admin facts were checked against its Base UI edition at commit `b5b8d9d` (Dec 30, 2026).

## What the three pieces are

- **The portal back end stays.** Everything in `crm/src/server`, the database, row level security, the send gate, jobs, the MCP server, permissions and flags stays exactly as it is. No part of this plan changes back end logic.
- **Studio Admin gives the screens.** Studio Admin (Base UI edition, MIT) is a free dashboard template on the same stack as the portal: Next.js 16, Tailwind 4 and shadcn on Base UI, with the same color token names. We copy its screen layouts one group at a time and wire each one to the portal's existing server code. The portal's own theme file `crm/src/styles/themes/kynetic.css` stays the one theme, so every copied screen comes out in Kynetic's warm brand.
- **Founder OS gives the ideas for Kynetic HQ.** Founder OS (Apache 2.0) is built on SvelteKit and Go, so nothing is copied. We rebuild four of its ideas as a staff only section called Kynetic HQ: an agent command view, AI usage per day, a blockers and build log view, and a Content Lab. Clients never see this section.

## What I found that shapes the plan

1. **Studio Admin uses six libraries the portal does not have:** lucide icons, zustand, react hook form, FullCalendar, the new dnd kit (`@dnd-kit/react`) and react resizable panels. Adding packages needs your yes, and it would give the portal two icon sets and two form libraries. So the plan copies the layouts and rewrites them onto the portal's own libraries (Tabler icons, TanStack Form, dnd kit core, the portal's own calendar). That costs more build time per screen but keeps the portal one consistent codebase. This is decision D2.
2. **Studio Admin lets each user change the layout** (sidebar style, content width, presets). Your design rules say layout and type stay Kynetic's and clients change only logo, primary color and business name. So the plan keeps light and dark for everyone, gives staff a sidebar collapse and content width toggle, and gives clients no layout controls. This is decision D3.
3. **Two open draft PRs already touch the shell.** PR #453 (Twenty look demo, marked do not merge) and PR #454 (Command Center, built on #453's look) both change `components/layout`, `area-nav.ts` and the styles. PR #454 also has an "Agents" tab, which overlaps the HQ agent view. The plan avoids those files until you decide what happens to #453 and #454. This is decision D4.
4. **Some HQ ideas have no data in the portal yet.** AI usage, agent runs and items waiting for review all exist (`llm_usage`, `agent_runs`, `approvals`, `held_sends`, `worker_heartbeats`). But there is no table for social posts or their numbers (needed for Content Lab), no "machine" column on AI usage (Founder OS shows usage per machine), and your Claude Code and Duet sessions are not recorded in the portal at all. Those need back end work, so they are questions, not build steps. This is decision D5 and D6.
5. **The repo's own rule is spec first, no code without an approved spec** (`docs/saas/PROTOCOL.md`). This plan is that spec. Claude Code should start only after you approve it. This is decision D1.

## Parts in build order

Each part is its own branch and its own draft PR into `main`, so you can review and merge one at a time. Parts 3 to 10 assume Part 2 is merged first, because they use the new shell. Parts 3 to 10 do not depend on each other, so up to two can run at the same time (the repo's limit is two build threads).

| # | Part | Branch | Needs merged first | Size |
|---|---|---|---|---|
| 1 | [Theme guard and performance baseline](01-theme-guard.md): remove the last raw colors, add a theme contract test, build the perf harness and record today's numbers | `t3/sa-01-theme-guard` | nothing | Medium |
| 2 | [Shell](02-shell.md): sidebar, header, search, layout controls, notices file | `t3/sa-02-shell` | Part 1 | Medium |
| 3 | [Pipeline board](03-pipeline.md): deals kanban and opportunities table | `t3/sa-03-pipeline` | Part 2 | Medium |
| 4 | [Inbox](04-inbox.md): texting inbox in the mail and chat layout | `t3/sa-04-inbox` | Part 2 | Medium |
| 5 | [Calendar](05-calendar.md): appointments in the Studio calendar look | `t3/sa-05-calendar` | Part 2 | Medium |
| 6 | [Money](06-money.md): invoices list, invoice detail and new invoice | `t3/sa-06-money` | Part 2 | Medium |
| 7 | [Team and roles](07-team-roles.md): client team page and admin users | `t3/sa-07-team-roles` | Part 2 | Small |
| 8 | [Documents](08-documents.md): file manager layout | `t3/sa-08-documents` | Part 2 | Small |
| 9 | [Tasks](09-tasks.md): tasks table with filters | `t3/sa-09-tasks` | Part 2 | Small |
| 10 | [Dashboards](10-dashboards.md): agency Today and the client dashboard | `t3/sa-10-dashboards` | Part 2 | Medium |
| 11 | [Kynetic HQ, part A](11-hq-agents-usage.md): agents and AI usage | `t3/sa-11-hq-agents-usage` | Part 2, and your answer to D4 and D6 | Medium |
| 12 | [Kynetic HQ, part B](12-hq-content-buildlog.md): blockers and build log, Content Lab | `t3/sa-12-hq-content-buildlog` | Part 11, and your answer to D5 | Medium |
| 13 | [Final pass](13-final-pass.md): full test run, screenshots, contrast check, docs | `t3/sa-13-final-pass` | all parts you approved | Small |

What the finished portal looks like, the 11 journeys (J1 to J11) and the 7 performance targets (P1 to P7) are in [00-finished-product.md](00-finished-product.md). Each part's "Done when" names the journeys and targets it must pass.

The shared hard rules are in [00-shared-rules.md](00-shared-rules.md). They include the verification loop: build, test, check every Done when item, journey and target one at a time, fix, rerun, up to 3 passes, then stop and mark the PR BLOCKED with the exact gap. Every prompt already includes the rules in full, so a Claude Code session needs only the one prompt.

## Rollout phases

The 13 parts group into five phases. Phases A to D are the build, done in Claude Code from the prompts in this folder. Phase E is what happens after the code is merged, and it is plan only: every deploy, server, DNS and provider step in it stays Abdullah's, and it reuses the portal's existing runbooks instead of new steps.

A phase starts only when the one before it has passed its exit gate. "PASS" means the verification loop (shared rule 15) wrote PASS with proof for that item. J and P refer to `00-finished-product.md`.

### Phase A. Foundation (Parts 1 and 2, one after the other)

- **Part 1** theme guard and performance baseline, then **Part 2** shell.
- **Exit gate:** both PRs merged by Abdullah. `crm/tests/perf/baseline.json` is on `main` with today's numbers. The new shell passes J4, J7 (shell only), J8, J9, J10 and J11. P1 to P4 show no route worse than its baseline, and P6 has zero serious or critical findings.
- **If the gate fails:** fix on the same part's branch. No screen part starts on a shell that fails its gate.

### Phase B. Client screens (Parts 3 to 10, two at a time)

Ordered by what a remodeler feels first: answering leads fast, then booking, then getting paid.

| Step | Parts (run together) | Why this order |
|---|---|---|
| B1 | 4 Inbox and 3 Pipeline | Speed to Lead and the lead board are the first thing a remodeler uses every day (J1, J2) |
| B2 | 5 Calendar and 10 Dashboards | Booking estimates, and the owner's morning check (J2, J4) |
| B3 | 6 Money and 9 Tasks | Quotes, invoices, deposits, follow ups (J3, J4) |
| B4 | 7 Team and roles and 8 Documents | Needed, but used less often (J5, J6) |

- **Exit gate for each step:** both PRs merged, each with a full PASS table. After B4, one check on `main` runs J1 to J6 and J11 end to end, and P1 to P5 show no route worse than its baseline.
- **If a part is BLOCKED:** the other part in the same step still merges if it passes. The blocked part waits for Abdullah's answer; the next step can start, because Parts 3 to 10 do not depend on each other.

### Phase C. Kynetic HQ (Parts 11 and 12, one after the other)

- **Part 11** agents, usage and the Command tab (PR #454 restyled), then **Part 12** blockers and build log, with Content Lab after its own spec is approved.
- **Exit gate:** both merged. J7 passes for an admin, J9 shows HQ forbidden for a VA, HQ never renders for a client or in view-as. P7 holds for the HQ reads. The Content Lab spec is either approved and built, or recorded as deferred.

### Phase D. Final pass (Part 13)

- **Exit gate:** on `main`, J1 to J11 all PASS. P1 to P7 are met, or each miss is written down as a known gap that Abdullah has accepted in writing. No open PR from this plan is marked BLOCKED. Screenshots and docs are updated. This is the "ready to ship" point. Nothing is live yet.

### Phase E. Rollout after merge (plan only)

**E0. Prerequisite: production catches up first.** Today production runs an older commit and is many migrations behind `main` (`docs/STATUS.md`). The first big deploy (P0-14 in `docs/saas/PHASE-0-PLAN.md`) brings all of that back end live and needs Abdullah's named yes. The Studio Admin screens should go out in a later, separate deploy, so that if something breaks it is clear whether the back end catch up or the new screens caused it. (Decision D10.)

**E1. Preview or staging check.** Run the finished `main` on synthetic data before production, using what already exists: the per branch preview workflow (`.github/workflows/crm-preview.yml`, off until Abdullah sets `PREVIEW_ENABLED` and its secrets) or staging on the Oracle box (`docs/runbooks/staging.md`, which Abdullah runs).
- **Gate:** the same test counts as CI on that commit, J1 to J11 pass by hand on the seed personas, and `bun run test:perf` meets P1 to P3 there. Real client data never goes to staging (DN-14).

**E2. Production deploy.** Follow `docs/runbooks/deploy.md` exactly: Abdullah names the 40 character commit, the deploy tool takes the pre deploy dump, runs migrations, switches the app and worker, and checks health; then `scripts/verify-deploy.sh <sha>` runs its 9 checks.
- **Gate:** all 9 checks PASS, including `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` unchanged. Turning outbound on is its own separate yes and is not part of this rollout.

**E3. Kynetic's own use first.** For 5 working days, Abdullah and Taha run the agency on it: Today, Sales, Money, Kynetic HQ every morning, and the client screens through tenant zero and the demo clients (view as).
- **Gate:** no blocker found in J7 to J10, Kynetic HQ shows real numbers that match `/admin/usage`, the monitoring rules in `docs/runbooks/monitoring.md` stay quiet, and no new failed jobs.

**E4. First real client.** The first client who signs gets the new screens at onboarding (`docs/runbooks/client-onboarding.md`). Before the owner gets a login, Abdullah walks J1 to J6 in view as for that client.
- **Gate:** one week with no client facing bug and no support request caused by the new screens.

**E5. Every client after that.** Each new client gets the same screens at onboarding. Demo clients are reseeded (`docs/runbooks/demo-clients-seed.md`) so sales demos show the new look.

**Why no per client switch:** there are no live paying clients yet, so the new screens reach everyone at once, and E3 (Kynetic first) and E4 (one client) happen in time order rather than through a setting. A per client "new look" switch would mean keeping two versions of every screen. (Decision D9.)

### Rolling back

Parts 1 to 11 change screens only, with no migrations, so going back is going back to the previous app image.
- **Deploy fails its health check:** the deploy tool puts the previous images back by itself (`docs/runbooks/deploy.md`).
- **Deploy passes but something is wrong:** `docs/runbooks/rollback.md`, section "When a deploy passed its health check but is wrong". Needs Abdullah's yes, because it restarts the live app and worker.
- **A database problem:** `docs/runbooks/rollback.md` and `restore.md`. A forward fix is usually safer. A restore needs Abdullah's yes naming the dump file and its time.
- **Part 12 is the exception if the Content Lab table is approved:** its migration cannot be undone, so its rollback is a forward fix.

### Steps that need Abdullah's yes

Merging each PR from this plan. Turning on the preview workflow or bringing up staging. Every production deploy, named by commit. Any rollback that restarts the live app, and any restore. Any change to `runtime.env` (including outbound and feature flags such as a `KYNETIC_HQ_ENABLED` flag if Part 11 adds one). Any DNS, Caddy or provider step. Giving the first client their login.

## How to run it in Claude Code

1. Approve this plan (D1), and answer the decisions below that the part needs.
2. Open a Claude Code session on `abdullah-kynetic/kynetic-ai` and paste the prompt from the part's file.
3. When it reports, look at its draft PR, its test numbers and its screenshots. Merge it yourself if you are happy, with "Squash and merge" (your 2026-12-31 rule for these parts: one Verified commit per part). Merging is not deploying.
4. Start the next part. Parts 3 to 10 can go two at a time once Part 2 is merged.

## Studio Admin screens we skip

These are for other industries and have no portal use: crypto, health and fitness, patient monitoring, logistics, ecommerce, products, POS, academy, HR, infrastructure, the legacy dashboards, coming soon, and the second auth page style. The portal's sign in and sign up pages stay as they are (they are tied to Better Auth and two factor). The productivity, finance and analytics dashboards are used only as a parts box for cards and charts in Parts 10 and 11.

## Decisions for Abdullah

**Approved 2026-12-31:** Abdullah approved this plan as the build spec and all 8 picks below (his words: "Approve all 8 picks"). So: D1 plan approved; D2 rewrite onto the portal's own libraries, no new packages; D3 staff get sidebar collapse and content width, clients get no layout controls; D4 PR #453 stays study only, PR #454 is restyled and becomes the Command tab of Kynetic HQ; D5 Content Lab uses a CSV upload (its table and import get their own spec first); D6 build HQ on existing data; D7 new read only functions in `crm/src/server/hq/` are allowed, with tests; D8 one branch per part. Still open: the build log source in Part 12 (pick: link to GitHub).

**Added 2026-12-31 at Abdullah's ask:** a picture of the finished product, its journeys and performance targets (`00-finished-product.md`), and a verification loop in the shared rules. Two numbers there are my proposals, not his decisions yet: P4 (no route's JavaScript grows more than 10% over its baseline, new routes at most 200 KB gzip) and the data counts in P5 beyond 10,000 contacts.

Each one says what it means for you and for your clients, then my pick. D9 and D10 were added on 2026-12-31 with the rollout phases. **Answered 2026-12-31:** Abdullah said "Yes to all three" to D9 (no per client switch), D10 (back end catch up P0-14 ships first, as its own deploy) and merging this plan into `main`.

**D1. Approve this plan as the spec before any code.**
For you: the repo's protocol says no code without an approved spec, and this plan becomes that spec. Nothing gets built until you say yes, and Claude Code follows it part by part. For clients: nothing changes for them until you merge and later deploy. My pick: approve it, with any changes you want first.

**D2. Rewrite copied screens onto the portal's own libraries, or add Studio Admin's six packages.**
For you: rewriting keeps one icon set and one form library, adds nothing to the bundle and needs no install approval, but each screen takes longer to port. Adding the packages makes copying faster but leaves two ways of doing the same thing that every future change has to deal with. For clients: they would not see the difference in looks, but extra packages make pages slower to load on phones. My pick: rewrite onto the portal's libraries, no new packages.

**D3. Who gets layout controls.**
For you: staff get a sidebar collapse and a content width toggle; the espresso sidebar and the brand stay fixed. For clients: they keep light and dark only, plus their own logo, color and name, as your branding rule says. They never see a settings panel that changes the layout. My pick: this split.

**D4. What happens to PR #453 (Twenty look demo) and PR #454 (Command Center).**
For you: #454 is built on #453's look, which the Dec 29 recheck said not to merge. If Studio Admin becomes the look, #453 should stay closed as study only, and #454 should be restyled onto `kynetic.css` and moved inside Kynetic HQ as its Tasks and Key numbers tab, so you have one home screen instead of two. For clients: none, both are admin only. My pick: keep #453 as study only, merge #454 after a restyle in Part 11, and make Command Center the first tab of HQ.

**D5. Where Content Lab gets its post numbers.**
For you: the portal has no table of your social posts and their views, likes or comments. Options: (a) you paste or upload a CSV export from each platform into HQ, which needs a new table and an import (a back end change); (b) Composio pulls them from Instagram and Facebook, which is a live connector and needs a separate yes; (c) wait until Kynetic Remodel is posting on a schedule. For clients: none, this is Kynetic's own marketing. My pick: (a) the CSV upload, built after Part 11, because it costs nothing and works for every platform.

**D6. What "agents" and "usage" mean in HQ.**
For you: the portal records its own AI work (agent runs, AI drafts, call summaries) per client, with tokens and cost. It does not record your Claude Code or Duet sessions, and it has no machine column. So HQ can show "AI usage per client per day and per feature" now, using existing tables. Per machine and your outside agents need new fields. For clients: none. My pick: build it on what exists now, and treat per machine and outside agents as a later back end change.

**D7. HQ may need new read only queries.**
For you: today's agent and usage reads are written per client. Showing all clients on one HQ screen likely needs a few new read only server functions that read across clients with the platform role. That is new back end code, though it changes no data and no rules. For clients: none, it never shows them anything. My pick: allow new read only functions in a new `crm/src/server/hq/` folder, with tests, and no schema change.

**D8. One branch per part, or one big branch.**
For you: one branch per part means 13 small PRs you can check one at a time and stop at any point. One big branch means one huge PR that is hard to review and blocks everything if one screen breaks. For clients: none. My pick: one branch per part, as in the table.

**D9. A per client "new look" switch, or everyone at once.**
For you: a switch would let you turn the new screens on for one client at a time, but every screen would exist in two versions that both have to be kept working and tested. Since no paying client is live yet, the same safety comes from time order: Kynetic uses it first, then the first client gets it at onboarding. For clients: they only ever see one portal, the new one. My pick: no switch, everyone at once, in the time order of Phase E.

**D10. Ship the back end catch up (P0-14) before the new screens.**
For you: production is many migrations behind `main` today. Shipping the back end catch up first, on its own, means that if anything breaks you know which change caused it, and each deploy stays small enough to roll back. It does mean two deploys and two named yeses. For clients: none are live, so nobody waits. My pick: P0-14 first, then the Studio Admin screens as their own deploy after Phase D.

## Questions logged by build sessions

Claude Code sessions add any back end question they hit here, with the part number.

- Part 1: `/admin/clients/[tenantId]/presence` errors when the client's presence module is off (KI-058). Should the server function return "module off" so the screen can say so?
- Part 2 (design, not back end): `DESIGN_SYSTEM.md` and this plan keep an espresso sidebar in both themes; root `DESIGN.md` describes a light sidebar with search inside it. Part 2 followed the plan (one separate commit). Which should stand?
- Part 2: contact search (`/api/search`) answers 403 for agency staff, so their palette lists pages only. Should staff get a search across clients?
- Part 10: J4 asks how each system did, but only Alex calls and reviews have a count the portal already reads. Should missed-call text-back, quote follow-up, reactivation and the rest get a client-safe weekly number (a new read)?
- Part 10: `getDashboardMetrics` returns the latest 8 activity rows of every kind, and the dashboard now hides technical ones on screen (KI-121). Should the read return only client-safe rows?
- Part 10: the plan says "charts stay on Recharts", but the client dashboard's daily chart is a server drawn SVG since Part 1. It was kept, because adding Recharts back would break P4. Is that right?
