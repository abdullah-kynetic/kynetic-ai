# Commercial core engine (Track C)

Why it exists: the four commercial niches (commercial plumbing and backflow, commercial HVAC, fire sprinkler and alarm, overhead and dock doors) are recurring-revenue, compliance-driven businesses. Their money is in inspection and service agreements across a customer's buildings and equipment, with deadlines set by law or insurer. The portal today models leads, contacts, deals and appointments [code]; it has no asset register, no agreement, no recurring-visit engine [audit]. Residential niches do not need this. Source for the niche claims: `/mnt/project-files/saas/niche-ai-systems-research-2026-12-09.md` and pass 2; where those were single-source or my own knowledge, the sections below say so.

Entry: Phase 3 exit and DN-08. Estimate 6 to 8 weeks [proposal]. Specs below are outlines; each becomes a full `SPEC-TEMPLATE.md` file before code.

## Vocabulary (fixed, used in schema and UI)

| Term | Meaning |
|---|---|
| Site | A building or address belonging to a customer account |
| Asset | A thing serviced at a site: backflow assembly, rooftop unit, fire pump, sprinkler riser, fire alarm panel, overhead door, dock leveler |
| Service agreement | Contract: customer, sites or assets covered, scope, frequency, price, term, renewal rule |
| Visit | A scheduled or completed job at a site, generated from an agreement or on demand |
| Inspection record | Structured findings for an asset on a visit |
| Deficiency | A finding that needs repair; has severity and a repair quote path |
| Compliance rule | A requirement: asset type, jurisdiction, frequency, deadline logic, required form |
| Compliance submission | A report filed to an authority or insurer, with a license holder's sign-off |

## Specs

| Spec id | Module | Summary |
|---|---|---|
| SPEC-C-01 | Customer sites | Companies already exist [code]; add `sites` with address, contacts on site, access notes, hours |
| SPEC-C-02 | Asset register | `assets` with type, manufacturer, model, serial, size, location in building, install date, last and next due dates, photos in R2, custom fields (reuses custom-fields engine); QR label per asset; import from spreadsheet with a validation report |
| SPEC-C-03 | Compliance rules | Rule table by asset type and jurisdiction (for example annual backflow test, fire sprinkler inspection intervals); **rule content is configured per tenant and reviewed by the client, never shipped as legal truth by us** (counsel and client responsibility, flagged DN-09) |
| SPEC-C-04 | Service agreements | Terms, covered assets, frequency, price, auto-renewal with notice window, expiring-soon alerts, e-sign through the existing contract flow (`mark_contract_signed` family [code]) |
| SPEC-C-05 | Visit generator | A scheduled job (pg-boss, tenant-scoped, idempotent per agreement, asset, due period) creates visits some days before the due date, then feeds dispatch and customer reminders |
| SPEC-C-06 | Dispatch and ETA | Assign technician, route-aware day view, on-the-way text with ETA (S11), completion check-in; uses Phase 2 availability engine |
| SPEC-C-07 | Inspection forms | Per asset type form definitions, mobile-first, photo and signature capture, offline tolerant (Phase 6 PWA), stored as structured data |
| SPEC-C-08 | Deficiencies to repairs | Failed item creates a deficiency; deficiency proposes a repair quote (Phase 3 quotes, agent-drafted, human approved) and tracks acceptance (S3 to S6, S7) |
| SPEC-C-09 | Compliance submissions | Generates the report for an authority or insurer from inspection records; **a licensed person must review and sign before anything is submitted** (hard checkpoint); submission method per jurisdiction (portal upload manual, email, or API where one exists; most are manual [K]); proof of filing stored |
| SPEC-C-10 | Customer portal for commercial accounts | Their assets, last and next inspections, reports, open deficiencies, pay invoices; this is the "asset portal" (S15) |
| SPEC-C-11 | Reminders and escalation | Upcoming due, overdue, and failed-test sequences to the customer through the gate, with a human review step for overdue-legal wording |
| SPEC-C-12 | Reporting | Revenue by agreement, renewal forecast, overdue assets, technician utilization |

## Data model sketch

`sites`, `assets`, `asset_events`, `service_agreements`, `agreement_assets`, `compliance_rules`, `visits`, `visit_assets`, `inspection_forms`, `inspection_results`, `deficiencies`, `compliance_submissions`, `submission_signoffs`. All with `tenant_id`, RLS forced, isolation tests per table. Visit uniqueness: unique on (tenant, agreement, asset, due_period) so the generator can be re-run safely.

## Information flow added (to be merged into the flow map as Flow K)

Agreement signed → assets attached → next-due dates computed → visit generated → customer reminded → technician dispatched → inspection recorded → pass closes the due date, fail creates deficiency → repair quote (human approved) → accepted, job scheduled, invoiced (Phase 3) → compliance report drafted → licensed sign-off → submission and proof stored → next period scheduled → renewal reminder before term end.

## Acceptance (examples)

| Id | Acceptance | Level |
|---|---|---|
| SPEC-C-05-A1 | Running the generator twice for the same period creates one visit per asset | flow |
| SPEC-C-05-A2 | An asset added mid-term gets a first visit at its correct due date | unit |
| SPEC-C-09-A1 | A submission cannot move to submitted without a recorded sign-off by a user flagged as a license holder | integration |
| SPEC-C-08-A1 | A failed inspection item creates exactly one open deficiency and one repair quote draft, not sent until approved | flow |
| SPEC-C-02-A1 | A spreadsheet import with a bad serial format reports row errors and writes nothing from the bad rows | integration |
| SPEC-C-04-A1 | An agreement inside its notice window raises one renewal alert, not one per day | flow |

## Risks

- Compliance rules vary by city, county, state, insurer, and authority having jurisdiction; we provide the tracking mechanism and the client owns rule accuracy. Needs counsel language in the Terms.
- Reports and sign-offs are legally significant: the system never files or signs on its own.
- Data entry burden: if technicians will not use mobile forms, the engine starves. The mobile field mode (Phase 6) and import tools are prerequisites for a real pilot.
- Commercial buyers are slower to close and need references we do not have; no invented references (standing rule).

## Exit gate

A simulated commercial tenant with 50 assets and 10 agreements runs a full year in an accelerated clock: visits generated, deficiencies repaired, submissions signed, renewals flagged, zero duplicate visits or reminders.
