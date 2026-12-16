# Remodelers niche spec (residential and commercial together)

Status: DRAFT for approval. Planning only, no code (PROTOCOL.md). Decision DN-08 (2026-12-11): both residential and commercial remodelers at once. With `AGENCY-SIDE-SPEC.md` this is one of the two sides mapped in full first; other niches come later from `NICHE-SYSTEMS-SPEC.md`.
Facts about the trade, laws and tools below are [K] (known from general knowledge, not yet verified) unless a source is named. They get verified on discovery calls and in counsel review before any client-facing wording.

## 1. Who the client is
A small remodeling business (about 2 to 25 people) run by an owner who sells, estimates and often works the jobs. Two segments share one platform:
| | Residential | Commercial |
|---|---|---|
| Customer | homeowner | property manager, business owner, general contractor, facility team |
| Lead source | Google, ads, referrals, Nextdoor, Angi style marketplaces | repeat clients, GC invitations to bid, bid boards, relationships |
| Decision | one or two people, days to weeks | several people, procurement, weeks to months |
| Deal shape | one quote, deposit, milestones | bid or proposal, scope documents, change orders, retainage, lien waivers, certificates of insurance |
| Speed matters | very high: first responder often wins | medium: responsiveness and paperwork matter more |
| Paperwork | contract, permits, change orders | contract, bid docs, insurance certs, lien waivers, payment applications, prevailing wage in some work [K] |
| Payment | deposit and milestones by card, check, financing | net terms, progress billing, retainage |

Design rule: one core, a segment flag per deal (residential or commercial), and different stage lists, fields and templates per segment. Do not build two products.

## 2. The remodeler's real money and time leaks (what we sell against)
1. Slow first response to new leads (residential) and slow reply to bid invitations (commercial).
2. Missed calls while on a job site, no text-back.
3. Quotes sent and never followed up.
4. Estimate writing takes evenings.
5. No clear job status for customers, so they call the owner.
6. Change orders agreed by text and never billed.
7. Slow collection of deposits, milestone payments and final payments; retainage forgotten (commercial).
8. Reviews not requested, or only requested from happy customers (we never filter by stars).
9. Old leads and past customers never re-contacted.
10. Paperwork chasing: permits, insurance certificates, lien waivers, supplier lead times.
11. The owner has no daily picture of leads, quotes, jobs and cash.
Discovery call 1 (the audit) confirms which of these cost the most for this client. The platform sells only what that audit finds (project reframe 11-23).

## 3. Systems for this niche (from `NICHE-SYSTEMS-SPEC.md`)
| Priority | System | Residential | Commercial | Live from phase |
|---|---|---|---|---|
| Core | S1 Instant lead response | yes, first | yes, for inbound inquiries | 1 |
| Core | S3 Missed-call text-back | yes | yes | 1 |
| Core | S5 Booking and reminders (site visit, estimate) | yes | yes (walkthrough) | 2 |
| Core | S20 Reviews, no star filtering | yes | lighter use | 2 |
| Core | S4 Quote follow-up | yes | yes (bid follow-up) | 4 |
| Core | S12 Project status and change orders | yes | yes, with signed change orders | 4 |
| Core | S8 Contract and deposit | yes | yes (proposal and contract) | 3 |
| Core | S18 Milestone payments | yes | progress billing and retainage | 3 |
| Next | S6 Quote drafting (owner approves every quote) | yes | bid pricing support | 4 |
| Next | S13 Permit tracker | yes | yes | 4 |
| Next | S14 Supplier lead-time chaser | yes | yes | 4 |
| Next | S17 Collections | yes | yes (net terms) | 3 |
| Next | S19 Job costing | yes | yes | 3 to 4 |
| Later | S21 Reactivation | yes | yes | 4 |
| Later | S22 Owner morning brief | yes | yes | 4 |
| Later | S9 Compliance and renewal tracker (license, insurance, bonds) | light | strong: certificates of insurance, licenses, expiry | C |
S2 (emergency triage) is not core for remodelers. S7, S10, S11, S15, S16 are not planned for this niche in the first build.

## 4. What the portal needs that is segment-specific
- Deal and job stages per segment. Residential: New lead, Contacted, Site visit booked, Quoted, Follow-up, Won, Scheduled, In progress, Punch list, Final payment, Complete, Review asked. Commercial: Inquiry or bid invite, Qualify, Walkthrough, Bid submitted, Negotiation, Awarded, Pre-construction (permits, insurance, submittals), In progress, Change orders, Closeout, Retainage released. Names are proposals to confirm on calls.
- Custom fields: segment, project type (kitchen, bath, addition, whole home, tenant improvement, and so on), budget range, address, referral source, decision maker, GC name (commercial), bid due date, permit number, insurance certificate expiry.
- Documents per job: quote or bid, contract, change orders, permits, insurance certificates, lien waivers, photos, final invoice. Expiry dates on certificates drive reminders.
- Quotes and change orders as versioned records with line items and signature (`PHASE-3-MONEY.md`). Commercial adds payment applications and retainage lines.
- Payments through the client's own processor (DN-02): deposit, milestones, final, plus manual payments (check, ACH, Zelle).
- Customer view: a simple link for homeowners to see status, photos, change orders and pay. Commercial gets a document list and approval step. Never a full login unless the client asks.
- Photos and job notes from the field on a phone (installable app, Phase 6).

## 5. Flows mapped to the information flow map
Flow A (new lead to first response), Flow B (calls and missed calls), Flow C (booking), Flow D (quote to contract to deposit), Flow E (job delivery and change orders), Flow F (collection), Flow G (reviews), Flow H (reactivation), Flow I (owner brief). Each flow has rows in `INFORMATION-FLOW-MAP.md`; the remodeler-specific changes are the stage lists and documents above. All rows stay UNPROVEN until a flow test proves them.

## 6. Guardrails (apply to both segments)
- Owner approves every quote and bid before it goes out. A model may draft, never send. Money and legal text always have a human checkpoint.
- Outbound text and email only through the gate: consent, DNC, quiet hours, kill switch. Cold SMS is not allowed (Twilio A2P approval is not permission).
- No promised results. No invented reviews, jobs, photos or testimonials. Every review request goes to every customer.
- Licensing, permit and insurance rules differ by state and city [K]. The platform tracks dates the client enters; it does not give legal or compliance advice. Content owned by the client.
- No Florida or Oklahoma owners in outreach. No HIPAA work.
- Payment card data never touches Kynetic (processor hosts the page).

## 7. First-client definition of done (remodelers)
A pilot remodeler can: get a text and call back within a minute of a web lead (stub mode first, real sends only after approval); see missed calls auto-texted; book a site visit; send a quote that the owner approved; see automatic follow-ups at 1, 3, 7 and 14 days (cadence to confirm); sign a contract and pay a deposit through their own processor; track the job through stages with change orders; send a review request after completion; and see a daily picture of leads, quotes, jobs and cash. Each is a test in the flow suite (`TEST-STRATEGY.md`), with spec ids `SPEC-REM-nn-Ak` created when this spec is approved.

## 8. Open questions for the first discovery calls
Which processor do they use? Residential only, commercial only, or mixed, and what split of revenue? How are bids received? What tool holds their estimates (spreadsheet, Buildertrend, JobNimbus, QuickBooks)? What do they pay in lead costs per month? How many leads and how many go unanswered? Who answers the phone? These answers decide adapters (DN-02), imports and which systems go first.
