# S1-19 Onboarding speed

Days from contract signing to go-live, per client and per system, plus an agency average. Migration 1480, no new table.

- Signing date: `client_engagement_terms.signed_on` (admin sets it on the client checklist page).
- Client go-live: `tenants.go_live_at`, converted to a calendar date in the tenant's time zone.
- System go-live: `client_build_systems.live_on`, set by trigger when a system reaches stage live, cleared when it leaves live.
- Days = whole calendar days (`daysToGoLive`). Null when either date is missing or go-live is before signing; never shown as zero.
- Agency average counts only clients with both dates, rounded to one decimal; demo and archived clients are excluded.
- Screens: client checklist page (staff) and Sales settings page (agency average).

Acceptance ids S1-19-A1 to A14 are cited in `tests/unit/agency/onboarding-speed.test.ts` and `tests/integration/onboarding-speed.test.ts`.
The payback and ROI view with the estimate line is S1-20, not this step.
