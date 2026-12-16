# SPEC-2-08: Google Business Profile link and feed

```
Module: Google Business Profile     Spec id: SPEC-2-08
Phase: 2                            Status: draft
PRD ids: reviews                    Known issues touched: none
Depends on: SPEC-2-07               Amends: INFORMATION-FLOW-MAP E4 (MISSING today)
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
Part A (always built): store each client's Google review link in one validated place, with a preview and a test-open check. Part B (built only if access is granted, OQ-4): read the client's Google reviews through the Business Profile API into the existing `review_snapshots` table for display.

Non-goals: no replying to or deleting reviews, no posting, no review filtering or hiding in the portal, no scraping of Google pages (terms), no other review sites in v1 (source column allows later ones), no sentiment analysis.

## 2. Information flow
Row **E4** (MISSING). The link feeds 2-07. The feed writes `review_snapshots` (monthly rating and count per source, existing) and optionally individual review rows.

| Step | Writer | Table | Provider | Flag | Event |
|---|---|---|---|---|---|
| Save link | staff server action | `review_profiles` | none | module `reviews` | `review_profile.updated` |
| Pull reviews (Part B) | cron `reviews.pull` daily | `review_snapshots`, `review_items` | Google Business Profile API | `GBP_FEED_ENABLED` | `reviews.synced` |

## 3. Data model
Migration 1146 `review_profile_feed`.
**review_profiles** `tenant_id pk`, `google_review_url text null check starts with 'https://'` and host in an allow-list (`g.page`, `search.google.com`, `www.google.com`, `maps.app.goo.gl`, `g.co`), max 500, `google_place_id text null`, `gbp_location_id text null`, `connection_status text default 'none' check in ('none','link_only','connected','needs_reauth','denied')`, `updated_at`, `updated_by`.
**review_items** (Part B only) `id`, `tenant_id`, `source text default 'google'`, `external_id text`, `rating smallint null check between 1 and 5`, `reviewer_display_name text null`, `comment text null (max 4000)`, `published_at`, `fetched_at`; unique `(tenant_id, source, external_id)`. Ratings are stored because Google returns them and the Reviews page shows the distribution; **no code path may use them to decide whom to ask** (2-07 A5).
Tokens: Google authorization for the Business Profile API is stored in `tenant_secrets` (`gbp`, `conn`) as in 2-05.
Backfill: copy `opm.config.review_url` into `review_profiles.google_review_url` when it validates; leave the old key in place. Rollback: drop both tables; link falls back to the old key.

## 4. Tenant isolation and RLS
Tenant policy on both tables. Tests SPEC-2-08-I1, I2.

## 5. API surface
Server actions only: `saveReviewProfile`, `testReviewLink` (server fetches nothing from Google; it validates format and shows the link for the owner to open, no outbound request), `connectGbp` (OAuth start and callback like 2-05, scope `business.manage`, OQ-4), `disconnectGbp`. Roles owner, admin, manager. Rate limit 10 per hour. Service scope: reuse `reviews:read` (2-07). MCP: `get_review_summary` (exists) reads the new data.

## 6. Events and jobs
Queue `reviews.pull` payload `{tenantId}`; cron daily 03:00 UTC; retry 5; idempotent by `(source, external_id)`; writes a `review_snapshots` row for the day with count and weighted average; on 401 sets `needs_reauth` and notifies. No subscribers beyond 2-09 reading counts.

## 7. Outbound and consent
Calls Google's API with the client's own authorization; sends nothing to customers. Not applicable to the gate because no message is sent.

## 8. Flags and kill switches
`GBP_FEED_ENABLED` (env, default false). Part A has no flag beyond module `reviews`. Part B requires API access approval (OQ-4); until then the screen shows "Link only".

## 9. Provider contract
Interface `ReviewFeedProvider`: `listReviews(locationId, pageToken)`, `getRatingSummary(locationId)`. Stub returns fixtures. Real: Business Profile API; timeouts 15 s; quota errors transient; 403 access denied → `denied` status. Replays harmless by unique key. No webhook (poll only).

## 10. UI states
Settings card "Your Google review link" and the existing Reviews page.

| State | Copy |
|---|---|
| Loading | skeleton |
| Empty | "Add your Google review link. We send it to every customer after a job." with steps "Find it in your Google Business Profile, Ask for reviews" |
| Error invalid link | "That doesn't look like a Google review link." |
| Partial | link saved, feed not connected: "Link saved. Review numbers are entered by hand until Google is connected." |
| Success | "Saved. Open the link to check it." |
| Needs reauth | "Reconnect Google to keep review numbers current." |
| No permission | read only |
| Module or flag off | "Review features are not turned on." |
| Phone width | single column |

The Reviews page lists **all** reviews with ratings as received; no star filter control for requests exists anywhere.

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| API access not approved | "Link only" | `gbp.denied` | none | none | wait or enter numbers by hand |
| Token revoked | needs reauth | `gbp.reauth` | none | notification | reconnect |
| Duplicate pull | none | dedupe | none | none | none |
| Worker crash | stale numbers | job log | next day | monitor if no pull 3 days | none |
| Quota | delayed | `gbp.quota` | backoff | none | none |
| Tenant suspended | no pull | none | none | none | resume |
| Invalid link pasted | field error | none | none | none | fix |

## 12. Security and privacy
Reviewer display names and comments are public data from Google; stored for display, deleted with the tenant, never mixed into contacts automatically. Tokens encrypted (`tenant_secrets`). Never log comments or tokens.

## 13. Compliance
Google Business Profile API terms and access request (OQ-4); display of reviews follows Google's attribution rules. FTC consumer review rule: never suppress or reorder to hide negative reviews (display is chronological with no filter). Counsel: KI-002 list.

## 14. Observability
Metrics: last pull age per tenant, reviews fetched, errors. Alert: no successful pull in 3 days for a connected tenant. Screen: Integrations health.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-08-A1 | unit | `tests/unit/review-link.test.ts` | validator accepts allow-listed https hosts, rejects http, other hosts, javascript: and over-length |
| SPEC-2-08-A2 | integration | `tests/integration/review-profile.test.ts` | backfill copies a valid legacy link and leaves invalid ones |
| SPEC-2-08-A3 | integration | same | 2-07 reads `review_profiles` first then legacy key |
| SPEC-2-08-A4 | integration | `tests/integration/gbp-feed.test.ts` | pull with fake provider inserts items once, a second pull adds none, snapshot written |
| SPEC-2-08-A5 | integration | same | 401 sets `needs_reauth`; stub mode calls nothing |
| SPEC-2-08-A6 | integration | same | the Reviews page shows low and high ratings alike, with no filter parameter |
| SPEC-2-08-I1, I2 | isolation | section 4 | |

## 16. Acceptance
1. A valid Google review link can be saved and is used by 2-07 (A1 to A3).
2. If API access exists, reviews and ratings appear without duplicates (A4).
3. A revoked authorization is visible and nothing loops (A5).
4. Reviews are never filtered or hidden by rating (A6).

## 17. Rollout and rollback
Part A ships with 2-07. Part B waits for API access and a named yes for the Google OAuth setup; flag off meanwhile. Rollback: drop tables, link falls back to the legacy key.

## 18. Open questions
OQ-4 (Business Profile API access and scope). See `OPEN-QUESTIONS.md`.
