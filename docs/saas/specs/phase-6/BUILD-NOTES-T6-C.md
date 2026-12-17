# T6-C build notes: PWA and mobile field mode

Branch `claude/t6-c`. Migration `1260_field_mode.sql`. Flags `PWA_ENABLED`, `FIELD_MODE_ENABLED`, `FIELD_VOICE_ENABLED` (all default false). Module key `field_mode` (default off). Nothing deployed, no provider called.

## Where things are
| Area | Files |
|---|---|
| Manifest, icons | `crm/src/lib/pwa/manifest.ts`, `crm/src/app/manifest.webmanifest/route.ts`, `crm/public/pwa/*.png` |
| Service worker and kill switch | `crm/src/lib/pwa/sw-source.ts`, `crm/src/app/sw.js/route.ts` |
| Device cache and queue | `crm/src/lib/pwa/offline.ts`, `crm/src/lib/field/queue.ts`, `crm/src/lib/field/browser.ts` |
| Read routes | `crm/src/app/api/pwa/{today,conversations,ping,telemetry}`, `crm/src/server/pwa/` |
| Field service and routes | `crm/src/server/field/`, `crm/src/app/api/field/*` |
| Screens | `crm/src/app/field/*`, `crm/src/components/field/*`, `crm/src/components/pwa/*` |
| Speech adapter (stub only) | `crm/src/server/adapters/speech/` |

## Where the build differs from the spec text
1. Migration number is 1260 (T6-C range), not 1105 or 1245.
2. "Assigned to the visit" means the appointment's calendar (`resources.user_id`) belongs to the user. Owners can work on any visit in the tenant. Staff on a calendar owned by someone else get "You are not assigned to this visit." Appointments have no other assignee column.
3. Photos upload as the request body of `POST /api/field/photos` (query: appointmentId, clientUuid), not through a signed upload URL, because the storage adapter has no signed PUT and one retried request is safer on a weak connection. The phone resizes to 2048 px JPEG; the server sniffs the real type and strips metadata again.
4. HEIC is not accepted by the server (GPS cannot be stripped safely there). JPEG, PNG and WebP only. Phones convert on capture or in the resize step.
5. Error codes follow the closed list in `errors.ts`: 413 is `PAYLOAD_TOO_LARGE`, unsupported type is `VALIDATION_FAILED` (400), a failing transcriber is `PROVIDER_ERROR` (502).
6. Voice: the server path exists (`POST /api/field/voice`, draft then `POST /api/field/notes/{id}/confirm`, stub transcript, audio never stored, so no deletion job is needed). The hold-to-record screen is NOT built: it needs `microphone=(self)` in the Permissions-Policy header and the transcription provider (Q-20). Typing is always available.
7. Transcription is synchronous in the request, not a `field.voice.transcribe` queue.
8. There was no sign-out button anywhere in the app. `/field` has one (`signOutSafely`): it is blocked while items wait to upload, and purges saved reads and caches otherwise. A sign-out on the dashboard is not part of this thread.
9. The service worker saves only `/_next/static`, `/pwa` icons and `/field` pages (which hold no customer data). Visits and conversations live in IndexedDB. View-as and Kynetic staff sessions get 403 from every PWA and field route, so nothing from them is ever cached.
10. The 60 writes per minute limit is `RATE_LIMITS.fieldWrite`.

## Not done (needs Abdullah or later work)
- SPEC-6-07-A9 and SPEC-6-08-A11: real phone tests with recorded evidence (named approval, Kynetic test data only).
- Q-18 (device cache sensitivity) is answered by the spec default (24 h, minimised, purge on sign-out); Q-20 (transcription provider), Q-21, Q-22 still open.
- Both specs stay `Status: draft` until the manual items have evidence.
- Event subscribers for `field.*` (recipes) are Phase 4 work; nothing reacts to them yet.
10. The service worker registration and the install banner are mounted by the `/field` layout only, not the root layout. A global client provider changed the timing of an existing e2e test (`phase-1-a11y` deal panel), so the PWA client code stays out of the other screens. The manifest and meta tags are still served from the root layout when `PWA_ENABLED` is on.
