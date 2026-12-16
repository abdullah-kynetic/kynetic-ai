# SPEC-6-08 Mobile field mode

```
Module: Mobile field mode          Spec id: SPEC-6-08
Phase: 6                           Status: draft
PRD ids: none specific            Known issues touched: none new
Depends on: SPEC-6-07, Phase 2 appointments, Phase 3 invoices (for sign-off context); S16 (voice-to-job-notes, NICHE-SYSTEMS-SPEC) and SPEC-4-07/4-08 for the AI summary   Amends: none
Approved by / date:
```

Code facts: `appointments` table and `appointments/` service exist; documents upload via `documents/service.ts` and `adapters/storage` (R2, signed URLs, fake storage for tests); `visits` belong to Track C (SPEC-C-05..07) and do not exist yet [code]. Residential remodelers (DN-08, first niche) use appointments as the unit of a visit; commercial `visits` plug in later by adding a `visit_id` reference (extension note, not built here).

## 1. Purpose and non-goals
Give a technician or estimator a phone-first screen for the day: see assigned appointments, add notes (typed or dictated), capture photos, and record customer sign-off, all working through a patchy connection.

Non-goals: route optimization and dispatch (SPEC-C-06); inspection forms (SPEC-C-07); payment collection (Phase 3 handles it, link only); time tracking and payroll; customer-facing live location; automatic AI actions (the voice summary is a draft the tech confirms).

## 2. Information flow
Rows F-1..F-4 (new "Field" section in the flow map): tech opens `/field` -> day list (read model from 6-07) -> adds note/photo/sign-off (online or queued on device) -> sync writes `field_notes`, `field_photos`, `field_signoffs` + `activities` row on the contact -> optional event `field.note_added` feeds recipes (e.g., send a thank-you after sign-off via the gate, never directly).

## 3. Data model
Migration `1105_field_mode.sql` (provisional).
`field_notes`: id, tenant_id, appointment_id (FK), contact_id (FK), author_user_id, kind check in ('typed','voice_draft','voice_confirmed'), body text (max 10,000), audio_key text null (R2 key, deleted after transcription per retention), client_uuid uuid not null (device-generated idempotency), created_at, device_created_at; unique (tenant_id, client_uuid).
`field_photos`: id, tenant_id, appointment_id, contact_id, author_user_id, storage_key, content_type check in (image/jpeg, image/png, image/webp, image/heic), bytes int check <= 15 MB after client resize, caption text, taken_at, client_uuid; unique (tenant_id, client_uuid). Client resizes to max 2048 px long edge before upload.
`field_signoffs`: id, tenant_id, appointment_id, contact_id, signer_name text, signature_key (R2 png), statement_text (exact words shown at signing, stored), signed_at, device_created_at, geo nullable (off by default), client_uuid; unique (tenant_id, client_uuid). Signature is evidence of completion only, not a contract signature (e-sign stays the contract flow).
Backfill none. Rollback: drop three tables (R2 objects deleted by a one-off runbook step first).

## 4. Tenant isolation and RLS
Forced RLS on all three tables by `tenant_id`. Writer role: app (session user must be assigned to the appointment or be owner/manager). Storage keys prefixed `t/{tenantId}/field/...`; signed GET URLs short-lived (existing `SIGNED_URL_TTL_S`). Tests `SPEC-6-08-A7`: client A cannot read/write B's rows or fetch B's keys; a tech not assigned to the appointment cannot add to it.

## 5. API surface
| Route/action | Auth | Input | Output | Errors | Idempotency |
|---|---|---|---|---|---|
| GET `/api/field/day` | session (role tech/manager/owner) | date | appointments with contact summary | 403 | ETag |
| POST `/api/field/notes` | session | appointmentId, body, kind, clientUuid | note | 400, 403, 409 duplicate returns original | clientUuid |
| POST `/api/field/photos/upload-url` then PUT to storage then POST `/api/field/photos` | session | contentType, bytes, appointmentId, clientUuid | signed URL then row | 413, 415 | clientUuid |
| POST `/api/field/signoffs` | session | appointmentId, signerName, signature png, statementText, clientUuid | row | 400, 403 | clientUuid |
| POST `/api/field/voice` | session | audio blob (<= 120 s), appointmentId, clientUuid | draft text | 413, 503 (transcriber off) | clientUuid |
Rate limits: per user 60 writes/min. Scopes: `field:read`, `field:write` (service API, v1 read-only for MCP: `list_field_notes`).

## 6. Events and jobs
Events: `field.note_added`, `field.photo_added`, `field.signed_off` (ids only). Queue `field.voice.transcribe` (payload: noteDraftId/audioKey, tenantId); retries per queue policy; on exhaustion the note stays as an audio-only draft the tech can type over, and the tech is told in-app. S16 summarization of confirmed transcript into a structured job note is an agent step under SPEC-4-07 with checkpoint SPEC-4-08 (tech confirms) and is NOT built in this spec. Duplicate sync of the same `client_uuid` returns the existing row.

## 7. Outbound and consent
Field mode sends nothing. It emits events only; any customer message after sign-off (e.g., review request, SPEC-2-xx) goes through the gate. Voice recording of the tech's own dictation is not a call recording of a customer; recording a conversation with the customer is out of scope and must not be offered (state call-recording laws, counsel). Photos of customer property need the job context consent line in the proposal terms (Q-21).

## 8. Flags and kill switches
`FIELD_MODE_ENABLED` env (default false), tenant module `field_mode` (new key, default off), `FIELD_VOICE_ENABLED` separate (default false; needs LLM/transcriber path via OpenRouter or adapter, decision Q-20). `PROVIDER_MODE=stub` returns a canned transcript.

## 9. Provider contract
Transcription adapter `adapters/speech/` (new interface `transcribe(audio, mime) -> {text, confidence}`); stub returns deterministic text; real provider chosen under Q-20 (OpenRouter-compatible model [memory: all LLMs via OpenRouter], timeout 30 s, errors map to `transient|permanent|config`). Storage adapter reused (R2). No webhook.

## 10. UI states
Screens under `/field` (standalone PWA display): Day list, Appointment detail (tabs: Notes, Photos, Sign-off), Capture sheets.
| State | Copy |
|---|---|
| Loading | skeleton cards |
| Empty | "No visits today. Enjoy the quiet." |
| Error | "Could not load today's visits. Showing the last saved list." |
| Offline | banner "Offline. Your notes and photos are saved on this phone and will upload when you reconnect." Each item shows a clock icon "Waiting to upload" |
| Partial | "3 of 5 photos uploaded" with retry |
| Success | "Saved" toast; sign-off shows signer and time |
| No permission | "You are not assigned to this visit." |
| Module off / flag off | "Field mode is not on for your account." |
| Voice | hold-to-record button with text alternative "Type instead" always visible; transcript shown as editable draft with "Confirm note" (required before it counts as `voice_confirmed`) |
Phone first at 390 px; thumb-reachable bottom action bar; 48 px targets; camera via `<input capture>`; high-contrast outdoor mode follows OS dark/light; WCAG 2.2 AA including drag-free signature alternative (typed name plus "I agree" confirm). Tokens per DESIGN_SYSTEM.

## 11. Failure modes
| Fails | User sees | Repair |
|---|---|---|
| No signal | queued items with clock icon, flush on foreground and on `online` | automatic; manual "Upload now" |
| Upload interrupted | resumes, no duplicate by `client_uuid` | |
| Photo too large/wrong type | message and auto-resize attempt | |
| Transcriber down | "Voice is unavailable. Type your note." | |
| Browser clears storage (iOS 7-day rule [K]) | queued items lost; before this, banner after 3 days offline "Open the app online to save your work" | open online |
| Tenant suspended mid-queue | upload refused 403, items kept locally for 7 days with message | |
| Clock/timezone skew | `device_created_at` stored beside server `created_at`; UI sorts by server time | |
| Bad input | field errors | |

## 12. Security and privacy
Data: customer photos (property interiors, possibly people), signatures (biometric-adjacent), dictated audio, notes. Retention: audio deleted after transcription success or 7 days; photos and sign-offs kept with the job (default 7 years for sign-offs? OPEN Q-22); deletion path via contact delete-on-request including R2 objects. Storage keys unguessable, signed URLs only. EXIF GPS stripped client-side and server-side by default. Never log note bodies, transcripts or storage URLs. Offline queue stores items in IndexedDB; purged on sign-out only after successful upload, otherwise sign-out is blocked with a warning "You have unsent work".

## 13. Compliance
Dictation is not a recording of a call. Photo consent in job terms (counsel, KI-002). Sign-off statement is stored verbatim; it is not a legal contract signature. Licensed-person sign-off for compliance submissions remains in SPEC-C-09, untouched here.

## 14. Observability
Metrics: notes/photos/sign-offs per tenant per day; queue depth, upload failure rate; transcription latency. Log events `field.*`. Alert: transcription failure rate > 20% over 1 h. Admin screen: client > Usage shows field counts.

## 15 and 16. Acceptance and test plan
| Id | Acceptance | Level / file |
|---|---|---|
| SPEC-6-08-A1 | A note added offline is stored on device and appears server-side exactly once after reconnect (even if the sync request is sent twice) | e2e, `crm/tests/e2e/field-offline.spec.ts` |
| SPEC-6-08-A2 | A duplicate `client_uuid` for note, photo or sign-off returns the original and creates no second row | integration, `crm/tests/integration/field-idempotency.test.ts` |
| SPEC-6-08-A3 | A photo over 15 MB or of an unsupported type is refused with a clear message | integration |
| SPEC-6-08-A4 | A voice note stays a draft until confirmed; an unconfirmed draft is not exposed to recipes or reports | integration |
| SPEC-6-08-A5 | With the transcriber failing, the tech can type the note and nothing is lost | integration |
| SPEC-6-08-A6 | A sign-off stores the exact statement shown, the signer name and time | integration |
| SPEC-6-08-A7 | Isolation and assignment rules hold (tenant B and unassigned tech cannot read or write) | isolation |
| SPEC-6-08-A8 | EXIF GPS is absent from stored photos | unit |
| SPEC-6-08-A9 | Signing out with unsent items is blocked with a warning | e2e |
| SPEC-6-08-A10 | Field screens render all states at 390 px with no axe violations and 48 px targets | e2e |
| SPEC-6-08-A11 | A real phone captures a photo, a voice note and a sign-off in airplane mode and syncs after reconnect | manual with recorded evidence |
| SPEC-6-08-A12 | Event `field.signed_off` is emitted once per sign-off and triggers no direct send | flow |

## 17. Rollout and rollback
Migration 1105 -> deploy flags off -> staging with fake storage/transcriber -> real-device test (A11) under named approval with Kynetic test data only (no real client data). Rollback: flags off; drop tables after exporting R2 keys list. Data lost: field notes, photos, sign-offs captured since go-live (so only roll back before any real client uses it).

## 18. Open questions
Q-20 (transcription provider), Q-21 (photo consent wording), Q-22 (retention of photos and sign-offs). Blocking: Q-20 only for voice; the rest of the spec can be approved without it.
