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

## How to run it in Claude Code

1. Approve this plan (D1), and answer the decisions below that the part needs.
2. Open a Claude Code session on `abdullah-kynetic/kynetic-ai` and paste the prompt from the part's file.
3. When it reports, look at its draft PR, its test numbers and its screenshots. Merge it yourself if you are happy (merge commit, as the repo rules say). Merging is not deploying.
4. Start the next part. Parts 3 to 10 can go two at a time once Part 2 is merged.

## Studio Admin screens we skip

These are for other industries and have no portal use: crypto, health and fitness, patient monitoring, logistics, ecommerce, products, POS, academy, HR, infrastructure, the legacy dashboards, coming soon, and the second auth page style. The portal's sign in and sign up pages stay as they are (they are tied to Better Auth and two factor). The productivity, finance and analytics dashboards are used only as a parts box for cards and charts in Parts 10 and 11.

## Decisions for Abdullah

**Approved 2026-12-31:** Abdullah approved this plan as the build spec and all 8 picks below (his words: "Approve all 8 picks"). So: D1 plan approved; D2 rewrite onto the portal's own libraries, no new packages; D3 staff get sidebar collapse and content width, clients get no layout controls; D4 PR #453 stays study only, PR #454 is restyled and becomes the Command tab of Kynetic HQ; D5 Content Lab uses a CSV upload (its table and import get their own spec first); D6 build HQ on existing data; D7 new read only functions in `crm/src/server/hq/` are allowed, with tests; D8 one branch per part. Still open: the build log source in Part 12 (pick: link to GitHub).

**Added 2026-12-31 at Abdullah's ask:** a picture of the finished product, its journeys and performance targets (`00-finished-product.md`), and a verification loop in the shared rules. Two numbers there are my proposals, not his decisions yet: P4 (no route's JavaScript grows more than 10% over its baseline, new routes at most 200 KB gzip) and the data counts in P5 beyond 10,000 contacts.

Each one says what it means for you and for your clients, then my pick.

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

## Questions logged by build sessions

Claude Code sessions add any back end question they hit here, with the part number.

- (none yet)
