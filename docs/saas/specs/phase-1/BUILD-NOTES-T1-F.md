# T1-F build notes: agency Today KPIs (2026-12-16)

Scope: the seven DN-17 numbers on `/admin` (Agency scoreboard), computed in `crm/src/server/agency/today-kpis.ts` (pure) and `today-kpis-load.ts` (reads the agency workspace). No migration was needed, so 1138-1139 stay unused.

How each number is defined, from data that exists today. These are definitions I chose; please confirm.
- Signed this week: `agency_contracts` with status `signed` and `signed_on` in the last 7 Pacific days.
- Calls to audit booked: `agency_call_attempts` with outcome `interested` over all calls in the last 7 days. There is no audit-booked record until Phase 2 builds the booking page; then switch to booked appointments.
- Audit to proposal and proposal to signed: snapshot ratios of current deal stages (not stage history, which is not stored). Audit to proposal = (Proposal + Won) / (Audit pending + Proposal + Won). Proposal to signed = Won / (Proposal + Won). "No data yet" when the denominator is 0.
- MRR: `agency_deal_terms.monthly_cents` of deals in a Won stage. Churn is not subtracted yet.
- Cash collected this month: `agency_revenue_entries` (manual, not deleted) received in the current Pacific month. Won-deal value is bookings, not cash, so it is excluded (the Finance page still adds it).
- Clients at risk: clients whose saved or derived lifecycle stage is At risk (same rule as the clients board).

Flow fixes: L6 (close call stage move) is now proven by `tests/integration/agency-today-kpis.test.ts`; flow map and KI-049 updated. KI-048 rows are unbuilt features and stay as they are.
