# SPEC-6-07 PWA (installable app)

```
Module: PWA shell, offline read, install, push decision   Spec id: SPEC-6-07
Phase: 6                          Status: draft
PRD ids: none specific           Known issues touched: none new
Depends on: none (Phase 5 exit for entry)   Amends: DESIGN_SYSTEM (install prompt copy)
Approved by / date:
```

Code facts: `crm/public/` holds only `brand/` and `robots.txt`; no manifest, no service worker, no icons in the app (`grep manifest|serviceWorker` over `crm/src` and `public` found nothing) [code]. App is Next.js app router (`src/app`). Staff sign in with an email code; clients sign in by session cookie [memory]. The `mobile-native` skill rules (viewport-fit, 100dvh, tap targets) apply to the build.

## 1. Purpose and non-goals
Make the portal installable on a phone home screen with a branded icon, a fast cached shell, and offline read of today's schedule and recent conversations for signed-in users, with no stale cross-user data.

Non-goals: native app store apps; offline writes in this spec (field mode queue is SPEC-6-08); background sync (not on iOS Safari [K]); web push in v1 (decision below); offline for admin screens.

## 2. Information flow
Not an outbound path. Reads: `GET /api/pwa/today` and `GET /api/pwa/conversations` (new read models over appointments and messages) are cached on device after a successful online read. Flow-map row P-1 (new): "Device caches last read of today's schedule and recent conversations for the signed-in user".

## 3. Data model
No database change in v1. Not applicable because the cache lives on the device. Migration number reserved: none. Device cache: Cache Storage `shell-v{build}` (static assets), IndexedDB `kynetic-offline` with stores `today` and `conversations` keyed by `userId:tenantId`, each record `{fetchedAt, expiresAt = fetchedAt + 24h, payload}`; payload minimized (first name, last initial, service, time, address, phone masked last 4 for conversation list; message text limited to the latest 20 messages per conversation, 30 conversations). Rollback: ship a service worker that unregisters itself and deletes caches (kill-switch worker, below).

## 4. Tenant isolation and RLS
No new tables. The two read routes use the existing session tenant context (`withTenant`) and return only the caller's tenant and user-visible rows (staff assigned or all per role). Tests: `SPEC-6-07-A5` (the route for tenant A's user never returns tenant B rows; view-as/impersonation sessions are never cached, see 12).

## 5. API surface
| Route | Method | Auth | Output | Notes |
|---|---|---|---|---|
| `/manifest.webmanifest` | GET | public | name "Kynetic Portal" (white label name later via branding), short_name, start_url `/dashboard?source=pwa`, display standalone, theme and background from tokens, icons 192/512/maskable | `Cache-Control: public, max-age=3600` |
| `/sw.js` | GET | public | service worker | `Cache-Control: no-cache`, `Service-Worker-Allowed: /` |
| `/api/pwa/today` | GET | session | today's visits/appointments for user in tenant timezone | rate limit; ETag |
| `/api/pwa/conversations` | GET | session | recent conversations (shape above) | needs Phase 1 inbox; empty list before |
| `/api/pwa/ping` | HEAD/GET | public | 204, used to detect real connectivity | |
Service scopes: none (session only). MCP: none.

## 6. Events and jobs
None server-side. Client-side: `online`/`offline` events drive the offline banner; sign-out and tenant switch dispatch a `purge` message to the service worker that deletes IndexedDB and runtime caches. No queues.

## 7. Outbound and consent
Not applicable because this module sends nothing. Push notifications are not enabled in v1 (decision below), so no new outbound channel exists.

## 8. Flags and kill switches
`PWA_ENABLED` env (default false: manifest and `/sw.js` return 404, no registration). Kill switch: setting `PWA_ENABLED=false` makes `/sw.js` serve a self-unregistering worker that clears caches (served for 90 days), so a bad worker can be removed from every phone. Per-tenant: none.

## 9. Provider contract
Not applicable because no provider is involved. Push decision (recorded here, OPEN Q-17 to confirm): web push NOT built in v1. Reason: iOS web push works only for installed home-screen apps on iOS/iPadOS 16.4+ and needs permission prompts and a push service with VAPID keys [K]; notification needs in v1 are served by email and SMS already gated. Revisit after the first client asks; would need its own spec (subscription table, VAPID keys in `tenant_secrets`/env, quiet hours via the gate).

## 10. UI states
Install: Android/Chrome uses `beforeinstallprompt` behind a custom banner shown only after the second session and never in an iframe; iOS Safari shows instructions ("Tap Share, then Add to Home Screen") since no prompt API exists [K]. Copy: banner "Install the app for faster access and today's schedule offline." buttons "Install" and "Not now" (snooze 30 days, stored locally).
Offline: top bar "You are offline. Showing what was loaded {time}."; data older than 24 h hidden with "Reconnect to see today's schedule."; actions that need the network are disabled with tooltip "Needs a connection".
Update: "A new version is ready. Reload" toast; never auto-reload during an edit.
Loading, empty ("Nothing scheduled today"), error ("Could not load. Showing saved copy" or none), no permission, module off, flag off (no install UI), phone width: all PWA UI designed for 390 px; standalone mode respects `env(safe-area-inset-*)`, uses `100dvh`, minimum tap target 44 px, no hover-only controls, status bar style matches theme. Tokens per DESIGN_SYSTEM; AA.

## 11. Failure modes
| Fails | User sees | Repair |
|---|---|---|
| Service worker bug | stuck old shell | flip `PWA_ENABLED=false`; self-unregister worker ships |
| Stale data shown after reconnect | prevented: network-first for read models with cache fallback only when offline | |
| Shared phone, second user signs in | previous user's cache purged on sign-out; keys include userId | |
| Session expires offline | cached read-only view remains until expiresAt; any write prompts sign-in | |
| Storage quota or cleared by iOS after 7 days of no use [K] | empty state, reload online | |
| Clock/timezone | "today" computed by server in tenant timezone; client shows fetchedAt; DST ok | |
| Tenant suspended | next online read returns 403, cache purged | |
| Duplicate registration | idempotent | |

## 12. Security and privacy
Data classes on device: customer names, addresses, phones (masked), message snippets = PII. Mitigations: minimized payload, 24 h expiry, purge on sign-out and tenant switch, never cache admin or view-as/impersonation responses (`Cache-Control: no-store` there), no tokens in IndexedDB, service worker never caches `/api/*` except the two read routes, never POST/PUT. IndexedDB is not encrypted at rest beyond OS device encryption; OPEN Q-18 asks whether to require a device passcode warning. Retention on device 24 h. Service worker scope restricted to `/`, served with CSP-compatible script (no inline). Never log cached payloads.

## 13. Compliance
Not applicable as a legal rule beyond SECURITY data-minimization; privacy page lists on-device caching (counsel KI-002 note). WCAG 2.2 AA applies to install and offline UI.

## 14. Observability
Client reports (privacy-safe counters via `POST /api/pwa/telemetry`, no PII): installs (appinstalled), offline loads, SW update counts; log events `pwa.install`. Alert: none. Admin: counts on admin client page.

## 15 and 16. Acceptance and test plan
| Id | Acceptance | Level / file |
|---|---|---|
| SPEC-6-07-A1 | The manifest is valid (name, icons 192/512/maskable, display standalone, start_url inside scope) | unit, `crm/tests/unit/pwa-manifest.test.ts` |
| SPEC-6-07-A2 | With the worker active and network blocked, today's schedule loads from the last online read (Playwright offline mode) | e2e, `crm/tests/e2e/pwa-offline.spec.ts` |
| SPEC-6-07-A3 | Signing out purges caches and IndexedDB; a second user on the same browser sees none of the first user's data | e2e |
| SPEC-6-07-A4 | Cached records older than 24 h are not shown | unit |
| SPEC-6-07-A5 | Read routes never return another tenant's rows; impersonation responses are `no-store` and not cached | isolation / integration |
| SPEC-6-07-A6 | `PWA_ENABLED=false` serves the self-unregistering worker and no manifest | integration |
| SPEC-6-07-A7 | `/sw.js` is served no-cache with the right scope header; POST requests are never intercepted | integration |
| SPEC-6-07-A8 | Install banner and offline banner pass axe at 390 px; tap targets >= 44 px | e2e |
| SPEC-6-07-A9 | The app installs on a real Android phone and an iPhone and the schedule loads offline | manual with recorded evidence (screen recording in `/mnt/project-files`) |

## 17. Rollout and rollback
Build behind `PWA_ENABLED=false`, enable on staging, real-device test (A9) under a named approval, then enable in production only after Abdullah's yes. Rollback: flag false (self-unregister worker). Data lost: none server-side.

## 18. Open questions
Q-17 (push decision), Q-18 (device cache sensitivity), Q-19 (icon and name assets: Kynetic brand or tenant branding for client installs).
