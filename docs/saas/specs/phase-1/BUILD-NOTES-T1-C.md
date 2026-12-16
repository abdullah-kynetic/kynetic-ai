# T1-C build notes (run recorder)

- Migrations used: 1110 runs, 1111 run_steps and run_links, 1112 correlation column on webhook_events plus `runs_retention()` and `runs_reap()` functions. The spec text says 1121 to 1123; the kickoff range 1110 to 1114 won.
- Deferred, not in this PR: `messages.run_id` and `calls.run_id` (tables owned by T1-A); gate instrumentation (waits for P0-22); event envelope `correlationId` field and subscriber restore (`events/` is outside this scope; jobs already carry the id through `enqueue`); `runs.reap` and `runs.retention` pg-boss schedules (functions exist, scheduling needs `jobs/queues.ts` and worker wiring); `runs.search_hash`; staff screens (T1-B); `monitor.check` rules; RUN_RECORDER_ENABLED is read from `process.env` directly and is not yet in `env.ts` (shared file, add with the flag registry).
- Client visibility: a `client_safe` column on `runs` (copied from the code registry) replaces the `runs_client` view; owner and staff roles see only client-safe kinds, admin, va and system see all kinds of the tenant.
- Shared test files got append-only lines: `tests/helpers/fixtures.ts` seeds one run, step and link per tenant; `isolation.test.ts` lists the three tables as cross-tenant for the worker (like `webhook_events`); `baseline-ops.test.ts` extra tables.
- OQ-O1-1 (failed-run detail 90 days) implemented as the spec's default 90.

## Follow-up (2026-12-16)
- Event envelope has an optional `correlationId`; `emitEvent` fills it from the current run and `deliver` restores it for subscribers.
- Queues `runs.reap` (every 5 minutes, 15 minute cutoff) and `runs.retention` (daily 04:45 UTC): 30 days of step detail for all runs including failed (DN-22, overrides the spec's 90-day default), 13 months of headers.
- No new migration was needed (1113 and 1114 unused).
