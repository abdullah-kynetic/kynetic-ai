# SPEC-2-05: External calendar sync

```
Module: External calendar sync      Spec id: SPEC-2-05
Phase: 2                            Status: draft
PRD ids: calendar                   Known issues touched: KI-027 (resolves it)
Depends on: SPEC-2-01               Amends: INFORMATION-FLOW-MAP D3
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
Staff connect their Google Calendar. The portal stays the source of truth for appointments: portal bookings appear as events in Google, and busy time in Google blocks portal availability. This spec also **retires the half-live Cal.com sync** (KI-027): the code in `appointments/calendar-sync.ts` and `adapters/calendar/calcom.ts` is kept only as an optional adapter behind its existing flag, with the untested parts either proven by tests here or removed.

Non-goals: no Outlook or Apple calendar (later), no two-way editing of event details in Google (moving an event in Google proposes a change, it does not silently move a customer; see section 6), no syncing of Google events into the portal as customer appointments, no calendar for the business without a staff user.

## 2. Information flow
Changes **D3** (OFF, unverified). Two directions:

| Direction | Writer | Table | Provider | Flag | Event |
|---|---|---|---|---|---|
| Portal → Google | subscriber `gcal-push` on appointment events | `external_event_links` | Google Calendar API | `GOOGLE_CALENDAR_SYNC_ENABLED`, per connection | none |
| Google → portal (busy time) | cron `calendar.pull` every 5 min and push channel (webhook) when enabled | `external_busy_blocks` | Google | same | `availability.updated` |
| Google event moved or deleted for a linked appointment | `calendar.pull` | `calendar_conflicts` | Google | same | `appointment.sync_conflict` |

## 3. Data model
Migration 1145 `external_calendars`.

**external_calendar_connections** `id`, `tenant_id`, `user_id` (staff), `resource_id` (composite fk; the resource this calendar blocks), `provider text check in ('google','calcom')`, `account_email text`, `calendar_id text`, `status text check in ('active','needs_reauth','error','paused')`, `sync_token text null` (Google incremental sync), `channel_id text null`, `channel_expires_at timestamptz null`, `last_synced_at`, `last_error text null (max 300, no tokens)`, `created_at`. Unique `(tenant_id, user_id, provider, calendar_id)`. Tokens are **not** in this table: refresh and access tokens live in `tenant_secrets` (provider `google_calendar`, name `conn:<connectionId>`), encrypted with the existing key and `key_version`.

**external_event_links** `id`, `tenant_id`, `appointment_id`, `connection_id`, `external_event_id text`, `etag text`, `last_pushed_at`. Unique `(connection_id, external_event_id)` and `(appointment_id, connection_id)`.

**external_busy_blocks** `id`, `tenant_id`, `connection_id`, `external_event_id`, `starts_at`, `ends_at`, `transparency text` (only `opaque` blocks), `updated_at`. No titles, attendees or descriptions are stored (privacy: busy time only). Unique `(connection_id, external_event_id)`.

**calendar_conflicts** `id`, `tenant_id`, `appointment_id`, `kind check in ('moved_in_google','deleted_in_google','overlaps_busy')`, `detected_at`, `resolved_at null`, `resolution null check in ('kept_portal','accepted_google','ignored')`.

Availability (2-01) reads `external_busy_blocks` as extra blocked intervals for the connection's resource; it does **not** insert them into `appointments`, so the exclusion constraint stays about portal bookings and Google cannot make a booking impossible by constraint.

Rollback: drop four tables and the secrets rows by provider name. Data lost: links (events remain in Google) and busy cache (rebuilt on reconnect).

## 4. Tenant isolation and RLS
Tenant policy on all four tables; connection rows are visible to owner, admin, manager, and to the connecting user. A user can never read another user's connection secrets (`tenant_secrets` is app-inaccessible except through the secrets module [verify `src/server/secrets`]). Tests SPEC-2-05-I1..I4 per table; I5: tenant B's worker pull never writes busy blocks for tenant A's connection.

## 5. API surface
| Route | Method | Auth | Notes |
|---|---|---|---|
| `/api/integrations/google-calendar/start` | GET | staff session | builds the OAuth URL with `state` (signed, 10 min, bound to user and tenant), PKCE, scope `https://www.googleapis.com/auth/calendar.events` and `calendar.freebusy` (narrowest that works, OQ-3) |
| `/api/integrations/google-calendar/callback` | GET | staff session plus `state` | exchanges the code, stores tokens in `tenant_secrets`, creates the connection, 302 to settings |
| `/api/hooks/google-calendar` | POST | Google channel token header compared constant-time against the stored `channel_id` token | triggers a pull job; returns 200 always for known channels, 404 unknown |
| Disconnect | server action | owner, admin, or the connecting user | revokes token at Google, deletes secret, deactivates links, stops channel |

Rate limit: 10 per hour per user for start. Idempotency: callback code is single use; a replay fails cleanly. New service scope: none. MCP: read only `get_integration_health` already exists and reports calendar status.

## 6. Events and jobs
Subscribers on `appointment.booked/updated/cancelled`: `gcal-push` [key `gcal:<appointmentId>:<updatedAt>`]; creates, patches (using stored `etag`, with `If-Match`) or deletes the Google event. The event title is "{service} - {first name}" with no phone or email. Queue `calendar.pull` payload `{tenantId, connectionId}`, retry 5 with backoff, on exhaustion connection status `error` and a staff notification. Cron `calendar.pull.sweep` every 5 minutes enqueues active connections; channel renewal job runs daily for channels expiring within 48 hours (Google push channels expire, so renewal is required). A **Google move or delete of a linked event never changes the appointment**; it creates a `calendar_conflicts` row and a staff notification, and staff choose "Keep portal time" (portal pushes back) or "Accept Google time" (portal updates and 2-03 notifies the customer). Existing Cal.com subscribers stay as they are, registered only when `CALCOM_SYNC_ENABLED` and the provider is configured (no change to behavior, now covered by tests A10 to A12).

## 7. Outbound and consent
Calls Google's API only, with the staff member's own authorization; no customer message is caused directly. Customer messages caused by "Accept Google time" go through 2-03 and the gate. Customer data sent to Google: first name and service title only.

## 8. Flags and kill switches
`GOOGLE_CALENDAR_SYNC_ENABLED` (env, default false), per-connection `status='paused'`, existing `CALCOM_SYNC_ENABLED`. Stub mode never calls Google (same rule as `getCalendarProvider`). Who turns on: Kynetic staff after a named yes and after Google OAuth app configuration (OQ-3).

## 9. Provider contract
New interface `ExternalCalendarProvider` generalizing `CalendarProvider`: `createEvent`, `patchEvent(etag)`, `deleteEvent`, `listChanges(syncToken)`, `freeBusy(range)`, `watch(channel)`, `stopWatch`. Implementations: `GoogleCalendarProvider`, `FakeCalendarProvider` (existing fake extended), `CalcomCalendarProvider` (wrapped). Timeouts 10 s. Errors: 401 → `needs_reauth` (no retry, notify); 403 rate limit and 5xx → transient retry; 404 on delete → success; 410 on sync token → full resync; 412 etag mismatch → re-read then conflict row. Webhook authenticity: channel token check plus the pull always re-reads from the API (the push body is never trusted). Replay: pulls are idempotent by `(connection_id, external_event_id)`.

## 10. UI states
Screen: Settings → Integrations → Calendar. 

| State | Copy |
|---|---|
| Loading | skeleton |
| Empty | "No calendar connected. Connect Google Calendar so busy times block bookings." |
| Error | "Google Calendar stopped syncing: {short reason}. Reconnect." |
| Partial | connected, last sync older than 15 min: "Last synced {time}." |
| Success | "Connected as {email}. Blocking busy times for {resource}." |
| Needs reauth | "Sign in to Google again to keep syncing." |
| No permission | "Only owners, managers and you can manage this connection." |
| Module or flag off | "Calendar sync is not turned on for this account." |
| Phone width | stacked cards |
| Conflict list | per row two buttons, with the times from both sides |

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| OAuth token revoked | "Needs sign-in" | `gcal.reauth` | none until user acts | staff notification | reconnect |
| Duplicate push webhook | none | dedupe | none | none | none |
| Worker crash mid-push | none | job log | retry, link write is idempotent by etag and key | monitor | none |
| Google rate limit | delayed sync | `gcal.429` | backoff | none | none |
| Event deleted in Google | conflict row | conflict | none | notification | staff chooses |
| Tenant suspended | sync pauses | none | none | none | resume |
| Bad sync token (410) | none | resync | auto | none | none |
| DST and all-day events | all-day events with `transparency=opaque` block the business-local day; others use instants | none | n/a | none | n/a |

## 12. Security and privacy
Data classes: OAuth tokens (secret, encrypted in `tenant_secrets`), busy times (low), first names in event titles. Retention: busy blocks 30 days past end; tokens until disconnect or tenant offboarding. Deletion: disconnect and offboarding delete secrets, links, busy blocks. Never log tokens, auth codes, or event bodies. `state` and PKCE verifier are single use.

## 13. Compliance
Google API Services User Data Policy: limited use, disclosed on the Privacy page (counsel and Google app verification, OQ-3). `calendar.events` is a sensitive scope; Google may require verification before more than 100 users or unverified-app warnings go away. No telecom law applies.

## 14. Observability
Metrics: connections by status, sync lag, push failures. Alert rule: any connection in `error` more than 1 hour; sync lag above 30 minutes. Screen: Integrations health.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-05-A1 | integration | `tests/integration/gcal-sync.test.ts` | booked appointment creates one Google event (fake provider); retry creates none extra |
| SPEC-2-05-A2 | integration | same | reschedule patches with etag; cancel deletes |
| SPEC-2-05-A3 | integration | same | a busy block removes slots from 2-01 availability and never inserts an appointment |
| SPEC-2-05-A4 | integration | same | Google moves a linked event: appointment unchanged, conflict row created |
| SPEC-2-05-A5 | integration | same | token revoked (401) sets `needs_reauth`, no retry loop |
| SPEC-2-05-A6 | integration | same | webhook with wrong channel token is refused; body content is not trusted |
| SPEC-2-05-A7 | unit | `tests/unit/oauth-state.test.ts` | state expired, replayed, or bound to another user is refused |
| SPEC-2-05-A8 | integration | same | stub mode makes zero provider calls |
| SPEC-2-05-A9 | integration | `tests/integration/secrets-no-leak.test.ts` | tokens never appear in logs, errors or API responses |
| SPEC-2-05-A10..A12 | integration | `tests/integration/calcom-sync.test.ts` | existing Cal.com push, reschedule and reconcile behaviors under the fake (these close KI-027's "unverified") |
| SPEC-2-05-A13 | manual | | real Google test account: one event created, moved, deleted (smoke, named yes) |
| SPEC-2-05-I1..I5 | isolation | section 4 | |

## 16. Acceptance
1. A portal booking appears once in the connected Google Calendar and follows moves and cancels (A1, A2).
2. Busy time in Google blocks portal slots without creating appointments (A3).
3. A change in Google never silently moves a customer (A4).
4. A revoked authorization stops syncing and tells staff (A5).
5. Tokens never leak (A9) and stub mode never calls Google (A8).
6. The Cal.com adapter's behavior is tested or removed, so no half-live path remains (A10 to A12).

## 17. Rollout and rollback
Order: migration 1145, code, flag off, Google OAuth client configured (secret, named yes, not by this thread). Staging with the fake. One real test account smoke under a named yes. Rollback: flag off; disconnect job deletes tokens; migration down. Events already created in Google stay there.

## 18. Open questions
OQ-3 (Google OAuth app and scope verification), OQ-9 (retire or keep Cal.com code after Phase 2). Also DN-01 is unanswered. See `OPEN-QUESTIONS.md`.
