# Rank-and-rent AI stack

**What this is.** Each rank-and-rent lead site (the static page built from `rank-and-rent/`) runs as a normal tenant of the Kynetic portal, the same way a remodeling client does. That makes every site two things at once: a lead source a local owner can rent, and a live case study of the AI stack Kynetic sells.

**Status (2026-12-25).** Built and tested, in stub mode. Nothing is deployed, nothing is sent, no number is bought, no ElevenLabs, Retell or Twilio object exists. Two example sites (Laredo crane rental, Tyler septic) are the test data. The real service and town pairs come from the separate demand research.

**How to read this.** Part 1 says what exists and where. Part 2 is the runbook: how a new site goes from config to live. Every step that costs money or touches a live system is marked **needs Abdullah's yes**. Part 3 lists what is still open.

## Part 1. What exists

| Piece | Where | What it does |
|---|---|---|
| Lead site account | `crm/src/server/lead-sites/config.ts`, `service.ts`, migration `crm/drizzle/1630_lead_sites.sql` | One tenant per site (created by the portal's own onboarding, industry `general`) plus one `lead_sites` row: service, town, tracking number (placeholder until approved), site config path, optional renter (name and monthly fee), receptionist choice, job-value estimate inputs. Forced RLS; only a Kynetic admin writes it. |
| Lead intake | `lead-sites/intake.ts`, `http.ts`, route `POST /api/hooks/lead-site/form/<tenantId>` | The page's form posts name, phone, need, town and page. The site's origin must be on its allowed list. The post becomes a normal portal lead (`source = lead_site`) through the portal's existing `ingestLead`. A hidden `company` field catches bots. Off unless `LEAD_SITE_INTAKE_ENABLED=true`. |
| Call records | `lead-sites/calls.ts`, route `POST /api/hooks/lead-site/call` | A Twilio-style status event (CallSid, From, To, CallStatus, CallDuration) becomes a normal inbound `calls` row (time, duration, answered or missed), a contact for the caller, and the `call.completed` and `call.missed` events. Stub parser only (`PROVIDER_MODE=stub`); with `live` the route answers 501. The UI shows callers as `(***) ***-0111`. |
| AI flows | `lead-sites/flows.ts`, `service.applyLeadSiteSetup` | Switches on, in stub mode: Speed to Lead, Missed Call Text Back (which is part of Speed to Lead), quote follow-up, and a review ask after a job is marked done. All use the portal's own recipes and settings. Every text says it is an automated message from a referral service, has no link, and ends with a STOP line. |
| Job done, review ask | `service.markLeadJobDone` | The renter (or a Kynetic admin for them) marks a job done. One review request is queued through the portal's review flow. It needs the customer's consent, one per job. The Google review link goes to every customer, with no star filter. |
| Receptionist hook | `lead-sites/receptionist.ts`, `config.ts` | Per-site greeting, qualifying questions per service, transfer-to-renter rule, after-hours rule. It maps onto the portal's existing receptionist settings (SPEC-S4-A2), so the existing rules apply: never a price, urgent words escalate, a person can be asked for. The stack is a config choice: `pipecat` (free open-source voice pipeline) or `elevenlabs`. Config only. |
| Rank tracking | `service.applyLeadSiteSetup` seeds 3 keywords per site into the SEO module | The proof report reads rank snapshots from `seo_rank_snapshots`. See "Rank grid" below. |
| Proof report | `lead-sites/report.ts`, page `/dashboard/lead-site?period=YYYY-MM-01`, export `/dashboard/lead-site/export?period=...&format=html\|csv` | One month: calls, answered vs missed, form requests, top keywords with rank and change, and an estimated job value. The value is always labeled **Estimate** and shows its inputs. The HTML export is a clean standalone page; print it to PDF to show a local owner. |
| Seed | `crm/src/server/db/seed/lead-sites.ts`, `bun run db:seed:lead-sites` | Creates both example sites with sample calls and leads. Refuses unless `LEAD_SITE_SEED_CONFIRM=sample-only`, `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`, and the host is not `portal.kyneticai.com`. |

### Honest by design

- The page and the receptionist say this is a referral service that connects callers with a local provider. They never say they are the contractor, never claim a license, insurance, a crew, years in business, reviews or a guarantee.
- `honestyProblem()` in `config.ts` rejects such claims in the receptionist greeting, questions, after-hours message, and is tested against every shipped text.
- If a caller asks "are you the company" or whether the site holds a license, the receptionist answers: "No. This is a referral service. We connect callers with a local provider. We do not do the work ourselves."
- Inbound only. There is no outbound AI call, no cold SMS and no auto-DM anywhere in this module. A test fails if the module imports outbound, messaging, email, SMS or real-voice code.

### Safety switches

`PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` stay set. Texts the flows would send still pass the portal's outbound gate (consent, DNC, quiet hours 8am to 9pm in the site's time zone, and `OUTBOUND_ENABLED`). The form posts carry no SMS consent, so Speed to Lead records "no consent" until the form collects it (see Part 3).

### Rank grid

The brief mentioned a branch `feature/rank-grid-gbp`. It does not exist on the remote as of 2026-12-25, so nothing here duplicates it. The integration point for it is the SEO module: a rank grid should write one `seo_rank_snapshots` row per tracked keyword per day (the same table `runSeoChecks` writes). The proof report reads that table through `buildSeoSummary`, so a grid that writes there shows up in every site's report with no further change. Until then the stub SEO provider supplies ranks.

### Numbers in the proof report are estimates

Estimated jobs = (answered calls + form requests) times the assumed close rate. Estimated value = jobs times the average job value. Both inputs are stored per site on `lead_sites` and are placeholders in the two examples (crane rental $1,800 at 20%, septic $450 at 30%). They are not market data. Replace them with the demand research's figures before showing a report to a real owner. Sample sites show a "Sample data" badge.

## Part 2. Runbook: from config to live

Steps marked **needs Abdullah's yes** cost money or touch a live system. Do not do them without it.

1. **Pick the service and town.** From the demand research. Nothing to run. Check the state is not Florida or Oklahoma (the config refuses both).
2. **Write the site config.** Copy `rank-and-rent/sites/laredo-crane-rental.json` to `rank-and-rent/sites/<service>-<town>.json` and fill it in as in `rank-and-rent/README.md`. Keep `phone` as `[TRACKING NUMBER]` and `site_url` as `[SITE URL]` until steps 5 and 4. Build and check: `cd rank-and-rent && npm run check`.
3. **Write the portal config.** Add an entry to `crm/src/server/lead-sites/examples.ts` (or a new file with the same shape): service, town, state, time zone, `siteConfigPath`, average job value and close rate (from the research), receptionist greeting and 3 to 5 qualifying questions for that service, `allowedOrigins` (the site's https origin), `tracking.status = placeholder`. Run `bunx vitest run tests/unit/lead-sites.test.ts`; it checks honesty, fake numbers and the generator config match.
4. **Domain and hosting.** Buy the domain, point DNS, host the static `dist/<site>/` folder (Cloudflare Pages, as the main site does). **Needs Abdullah's yes** (domain purchase, DNS, a live site). Build with `RR_FORM_ENABLED=1 RR_FORM_ENDPOINT=https://portal.kyneticai.com/api/hooks/lead-site/form/<tenantId>` only after step 7. Until then the form sends nothing.
5. **Tracking number.** Buy a local number, forward it to the renter (or to a test line), and point its status callback at the portal call route. **Needs Abdullah's yes** (spends money, touches Twilio). Today only the stub parser exists; a real Twilio parser (signature check on `X-Twilio-Signature`) must be written and reviewed first. Then change `tracking` to `provisioned` with the real E.164 number; the config check refuses a non-fake number unless `allowRealNumbers` is passed by someone who has the yes.
6. **Create the portal tenant (stub).** On a local or staging database, as a Kynetic admin: `LEAD_SITE_SEED_CONFIRM=sample-only PROVIDER_MODE=stub OUTBOUND_ENABLED=false LEAD_SITE_SEED_ADMIN_ID=<admin user id> bun run db:seed:lead-sites -- --owner-email <address>` for the examples, or call `createLeadSite()` then `applyLeadSiteSetup()` for a real pair. Migration 1630 must be applied. Creating a tenant on **production** **needs Abdullah's yes**, as does sending the owner invite (never sent by this code).
7. **Switch on intake.** Set `LEAD_SITE_INTAKE_ENABLED=true` on the server. **Needs Abdullah's yes** (a production setting that opens a public endpoint). Check: post a test form from the site origin, see a lead in the tenant; post a stub call event and see a call row.
8. **Flows.** `applyLeadSiteSetup()` already turned Speed to Lead, Missed Call Text Back, quote follow-up and the review ask on in stub mode. They send nothing until `OUTBOUND_ENABLED` is true, the A2P texting registration is approved, the form collects SMS consent, and counsel has reviewed the wording. **Needs Abdullah's yes** for each of those.
9. **Receptionist.** The settings are saved off. To turn it on for testing, set `receptionist.enabled` in the site config and re-apply; it stays a stub. To make it answer real calls: build the Pipecat pipeline (free, open source, self-hosted) or create an ElevenLabs agent for the site, and connect the tracking number. **Needs Abdullah's yes** (new live voice agent, hosting cost). Never edit or call the live Alex agent, Nora or Emily.
10. **Rank tracking.** The three seeded keywords are tracked once `SEO_ENABLED=true` and an admin runs the checks from the SEO screen (stub provider until a real rank source is chosen). **Needs Abdullah's yes** for a paid rank API or a real rank grid.
11. **Rent it.** When a local owner agrees, set the renter (name and monthly fee) on the `lead_sites` row, set `transferToRenter` with the renter's own line, and switch the tracking number's forward target. Show them the proof report: `/dashboard/lead-site/export?period=<first of month>&format=html`, printed to PDF. **Needs Abdullah's yes** for the price and the agreement. The renter pays for calls; there is no rank-and-rent contract template yet (see Part 3).
12. **Monthly.** Open `/dashboard/lead-site`, check the month, export the report, send it (by hand, not by this code) to the renter.

## Part 3. Open

- **Consent on the site form.** The template form has no SMS consent checkbox, so no text can go to a form lead. Add a checkbox with approved wording, post it as `consent` on the lead, and have counsel review it (KI-002). Until then Speed to Lead logs "no consent".
- **Disclosure wording (decided 2026-12-25).** All disclosures say "We connect you with a local provider. We are a referral service, not the contractor." No license or credential claim appears anywhere in the template, receptionist, flows, report or docs, and `honestyProblem()` rejects the attempt.
- **Real call provider.** Only a stub parser exists.
- **Sidebar link.** The lead site screen is reached at `/dashboard/lead-site`; there is no sidebar entry yet.
- **Rank grid.** `feature/rank-grid-gbp` does not exist yet; see "Rank grid" above.
- **Estimate inputs.** Job values and close rates are placeholders until the demand research gives real ones.
- **Renter agreement and payment.** No contract template or billing for the monthly rent fee. The fee is stored, not charged.
- **Counsel.** Referral-service wording on the page and receptionist has not been reviewed by counsel.

## Tests

Unit: `cd crm && bunx vitest run tests/unit/lead-sites.test.ts` (config, honesty, masking, call parsing, form mapping, flows, receptionist, report, safety). Integration, on a throwaway Postgres 16: `TEST_DATABASE_ADMIN_URL=postgres://... bunx vitest run --config vitest.integration.config.ts tests/integration/lead-sites.test.ts` (tenant creation, flows, calls, form endpoint, report, isolation, rank checks, review ask).
