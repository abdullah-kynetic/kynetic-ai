# T1-G build notes: Phase 1 leftovers (2026-12-17)

Scope: the Phase 1 ids that had no test after T1-A, T1-C and T1-D. Stub mode only; `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` are unchanged and nothing is turned on.

Migration 1300 (`1300_run_ids_recording_deleted.sql`): `messages.run_id`, `calls.run_id` (each with a partial index) and `calls.recording_deleted_at`. All nullable, so it is safe on existing rows.

What changed and where it is tested:
- SPEC-1-09-A2: the gate already used the per-state table (FL, MD, OK 8 AM to 8 PM). New gate-matrix test at 8:30 PM Eastern.
- SPEC-1-11-A2: a real gap. Calls at the cap only counted call cost; the gate now adds text spend for calls too, so calls and texts share one cap. Gate-matrix test.
- SPEC-1-03-A6: the client wording said "not live yet", which contains the word the spec forbids. It now says "Texting is being set up and is not turned on yet." New `a2pClientView(ctx)` reads the client's own registration under its tenant scope.
- SPEC-1-04-A2: integration test, a sender who is a contact in both tenants lands only in the tenant that owns the To number.
- SPEC-1-04-A5 (OQ-1-04-1, spec default taken): when `TWILIO_SUBACCOUNTS_ENABLED` is on and a post fails the master signature but names another Twilio account, the route stores it as `unverified` (200 to Twilio). The worker maps the tenant from our own number table, reads that client's subaccount token, checks the signature and drops the post on a mismatch. Off by default, so today's behaviour (401 on a bad signature) is unchanged. Unit test `webhook-signatures.test.ts`, integration test in `messaging-core.test.ts`. Please confirm the default (worker check) over a security-definer function.
- SPEC-1-05-A2: the existing test covered it; its title now names the full id.
- SPEC-1-10-A2 and A3: tested through the voice processor with the client's recording policy text.
- SPEC-1-10-A6: retention now clears recordings (object, key, provider link) after each client's own `recording_retention_days`, stamps `recording_deleted_at`, and leaves the transcript on the normal 12-month window. Only clients with a policy row are affected; none exist in production.
- SPEC-1-10-A7: `deleteCallRecording` (owner or Kynetic admin only, another client's call is a 404) removes the object, clears the key, stamps the time and writes a `calls.recording_deleted` audit row. Button on the call page.
- SPEC-1-10 screens: Settings > Call recording (`/dashboard/settings/recording`): record switch (off and disabled until `RECORDING_ENABLED`), disclosure text with preview and version, all-party consent mode, retention days, and the dated history. The call page shows the disclosure version and whether the recording is available, not recorded or deleted.
- O-1: messages and calls written inside a run carry its id (`currentRun()`). SPEC-O1-A11: `stripRunMeta` splits `_corr` and `_run` off job payloads before handlers, unit tested. SPEC-O1-A12: a client owner or staff member cannot read a platform-only run, its steps or its links; a Kynetic admin can.

Note: `SPEC-O1-*` ids are not matched by `spec-trace` (its pattern is `SPEC-<digit>-…`), so they are cited in titles but not counted there.
