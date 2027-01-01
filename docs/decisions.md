# Decisions

Business decision log, entries newest first. Since 2026-11-12 the portal (`crm/`) is the source of truth for lead, client and call data; Twenty notes below are the archived copy (read-only per `CLAUDE.md`, reported removed 2026-11-15 in project memory: flag both). On a mismatch, flag both values. Do not reopen these without asking. Current choices not logged here as D-numbers (GoHighLevel-style multi-tenant SaaS direction 2026-12-09, tenant zero, the 2026-12-15 consent and observability decisions, Phase 0 approval 2026-12-16) are in `docs/STATUS.md` and `docs/saas/DECISIONS-NEEDED.md`.

## SA-04 inbox choices (2027-01-01)

No new D-number. The build session chose these; Abdullah can change them. The columns follow the width of the page area (two from 672 px, three from 928 px), so a collapsed sidebar counts. The details column shows what the contact page already reads (phone, email, company, owner, consent) through the same permission, and links to the contact. Search only narrows the 30 conversations on screen, and says older ones are not searched. A conversation opened from an older page keeps that page in the address, so its status and assignee stay right. The agency inbox groups its newest 100 messages by person; with nobody picked the middle column shows them all, as before. Studio Admin's message scroller and resizable panels were not copied.

## SA-02 frame choices (2027-01-01)

No new D-number. The build session chose these; Abdullah can change them. The sidebar is espresso in both themes, as `DESIGN_SYSTEM.md` "Shell chrome" and the approved plan say; root `DESIGN.md` still describes a light sidebar and is not edited. Clients can no longer collapse the desktop sidebar (plan D3: no layout controls for clients). Agency pages reachable in the sidebar are grouped as Business and Account, client pages as Workspace and Account.

## SA-01 theme guard choices (2026-12-31)

No new D-number. The build session chose these; Abdullah can change them. The ROI price-floor box uses the `warning` token, so its border is darker than the old amber. The kanban column uses `bg-muted`. Font, radius and shadow tokens are listed as the same in both modes; `--scrim` got an explicit dark value equal to the light one. The perf harness keeps the plan's route names as keys and loads the screen each one lands on. A budget miss fails the run even when the baseline already has it.

Abdullah, 2026-12-31: fix the slow screens and make the portal as fast and accessible as possible on any device; no budget loosened. Use Studio Admin's sizing across devices; its header and frame layout is Part 2's work. The dashboard daily trend is now a server drawn SVG instead of a chart library, and the command palette loads when the browser is idle.

Abdullah, 2026-12-31: every Studio Admin part is merged with GitHub "Squash and merge", one Verified commit per part, no rewriting of pushed history, no signing keys on the build machine. This differs from the merge-commit rule in `CLAUDE.md` and `AGENTS.md`, which are not edited yet.

## Away mode is off the shop (2026-11-30)

No new D-number. Abdullah, 2026-11-30 4:50 PM PT: remove Away mode from the shop completely (sidebar, page, send-summary, and the outbound deny). Do not migrate or delete an existing away row. Connections moves under Settings as a tab. `/dashboard/shop/connections` redirects there. This does not change outbound flags and does not deploy.

## Client self-serve import and custom fields for everyone (2026-11-13)

No new D-number (see the 2026-11-08 PST precedence note). Phase 1 of the portal build, as written in `docs/phases/phase-1.md`: custom fields are open to every client, not only the retired CRM Full level; a client's owner (not client staff, not Kynetic staff through this route) can import their own contact list with the staff import's dry run, consent rules and audit. Companies, deals and notes stay with Kynetic staff. Open question for Abdullah: KI-036 (should an import be refused consent for someone who opted out).

## Source of truth moved to the portal (2026-11-12)

Supersedes every line below that calls Twenty the business source of truth. The portal in `crm/` is where lead, client and call data is written; Twenty is a read-only safety copy and its planning records are in `docs/roadmap/`. See `docs/STATUS.md`.

## Archive tables are staff-only and agency-level (2026-11-13)

The Twenty archive lives in `archive_*` tables with no tenant id. Policy: SELECT for the web role only when `app_role()` is admin or va and no tenant is set, so view-as and client sessions read nothing. No role can write through the app; the import runs on the seed connection. The no-touch company "Kynetic Restoration (Demo)" was left out of `docs/roadmap/records.json` on purpose.

## Precedence note (2026-11-08 PST)

No new D-number. Twenty and this file already number decisions differently after Oct 24 (see the note on D-025). Assigning the next integer here would pretend to be the next Twenty decision.

This note is the current operating precedence for the entries it names. Original decision text below is unchanged.

- Operating order is the five steps in `docs/STATUS.md`. D-003 (build everything first, then switch outreach on once) is historical. The broader systems roadmap stays later. It is kept.
- D-013's five-paying-client gate is historical for sequencing. Cold-call remodelers until the first three clients are signed. Other channels wait until then. Plan 2 systems are later work, not a gate that blocks the first three.
- D-017's amounts are historical. Twenty D-023, approved 2026-10-24, is the pricing authority and supersedes D-017. This file does not copy D-023's dollar amounts. The 2026-11-08 review records that note as `93db3245-96ee-4fb8-8afd-73ae66985d95`; the id was not re-fetched here. A 2026-11-06 chat proposed further founding, regular, and custom transformation numbers. Those proposals are not approved. Do not choose again between D-017 and D-023.
- The guarantee in force is the 2026-11-05 remodeler offer in `docs/STATUS.md`. It supersedes older 14-day and monthly-fee-waiver wording. It does not replace the D-023 price schedule.
- D-018's "Retell is the platform" choice for Alex is superseded by D-025. Vapi stays parked. Nora and Emily stay on Retell and stay protected. Live ElevenLabs Alex `agent_8201m5afn2rbeb7v29xfkhh1pjef` must not be changed or invoked. D-025 item 4 (restore text wording after A2P) is not approval to edit that agent in a later session and is not approval for cold SMS.
- The CRM is one configurable deliverable. Lite and Full are not current commercial tiers. Portal `lite` / `full` flags remain internal capability. No code or schema change was made with this note.
- DNC scrub, stored consent, and quiet hours are required. A2P approval is not permission for cold SMS.

## Decision note (2026-11-09 PST)

No new D-number. Twenty and this file number decisions differently after Oct 24 (see D-025 and the 2026-11-08 precedence note). Assigning the next integer here would pretend to be the next Twenty decision.

Abdullah decided to stop running two portal lines.

- The portal implementation from `dev/codex-setup` becomes `main`. `main` is then the single build deployed to production at portal.kyneticai.com.
- A separate DEV environment is retired until after go-live. Do not deploy `dev.kyneticai.com`. Recreate a DEV environment only after go-live.
- `docs/codex/COMPLETION-PLAN.md` stays historical evidence. This decision does not install that file as the plan.
- This decision does not deploy, change DNS, or touch the live VPS. Production stays on release `350bf673` until a later explicit yes.
- The 2026-11-08 PST precedence note still governs offer, pricing, and the five-step order.

## D-001: Price is $1,500 setup + $997/mo
Status: superseded by D-017 (2026-10-13). D-017 is itself superseded as pricing authority by the 2026-11-08 PST precedence note. Do not quote this price.
Date: 2026-10-01
Why: Replaces the $750 founding setup. Guarantee terms are still not set.
Replaced: $750 setup + $997/mo.
Superseded by: D-017 (first 3 clients $4,675, clients 4 and up $8,500, three Stripe invoices at 50/25/25). Those D-017 amounts are historical as of the 2026-11-08 PST precedence note.

## D-002: Owner gate
Status: decided
Date: 2026-10-01
Why: Call only the business owner at a number tied to the owner. Drop businesses with a receptionist or front desk, because they already have someone answering.

## D-003: Build everything first, then switch outreach on once
Status: historical. Superseded for operating order by the 2026-11-08 PST precedence note. Original text kept.
Date: 2026-10-01
Why: After outreach is on it only speeds up. Never sign clients faster than a client can be set up.

## D-004: Voice first onboarding
Status: decided
Date: 2026-10-01
Why: Client A2P (SMS) registration takes 2 to 3 weeks. Voice goes live day 1, SMS when A2P approves.

## D-005: Nora is frozen, all new work goes on Emily
Status: Nora stays frozen. The "all new work goes on Emily" clause is superseded by D-010 (inbound paused) and D-025 (Alex on ElevenLabs). Do not modify Emily. Original text kept.
Date: 2026-09-28
Why: Nora is the live original. Emily is the build copy (one agent for inbound and outbound).

## D-006: Twenty is the CRM and system of record
Status: decided
Date: 2026-09-26
Why: Notion is legacy and being phased out. Never design new CRM logging in Notion.
Replaced: Notion.

## D-007: Hard rules
Status: decided
Why: No AI placed cold calls, no cold SMS at scale, no ringless voicemail drops, consent wording on any form that triggers a callback.

## D-008: Emily's voice is 11labs-Cimo
Status: decided
Date: 2026-10-05
Why: It's what Emily already had, inherited from the Inflate AI reference build (confirmed in retell/builds/_inflate-original/agent.json). Capability matters more than voice for this build; voice is a 30-second swap per client later if needed. Keeping it unblocks publishing now instead of spending time picking a new one.

## D-009: Full voice-agent build is being redone from scratch
Status: decided
Date: 2026-10-05
Why: After reviewing 9 YouTube build transcripts and 6 uploaded build artifacts on Retell/Vapi outbound voice-agent builds, decided the existing build approach was wrong and the new build (Emily rebuild + outbound speed-to-lead) should be synthesized fresh from the best patterns across all sources, not incrementally patched. 1.1 and 1.2 (Cal.com key, voice choice) still stand. See Twenty note "ACTIVE BUILD PLAN: Emily Rebuild + Speed-to-Lead Outbound (Oct 5, 2026)" for the synthesized plan and open architecture decisions.
Replaced: The prior implicit plan of patching Emily's existing n8n workflow and bolting outbound onto it with minimal changes.

## D-010: Inbound and outbound are two separate Retell agents; inbound paused, outbound is the active build
Status: decided
Date: 2026-10-06
Why: n8n forks into separate workflows regardless of agent count, so one shared agent doesn't save the hard work; cloning a Retell agent template is a one-time cost, not recurring; two separate, nameable agents match Abdullah's cold-call pitch/demo motion and let him sell/demo inbound and outbound as distinct capabilities. Resolves OPEN DECISION 1 from the Twenty note "ACTIVE BUILD PLAN: Emily Rebuild + Speed-to-Lead Outbound."
Scope: Inbound (Emily) build is paused — considered near-done, touched again only to customize for a client-specific demo. Outbound (speed-to-lead) is the sole active build target. Correction (2026-10-06): the outbound agent is not built from a merged inbound+outbound prompt — that was a wrong assumption. Abdullah's "VOICE AGENT PROMPT" upload is SOURCE TEMPLATE 05 (Twenty), an already outbound-only prompt (SolarShift) paired with a matching Facebook Ad Form n8n JSON, built for this exact speed-to-lead use case. That pair is the primary starting draft for the new outbound agent/workflow, adapted to Twenty/Cal.com and run through the SOURCE TEMPLATE 06 house style.
Replaced: D-005's parenthetical "(one agent for inbound and outbound)" description of Emily, and the open/unconfirmed status of Decision 1 in the ACTIVE BUILD PLAN note.

## D-013: Two plans. Plan 1 is the outbound agent only; five paying clients before Plan 2
Status: historical. The price in this entry was superseded by D-017, and D-017 is superseded as pricing authority by the 2026-11-08 PST precedence note. The five-client gate is superseded for operating order by that note. Original text kept.
Date: 2026-10-06
Why: The outbound pitch gets us in front of qualified owners and makes money fastest. The full system is what we follow through on once we have credibility.
Plan 1: sell only the outbound speed to lead agent to owners already running Meta ads. Price is D-017, which replaces the $1,500 setup + $997/mo figure this decision originally used. Gate: 5 paying clients (Quentin's partnership terms still finalize at 5). Plan 2 (Revenue Recovery System): Reputation Engine, Inbound AI Receptionist (Emily), Lead Recovery and Nurture. After the gate, either stay on Plan 1 and sell the three as upsells to the same clients (if Plan 1 scales well) or reassess and bring Plan 2 forward as its own pitch. Plan 2 pricing is undecided.
Naming: "speed to lead" only means the outbound agent. Inbound is the Inbound AI Receptionist.
Consequence: Twenty task titles carry [P1]/[P2]. The Phase 7 demo gate uses the outbound demo. Package Menu and Offer Definition are Plan 2 reference only. If the fork is decided before client 5, Plan 1 onboarding should leave room for upsells.
See: Twenty note "BUSINESS MODEL: Two Plans".

## D-016: Demo is built on AM-1 Roofing's profile (option B), everything copied, only the name changes
Status: decided (amended 2026-10-08, later)
Date: 2026-10-08
Why: Abdullah's method is to copy a real, well-run business, build the demo from it, pitch it, then rename. AM-1 Roofing Inc (Bend, Oregon) is a close friend's company he expects to demo for and possibly sign, so the demo and the eventual client build use the same data. Spoken name is "Kynetic Roofing" (confirmed Oct 8; "KyneticAI Roofing" is not used). Timezone America/Los_Angeles.
Amendment: the original guardrail that kept AM-1's phone, email, address, license, ratings and certifications off the demo is withdrawn. The Kynetic Roofing (Demo) company record in Twenty now carries phone (541) 388-3621, address 52 SE 9th St Bend OR 97702 and rating 4.6 from 88. The Twenty note "BUSINESS PROFILE: Kynetic Roofing (Demo)" holds the rest (website, emails, owners, CCB license, certifications). The website field stays empty on the demo company because Twenty blocks one domain on two companies. The company record and the client account are both kept: the client account is what leads and calls link to.
Guardrails that remain: no dials to the AM-1 office number and no call to AM-1 without the owner's OK (owner gate D-002 not formally checked); unverified items (Meta ads, free estimate, financing, Facebook page, exact rating) are never stated as facts; Alex's warranty line stays generic unless Abdullah changes it; test calls only to numbers the tester owns, with consent.

## D-015: Plan 1 demo niche and names
Status: decided
Date: 2026-10-07
Why: Roofing only for the first build. Demo business is Kynetic Roofing (renamed Oct 8, 2026 from Summit Ridge Roofing; used everywhere in Retell, n8n and Twenty), agent Alex. Kynetic Restoration (Demo) stays with Plan 2. Roofing is high ticket, urgent, owner operated and runs on Meta lead ads; the Dallas Muse test found 25 real advertisers. Solar waits for counsel (1.4) and has different qualifiers. Kitchen and bath is the second niche to test (2.3). This is judgment, to be checked against Ad Library counts in task 2.1.
Consequence: PROMPT.md is filled in for Kynetic Roofing; a Cal.com event type for a roof inspection is needed.

## D-014: Outbound v1 architecture
Status: decided
Date: 2026-10-07
Why: Keeps v1 to two endpoints and one secret (the post call endpoint); matches D-012.
(1) Lead entry is an n8n form for now (stands in for the Meta lead form), with consent wording and checkbox; consent text, timestamp and source stored in Twenty. (2) Two n8n endpoints: the n8n intake form (public) and one post call endpoint filtered to `event == call_analyzed` with header auth (KI-005). Corrected Oct 7: check_availability_cal and book_appointment_cal are native Retell tools that call Cal.com directly (see the Emily snapshot llm.json), so no tools endpoint or action router is needed in v1; it is only needed later for a custom tool such as opt out logging or human transfer. (3) Light pre call gate: E.164 phone check, no re-call of the same phone within 24 hours of a new submission (scheduled retries not blocked), consent check; owner qualification stays upstream (D-002). (4) Opt out logging tool waits for 3.6. (5) Correction: Source Template 05 has no action router or tool webhooks (form trigger, Vapi call, 30s polling, analyzer, Sheets); the router is our own design.
Needs approval before building: adding Cal.com tools to the new outbound Retell agent.

## D-011: Outbound agent discloses it is an AI and that the call may be recorded
Status: decided
Date: 2026-10-06
Why: Of 14 reviewed sources, 4 disclose, 3 do not, none give conversion data or a legal basis. Fits D-007 (consent wording). Approved opener: "Hi, is this {{first_name}}? This is [Name], an AI assistant calling from [Company] about the form you just submitted. This call may be recorded. Is now an okay time?" Consent text, timestamp and lead source are stored in Twenty with every lead.
Consequence: Drop "Never mention AI" from the SolarShift prompt. Never deny being an AI. Counsel to confirm current AI-voice disclosure rules (task 1.4).

## D-012: Outbound v1 call handling
Status: decided. Item 2 (retry cadence) superseded by D-020 (2026-10-17); the rest stands.
Date: 2026-10-06
Why: Keeps v1 small and testable. (1) Hang up on voicemail, log as voicemail, retry; leaving a voicemail is TBD. (2) First call within about 60 seconds of form submit, retries at 5 min, 1 hour, next day, max 4 attempts, run by a scheduled sweeper over Twenty. (3) gpt-4.1 + 11labs-Cimo, revisit after test calls. (4) Human transfer deferred past v1. (5) Retell webhook filtered to the final analyzed event replaces the polling loop; structured outcome from Retell native post-call analysis; Twenty record ID passed in call metadata.

## D-017: Plan 1 price is $4,675 for the first 3 clients and $8,500 after that
Status: historical. Superseded as pricing authority by Twenty D-023 (approved 2026-10-24; see the 2026-11-08 PST precedence note). Do not quote these amounts. Original text kept. Quentin signed off on this entry on the date below.
Date: 2026-10-13
Why: Final price for the outbound speed-to-lead package. The first 3 clients pay $4,675. Clients 4 and up pay $8,500. Each client is billed as three Stripe invoices: 50% at the start, 25% when the system is built and sent for testing, and 25% at completion. Not a monthly subscription.
Replaced: D-001, and the price line originally in D-013.
Scope: Plan 1 only. Plan 2 pricing is still undecided. The 5-client gate in D-013 still stands.

## D-018: Retell is the platform; Vapi is parked. Two Retell workspaces
Status: historical for Alex's platform. Superseded for Alex by D-025. Vapi stays parked. Nora and Emily stay on the Retell workspace named here. Original text kept.
Date: 2026-10-13
Why: New voice work stays on Retell. The Vapi side experiment is parked. Its workflows were renamed and deactivated. The builder prompt is in `archive/vapi/` and is not a build spec.
Workspaces: `abdullahblitz` is for new builds, including the Alex outbound agent. `kyneticai` is the older workspace and holds Nora and Emily. Nora stays frozen.
Note (2026-10-17): the builder prompt named above was removed from main; see D-019.
Note (2026-10-25): partly superseded by D-025 (ElevenLabs is the voice platform for Alex).

## D-019: Legacy material removed from main; recoverable via tag
Status: decided
Date: 2026-10-17
Why: Main holds only current Kynetic AI material, organized around the four context files. Legacy material was removed from main, not moved to another repo. Recoverable via tag `archive/pre-reorg-2026-10-17`. No separate archive repo.
Removed: `archive/` (Vapi prompt, lead-scrape flow, trade-receptionist export, SeldonFrame BUILD_LOG), the duplicate `Claude Skills/brand-profile-generator`, and the generic `deep-research` and `frontend-design` skills.

## D-020: Outbound retry cadence and calling window are as built
Status: decided
Date: 2026-10-17
Why: Abdullah chose the behavior the n8n workflow "Outbound Speed to Lead" (`m2YJwZ1l8DTzyEkw`) already has over the D-012 retry plan. Attempt 1 goes out on form submit. After a no-answer or voicemail on attempt 1, a fast retry runs about 90 seconds later; if it does not run, the 5-minute sweeper picks the lead up at +10 minutes. After a no-answer or voicemail on attempt 2, the next try is about 60 minutes later. Maximum 3 attempts. Calls only inside 8:00 to 21:00 in the lead's local time (time zone from ZIP, then area code); outside the window the lead is queued for the local morning.
Replaced: D-012 item 2 (retries at 5 minutes, 1 hour and next day, maximum 4 attempts) and the 9:00 to 20:00 Pacific window in BUILD_PLAN.md. The rest of D-012 stands.
Note: the first attempt was tested end to end on Oct 15. The retry path has not run yet.

## D-021: Portal access is invite-only; Google sign-in is for clients only
Status: partially superseded by D-026 (2026-11-09). Invite-only access still stands. Passwords, client-only Google, and backup codes do not.
Date: 2026-10-17
Why: Abdullah wants only people he invites to be able to sign in, with no public sign-up. Industry practice (OWASP authentication and forgot-password cheat sheets, NIST SP 800-63B) is closed registration with single-use expiring invite tokens, generic responses that don't reveal who has an account, length-based password rules with a breached-password screen and no composition or rotation rules, and MFA with a recovery path for privileged users.
Decided: Accounts are created only by an admin invite; the invitee sets their own password. Google sign-in is allowed only for a client user that already exists and has a verified matching Google email; it never creates accounts. Admins stay on password + TOTP (+ recovery codes) because an OAuth round trip cannot ask for TOTP.


## D-022: The single portal deploy path is server-side `portal-deploy`; the `bob-box-ovh-vps` key keeps full root
Status: decided
Date: 2026-10-18
Why: Abdullah said he is fine with the `bob-box-ovh-vps` key keeping full root on the VPS (KI-010) and left the choice of deploy path to Claude. `portal-deploy` is the one with a health check and automatic rollback, only deploys commits on `main`, and is already what the restricted `deploy` key and the GitHub Action run.
Decided: Portal deploys go through `/usr/local/sbin/portal-deploy` (via the restricted `deploy` key). `portal/deploy/deploy.sh` is not used for routine deploys, because both overwrite `/opt/portal/src`. The `bob-box-ovh-vps` key keeps full administrator access.

## D-025: ElevenLabs is the voice platform for Alex (v1 strict); text promise removed until Twilio A2P approves
Status: decided for the platform choice. Item 4 is limited by the 2026-11-08 PST precedence note: it is not approval to edit live agent `agent_8201m5afn2rbeb7v29xfkhh1pjef` and it is not approval for cold SMS.
Date: 2026-10-25 (verdict given 2026-10-22)
Why: The Retell vs ElevenLabs bake-off (task 3.9) is closed. Abdullah called the verdict: ElevenLabs wins, and the v1 strict prompt goes live ("v1 is perfect"). v1 is the only prompt with a clean booked call (Oct 21, 0 stacked questions in 19 turns, median response delay 0.14 s). The 13-point scorecard, the v2 re-run and edge scripts 3, 4 and 6 were not run; the verdict is Abdullah's call.
Decided:
1. Alex runs on ElevenLabs agent `agent_8201m5afn2rbeb7v29xfkhh1pjef` (v1 strict prompt, blitz account `abdullahblitz24`). The v2 loose agent `agent_9701m5afn5rxehardsqttkq3pbjh` is not used.
2. Free tier, demos only until the first client signs. No paid plan, no phone import and no outbound dialing from ElevenLabs yet. Full go-live plan: `docs/plans/ALEX-ELEVENLABS-GOLIVE.md`.
3. On 2026-10-22 the live v1 prompt was edited to stop promising a text, because no text can be sent until a Twilio A2P campaign is approved. It still collects the contact number for the booking and ends with "You're all set. Anything else?". Before and after prompts: `providers/elevenlabs/golive/`.
4. Standing approval (Abdullah, 2026-10-22): once the Twilio A2P campaign is approved, Claude restores the text wording itself and adds the SMS tool from `providers/elevenlabs/SMS_TOOL.md`, without asking again.
5. The Retell Alex build (agent `agent_71e3cfc8384aa38a910a506b53`, n8n `tXJwNTkNgKGnp0Ab`) is parked, not deleted. It was not activated.
Replaced: D-018 item 2 and 3 as far as they make Retell the platform for Alex. Still stands from D-018: Vapi stays parked, and Nora and Emily stay on Retell workspace `kyneticai`, frozen.
Note: Twenty and this repo number decisions differently after Oct 24. Twenty has D-023 as the offer and pricing decision; the repo branches `feat/brand-revamp` and `fix/a2p-privacy-terms` carry D-023 (site rebuild) and D-024 (offer). D-025 was the first number free in both. Flag for Abdullah: reconcile D-023/D-024 when those branches merge.


## D-026: Portal clients use email codes; staff use Google plus a QR authenticator
Status: decided
Date: 2026-11-09
Why: Abdullah asked for the portal sign-in to match how people actually use it. Clients should type a one-time email code. Staff should enroll TOTP from a QR code. Backup codes are easy to lose and were removed. The portal stays invite-only, with no passwords.
Decided:
1. Client log-in and first-time sign-up both use a 6-digit email code. A code is sent only for an active membership or a valid pending invitation, and never for staff. Every other address gets the same message and no email. Codes expire in 10 minutes, allow five tries, and are rate limited with the existing sign-in rules. Sends and failures are audited as a hash of the address, never the code.
2. Sign-up is invite activation (code, then a name). Log-in is for people who already have access. Uninvited sign-up creates no account.
3. Staff sign in with Google, then scan a QR code. The setup key stays hidden until "Can't scan the code?". Backup codes are not shown and cannot be used.
4. Another admin resets a staff authenticator from Users. That is audited, signs the person out, and emails them when a mailer is configured. The only admin uses `crm/scripts/emergency-reset-staff-totp.ts` with the database owner URL. Magic links stay on the server for links already issued. The log-in page does not offer them.
Replaced: the password, client-only Google, and backup-code parts of D-021. Invite-only access from D-021 still stands.

## 2026-11-04 — verified sessions replace anonymous admin open mode (dev branch)

Abdullah explicitly requested removing the anonymous admin default, requiring verified server-side sessions for `/admin`, restricting persona switching to an explicit non-production flag, unit tests, and no deployment. This supersedes the anonymous open-mode behavior for the implementation on `dev/codex-setup`. Production remains unchanged. Existing role permissions (including authorized Kynetic support) remain intact. The checker now probes only DEV_PORTAL_URL under the no-production-request instruction; its results do not certify production access controls.

## 2026-11-04 — tested main merges authorized; restore the missing sign-in flow

Abdullah explicitly authorized merging completed/tested work into main so the existing authored commits can contribute to the GitHub profile. Preserve individual commits with a merge commit; do not squash or rewrite shared history. This overrides the earlier main prohibition for the approved merge. Restore and verify the missing invitation-only sign-in/session-issuance and staff 2FA paths before merging the session-enforcement work. Source merge does not authorize or trigger a manual VPS deployment, workflow activation or live-provider changes.

## 2026-11-13 — phase 3 build defaults (no new decision needed from Abdullah)

Client Usage page keeps dollar cost hidden (KI-032 default, recommendation unchanged). All Phase 3 sending is behind flags that stay off: `OUTBOUND_ENABLED`, `REVIEW_REQUESTS_ENABLED`, `SUPPORT_ALERT_EMAIL_ENABLED`. The Terms gate stays off pending counsel (KI-026).

## 2026-11-13 — phase 4 part 2 defaults (one decision still open for Abdullah)

Visitor IP is the LAST `X-Forwarded-For` entry (the one Caddy adds), not the first, for rate limits and audit addresses. Service tokens stop working while a client is suspended or offboarded. Still open: whether staff keep the email-code login once real client data is in the system (KI-033; recommendation in `docs/security-review-phase-4.md` S-05: turn it off, or keep it only with a hardware-key or passkey mailbox).

## 2026-11-13 — phase 5 AI layer defaults (decision still open for Abdullah)

All model calls go through `server/llm`, which checks the switch, the chosen model, the per-client monthly cap, then logs the prompt, answer and approver. Nothing under `server/llm` or the adapter may import or name consent, DNC, quiet-hours or call-dispatch code (a test enforces it), so a model can only produce text. Customer-facing output (message drafts) is a draft until a signed-in person approves it; sending then goes through the unchanged outbound gate. The research brief writes only facts whose quote is found word for word in the record; the rest are suggestions a person accepts. No model id is guessed: each task stays unrunnable until a model is chosen from its eval run. Still open: the default monthly AI cap per client (built as 500 cents, low, raised by hand per client on the client page).


## 2026-11-13 — phase 6 defaults (no new decision needed from Abdullah)

The portal owns consent, quiet hours and DNC; every follow-up passes the outbound gate at send time. Sequences run in the portal worker; n8n only brings Alex's results in. Kynetic admin approves client edits to automations. Cal.com sync is off by default and off in stub mode. n8n workflow changes live in the repo as drafts until Abdullah says yes.

## 2026-11-14 — website home is the short static page; Score and FAQ removed

Abdullah chose the simple jtsolutions-style home: hero, why now, what changes, services map, how it works (audit, build, run), final call. The free AI Score section and the FAQ were removed after trial. The site serves every industry. It went live on www.kyneticai.com the same day at his yes. Back end for any future Score stays parked (KI-042).

## D-027: The MCP server reaches clients through the owner admin key as well as per-client tokens
Status: decided (built, not deployed)
Date: 2026-11-23
Why: Decision 11-20 asked for two key types: an admin key for every client and the platform, and a client key for one workspace. The portal already has both. The MCP server needed a way to send each. Abdullah left the design choices to the build ("full permission to do anything you need").
Decided:
1. Every tool has an `auth` kind. `client` tools use the client's registered token, or the admin key with `X-Kynetic-Client` when none is registered. `agency` tools always use the admin key and `client` names the agency workspace. `platform` tools use the admin key with no client header and no `client` input.
2. The admin key comes from `KYNETIC_MCP_ADMIN_KEY`, is format-checked at startup, and is never returned or logged. A tool that needs it is refused before any call when it is missing.
3. The portal keeps its own one-way rules and the tools mirror them: caps only lowered, email flags only switched off, outbound only paused, no reinstating a suspended client, no voiding a signed contract. Loosening one is a portal change and Abdullah's call.
4. Two settings tools can turn customer-facing activity on in the portal's own data: `update_alex_settings` (pause or resume Alex) and `set_automation` / `set_client_module`. Real sends stay off while OUTBOUND_ENABLED is off and PROVIDER_MODE is stub, which no tool can change. Abdullah should confirm he wants these two exposed before the server goes live.
Replaced: nothing.

## D-028: Restore the authenticator for staff (2026-12-16 PST, P0-07)
Decided: Abdullah approved restoring the authenticator step for owner and partners (Phase 0 blocker 4, 12-16 02:50Z). Done: the `STAFF_EMAIL_LOGIN` bypass is removed from code; staff sign in with Google plus TOTP only (SECURITY 2.1 unchanged). Why: a mailbox takeover must not equal admin access. Effect starts at the next deploy; see KI-033.

## 2026-12-17: T2-D build choices for calendar busy time and booking analytics
Decided by the build thread inside the approved Phase 2 specs; disagree and it changes. (1) SPEC-2-05 ships busy time only, behind a fake provider and the off flag `GOOGLE_CALENDAR_SYNC_ENABLED`; pushing portal appointments to Google, conflicts, the webhook channel and the OAuth connect flow wait for the Google OAuth app (OQ-3). (2) SPEC-2-09 reads base tables and aggregates in code instead of the SQL views of migration 1147; a daily rollup table is the follow-up if it gets slow. (3) Booking numbers get their own read tool `get_booking_report` instead of extra fields on `get_kpi_summary`, so every service route keeps a tool. (4) The report has no module gate because there is no `booking` module key yet.

## 2026-12-16: T3-C money backend choices (build thread, pending Abdullah's confirmation)

Public quote and invoice pages use a token resolver plus a system-role tenant context (the booking-link pattern). Module keys `quotes` and `invoices` were added to `module_catalog` so the outbound gate can check them per tenant. A milestone coming due only drafts an invoice and notifies the owner; issuing and sending stay a human action. Full list in `docs/saas/specs/phase-3/BUILD-NOTES-T3-C.md`.

## 2026-12-17: T5-C form pipeline choices (build thread, pending Abdullah's confirmation)

Decided by the build thread inside the approved Phase 5 specs; disagree and it changes. (1) A submission's IP is kept past the 395-day window only when a `portal_form` consent with the same contact, form version and IP exists, since consents have no submission column. (2) The daily form cap (500 per business) stores the overflow as `spam_dropped` and tells the owner once a day. (3) A failed form lead is marked `failed` with a short code and replayed only from `failed`, so a replay never makes a second lead. (4) Consent evidence PDFs are owner and Kynetic admin only, every export audited. Full list in `docs/saas/specs/phase-5/BUILD-NOTES.md` (T5-C).

## 2026-12-17: T4-C2 agent runtime build choices (build thread, inside SPEC-4-07 to 4-09; disagree and it changes)
(1) A recipe runs only when `AGENTS_ENABLED` is on, the client has the recipe's module (`quotes` for quote drafts), the LLM is on with a model chosen, and a Kynetic admin approved that recipe version for that model from a passing eval report. There is no `automations` row per agent recipe; the recipe settings GET shows the computed state and PUT stays refused for agent keys. (2) The run timeout counts from each start or resume, so time waiting for a person does not time the run out. (3) Agents never send. An approved message draft is sent by a person through `sendApprovedDraft`, which goes through the outbound gate; no screen or route calls it yet. An approved quote is created as a draft quote by the runtime after approval, never sent. (4) Composio read tools are not in the runtime yet; the only tools are `get_contact`, `propose_quote` and `draft_message`. (5) The client Runs page and the owner recipe-quality page are not built (UI). (6) The first recipe is `quote_draft` v1 with a synthetic 8-case set (4 compliance traps); pass bar 0.85 and every trap must pass. Notes and open questions: `docs/saas/specs/phase-4/BUILD-NOTES-T4-C2.md`.

## 2026-12-17: T4-A2 hook replay and recipe settings screen choices (build thread, pending Abdullah's confirmation)

Decided by the build thread inside the approved Phase 4 specs; disagree and it changes. (1) SPEC-4-S1-02 said delivery rows store no payload; a failed row now keeps the ids-only envelope so the replay button can re-enqueue the same event (a check constraint keeps it on failed rows only). (2) The failure alert counts across clients through a system-only `SECURITY DEFINER` function, the same pattern as `tool_health_tenants`. (3) `automations` gained `config_changed_at`, `config_changed_by` and `config_changed_via` because the settings screen must show who changed settings last and app roles cannot read `audit_log`. Full list in `docs/saas/specs/phase-4/BUILD-NOTES-T4-A2.md`.

## 2026-12-17: T3-E usage rebilling, collections and tax choices (build thread, pending Abdullah's confirmation)

Decided by the landing thread inside the draft Phase 3 specs; disagree and it changes. (1) SMS rebilling is pass-through only until `sms_segments` exists, email cost rides on the SMS meter, and LLM rules are cost-based only. (2) Rebill periods are UTC calendar months (OQ-3-14). (3) Collections reminders use fixed, non-threatening templates; every reminder needs the owner's approval except an opt-in automatic first one; caps are 5 days apart and 5 per invoice, owner can only tighten. (4) Approving a reminder sends it straight away through the outbound gate; there is no separate send queue. (5) A payment cancels waiting reminders in the same transaction. (6) The tax note must be accepted before a quote or invoice with tax goes out, and refunds return tax pro rata with the remainder on the last refund. Both new flags (`USAGE_REBILL_ENABLED`, `COLLECTIONS_SEND_ENABLED`) are off. Full list in `docs/saas/specs/phase-3/BUILD-NOTES-T3-E.md`.

## 2026-12-17: T6-D broadcast screens and upgrade alert choices (build thread, inside SPEC-6-02; disagree and it changes)
(1) Only the account owner (and a Kynetic admin inside the client) can build and schedule broadcasts; staff see the no-permission copy. (2) The consent box and the multi-day "I understand it takes N days" box are form checks before scheduling; the gate still checks each person at send. (3) Changing a draft's sender, subject, preview text or body clears its test send. (4) Send later is entered in UTC for now. (5) `email.upgrade_recommended` is a once-a-day staff alert per reason, names no prices, buys or changes nothing. (6) Read-only MCP tools only (`list_email_broadcasts`, `get_email_broadcast_stats`); no create or schedule through tokens (Q-9). (7) The screens are not in the sidebar yet (open question). Notes: `docs/saas/specs/phase-6/BUILD-NOTES-T6-D.md`.

## 2026-12-17: T7-A custom domains build choices (build thread, inside SPEC-7-05; disagree and it changes)
(1) The Caddy ask answer is never cached (spec: 30 s), so a removed host is refused on the next ask. (2) Spec error codes map onto the closed error list: `CONFLICT` with `in_use`, `limit`, `not_active`; `VALIDATION_FAILED` for invalid or reserved names. (3) Custom hosts serve only `/book/<slug>`, `/f/<slug>`, `/p/<slug>` and the booking API of that host's client; token pages (`/r`, `/q`, `/i`, `/u`, `/b`, `/s`) stay on the portal address because their path names no tenant. (4) Status notices are in-app only and written on the status change. (5) The `custom_domains` module check is in the Domains screen actions, not the service. (6) Public suffixes are checked against a built-in common list; a full list needs a new package. (7) Re-checks run from one 5-minute sweep job. (8) Live DNS and TLS checks run only with `PROVIDER_MODE=live` and the flag on. Staff add domains; owners view and press Check now (OQ-7-04 default); 3 per client (OQ-7-05 default). Caddy, firewall and DNS steps for Abdullah: `docs/saas/specs/phase-7/BUILD-NOTES-T7-A.md`.

## 2026-12-17: T4-C2 part 2, MCP and API parity choices (build thread, inside SPEC-4-10; disagree and it changes)
(1) No `send_message` MCP tool. Section 7 of the spec left it open, and the existing MCP rule is that no tool sends; the send route stays in the list of routes without a tool. (2) `set_tool_allowed` uses the client-owner rule, so through the API a read tool can be turned on, any tool turned off, write tools stay staff-only in the portal and send tools are refused. (3) The "Everything" scope preset leaves out `agents:run` as it already left out `messages:send`, so starting an agent run takes a deliberate choice. (4) `POST /api/service/agents/{recipe}/runs` requires an Idempotency-Key and stores it as `svc:<key>` on the run, so a retry returns the same run. (5) The service run reads show client-safe runs only and never step payloads. Open questions: `docs/saas/specs/phase-4/BUILD-NOTES-T4-C2.md`.

## 2026-12-17: T6-B email editor and sequence build choices (build thread, pending Abdullah's confirmation)

Decided by the build thread inside the approved Phase 6 specs; disagree and it changes. (1) Migration 1380 adds `automation_steps.config` and a `cancelled` run status, which the spec assumed existed. (2) No new `email:send` scope: a template step over HTTP uses `messages:send` with a required idempotency key, `runId` and `stepKey`. (3) Marketing steps reuse `EMAIL_BROADCASTS_ENABLED` as the marketing switch until Q-13 names a flag. (4) A template's kind must match the step's stream. (5) `consent.revoked` cancels every active run for the contact. (6) A step still `queued` answers "in progress" and retries; it is never reported as sent. Full list in `docs/saas/specs/phase-6/BUILD-NOTES-T6-B.md`. Part 2 screens: (7) only the owner and admins edit templates or send a test, staff and VAs read; (8) no autosave, the chip shows the last save; (9) at phone width the preview sits under the blocks instead of in a full-screen overlay.

## 2026-12-17: Phase 5 leftovers, image upload and weekly page audit (build thread, inside SPEC-5-05 and 5-07; disagree and it changes)
(1) Landing page image upload refuses a wrong type with 400 `VALIDATION_FAILED` and a storage failure with 502 `PROVIDER_ERROR`, because the error code list is closed. (2) An upload is idempotent by content (asset id from page and image hash). (3) The weekly `public.audit` job renders pages in process with the `/p` loader and renderer instead of a loopback HTTP call. (4) `PUBLIC_AUDIT_ENABLED` defaults to false under the flags rule, though the spec says on. (5) No admin alert on a weekly fail yet. Notes: `docs/saas/specs/phase-5/BUILD-NOTES.md` (leftovers thread).
Added the same day: (6) check waivers are one check on one page, by a Kynetic admin inside the business only, reason of 20 or more characters, at most 90 days, audited, no edit or delete; the failing result is still stored as `fail` with the waiver named. (7) In-page anchors such as `#quote` are now allowed in public page links, so the hero button reaches the form.

## 2026-12-17: Phase 6 leftovers, Settings > Email sending

Built the client domains page and health card (SPEC-6-01 section 10, SPEC-6-06 section 10) at
`/dashboard/settings/email`. Departures: (1) every UI state is checked on a test-only state page
`/dev/email-states` behind COMPONENT_GALLERY=1, which draws the same components; (2) with
EMAIL_DOMAINS_ENABLED off the page lists domains read-only under the spec's flag-off notice; (3) no
Remove button, because removing calls Resend's delete; (4) the admin read view and the admin health
table with Resume are not built yet. Details in docs/saas/specs/phase-6/BUILD-NOTES-LEFTOVERS.md.

## 2026-12-17: Phase 4 leftovers, AI runs and Recipe quality screens

Built the client AI runs screens under Settings (SPEC-4-07 section 10) and Recipe quality under
Admin > Settings (SPEC-4-09 section 10). Departures: the run page shows the checkpoint read-only,
because the approve or decline screen and the send-approved-draft screen wait on Abdullah (T4-C2
question 5); Approve and Revoke are for Kynetic admins only, a VA can look. Details in
docs/saas/specs/phase-4/BUILD-NOTES-T4-C2.md.

## 2026-12-17: Phase 6 email follow-ups (build thread, inside SPEC-6-05; disagree and it changes)
(1) SPEC-6-05 section 5 names scopes `email:templates:read|write`; only the read scope is built, with one read-only route and the MCP tool `list_email_templates`. The write scope waits for the same answer as broadcasts (Q-9). (2) The list returns no template blocks, only names, subjects, preview text, version and block count, so a token cannot read a template's full copy. (3) Click retention (13 months) runs inside the existing daily retention purge, measured from `clicked_at` in UTC calendar months.

## 2026-12-17: T5-C form file uploads (build thread, pending Abdullah's confirmation)

Decided by the build thread inside the approved SPEC-5-06; disagree and it changes. (1) Uploads ship behind `FORM_UPLOADS_ENABLED`, off by default. (2) Upload errors use the closed error codes as field errors under `VALIDATION_FAILED`. (3) Duplicates are stopped by the submission's idempotency key, so a file is never stored twice. (4) With no scanner chosen (OQ-5-11) files are stored as `skipped` and can be opened; infected or unchecked files never can. (5) Form files are purged after 90 days inside the nightly retention job. Full list in `docs/saas/specs/phase-5/BUILD-NOTES.md` (T5-C part 2).

## 2026-12-17: T5-C Forms screens under Leads (build thread, pending Abdullah's confirmation)

The Forms list, builder and Submissions screens are a tab under Leads (`/dashboard/leads/forms`), since the client sidebar holds at most six areas. The builder edits fields, consent blocks, success message and embed sites; show rules and spam settings keep their saved values until a later pass. Full list in `docs/saas/specs/phase-5/BUILD-NOTES.md` (T5-C part 3).

## 2026-12-17: T7-B platform admin build choices, part 1 (build thread, inside SPEC-7-08; disagree and it changes)
(1) Size counting runs inside a read-only system context per client, not outside any client context, so row security still applies to the counts. (2) `tenant_size_snapshots.recorded_at` is added because `taken_at` is a day key; the stale rule reads `recorded_at`. (3) "Watch" starts at 80% of a cap inclusive, matching the Usage page. (4) `va` is the read-only partner and support role: it can read Health and DB size, never suspend, resume or export. (5) The storage CSV export uses the existing export limit (5 per hour) keyed per person. (6) New events `tenant.suspended` and `tenant.resumed` are emitted on a real change only; a repeat changes nothing and emits nothing. (7) Suspend saves the earlier status and resume restores it; offboarded clients cannot be suspended or resumed. (8) The screens live under Clients (Health, DB size tabs) instead of a new `/admin/platform` area, because the admin sidebar is fixed at six areas. Notes and questions: `docs/saas/specs/phase-7/BUILD-NOTES-T7-B.md`.

## 2026-12-17: T7-B client deletion build choices, part 2 (build thread, inside SPEC-7-08; disagree and it changes)
(1) The delete order is computed from the schema on each step: tables no other client table points at go first, and a group of tables that point at each other (forms and their published version, invoices and payment milestones) is deleted in one statement. (2) Append-only and frozen-row triggers allow a DELETE only from `kynetic_rollup` while `app.tenant_delete` names that row's client, which only the delete step sets; every other delete is still refused. (3) Keep-list: `audit_log` (staff action evidence, no foreign key) and `tenant_deletion_requests` (the certificate). (4) The recordings note is required text of 1 to 500 characters on the request. (5) "Good backup" means an ok nightly or manual run finished after offboarding; a restore test does not count. (6) "Export downloaded" means a ready export and an audit row `tenant.export_download` for the client. (7) A second request while one is open answers `OPEN_REQUEST` before the queued-jobs check, so the admin sees the real reason. (8) Two requests a day per staff user, counted on every attempt. (9) Turning `TENANT_DELETE_ENABLED` off marks a running deletion stopped (`FLAG_OFF`) before its next step; only a person resumes it. Questions: `docs/saas/specs/phase-7/BUILD-NOTES-T7-B.md`.

## 2026-12-17: T7-B scale and cost review build choices, part 3 (build thread, inside SPEC-7-10; disagree and it changes)
(1) The load-test CLI is one file, `crm/scripts/scale-test.ts`, run as `bun run scale:test`, instead of a `scripts/scale/` folder. (2) Only the `dashboard_read` and `lead_intake` scenarios are built; they run in the same process against the database rather than over HTTP, so they measure query and job cost, not the web server. The other five scenarios and the host sampling for A4, A5, A11 and A12 wait for staging and are marked deferred. (3) The guard also checks `DATABASE_URL_WORKER` and `DATABASE_URL_SEED`, treats anything but the exact text `false` for `OUTBOUND_ENABLED` as on, and never prints a URL. (4) The run log only accepts `staging` or `local`; a database check refuses `production`. (5) Synthetic clients are removed through the SPEC-7-08 deletion job with a synthetic request that skips the backup, export and delete switch checks; it is limited to `loadtest-` slugs with names ending "(synthetic)" and refuses protected clients. A database check keeps real requests needing a requester, backup and export. (6) Cost total = call cost + message cost + AI spend rounded up to whole cents; a month with a missing source or no usage rows shows "unknown", never 0. (7) Size columns are the latest nightly snapshot inside the month. (8) The run list under the cost table shows each run's results inline instead of linking to a result file, because the results are stored in the database row. (9) The cost screen is a Clients tab (`/admin/clients/cost`) beside Health and DB size, matching part 1. Questions: `docs/saas/specs/phase-7/BUILD-NOTES-T7-B.md`.

## 2026-12-23: Half-month-one counting not applied; code vs the Dec 17 to 21 pricing decisions (S4-C3, build thread; disagree and it changes)

(1) **The "half-month-one counting" research could not be found.** I searched GBrain (`offer-and-sales/pricing`, `decisions/2026-12-17-to-21-decisions`, the decision log, daily notes 12-07 to 12-22, keyword searches for "half month", "month one", "first month", "partial month", "ramp") and the repo and project files. Nothing describes counting the first month as half. The only "half" hits are the 50/50 setup payment. I did not guess, so **the six-month lift and cost counting is unchanged**: lift counts six full months, cost is setup plus six full monthly fees, payback is setup divided by monthly lift minus monthly fee. Abdullah to say where the research lives or what the rule is; if it is "month one counts as half a month because go-live lands mid-month", it is a small change in `computeValuePricing` (lift and monthly cost for month one) with golden tests.

Differences between the code and the pricing decisions found in GBrain (Dec 17 to 21 note and the pricing page, which also carries the Dec 22 menu update):
(2) Anchors for the bundled speed-to-lead row and the five new systems are still pending Abdullah's confirmation in GBrain. The catalog seeds them as drafts at $3,000 + $600 (speed to lead) and the S2-01 values for the rest; the GBrain pricing table still lists speed to lead at $2,000 + $400 and text-back at $1,500 + $300 as separate rows. The value formula now prices the bundle on speed plus missed-call value (S4-C2).
(3) The five new systems have no value model in the research. The models in migration 1620 (SEO counts 3 of 6 months, receptionist, estimate reminders, referral requests, quote calculator) are my draft calibrations, all editable rows. Overlap rules (text-back inside the bundle, receptionist versus text-back) are also mine; prices use each system's own value and only the lift is de-duplicated.
(4) The 10x check: research says conservative scenario on the price actually paid, after founder and term discounts. The code does this since S4-F3 (#434). The scale-down stays a single factor on list prices and can take a price below the floor with a flag, as the research says.
(5) Term discounts: research says monthly only, stacking with the 30% founder discount. The code applies them as `paidBps` on the monthly fee (S4-F3) and leaves setup untouched. Matches.
(6) Minimum term: the Dec 18 note says it starts at go-live and the Dec 22 pricing text says setup time plus 90 days. The code has `MINIMUM_TERM_DAYS = 90` counted from go-live. Matches the Dec 22 text, not the Dec 18 wording.
(7) Payback and the scenario multipliers (1.5x and 2x) are as in the research; the payback formula itself is not specified there.
(8) The research says "ROI uses full job revenue" and the floor is half the anchor with no cap; the code matches (ratio cap setting defaults to none).
