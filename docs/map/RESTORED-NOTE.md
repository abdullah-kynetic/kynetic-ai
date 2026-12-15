# Restored 2026-12-15 (read this first)

Abdullah asked for `docs/map` and `docs/icm` to be restored. They are the versions from before the 2026-12-09 cleanup (commit `7a875c90^`) and were written for the November 2026 system: Twenty as the CRM, Retell as the voice platform, the old portal and the old deploy steps. Several cards are out of date (Twenty is frozen, Alex is on ElevenLabs through n8n, the portal is multi-tenant now, DB is Postgres 16 on the VPS). Treat them as history and as the starting material for the planned ICM rebuild (`icm-kynetic-analysis-2026-12-09.md`).

Out of date on purpose, not yet rewritten: `objects/lead/twenty-lead-objects.md`, `objects/retell/*`, `objects/alex/*`, `processes/lead-to-call.md`, `processes/change-alex.md`. Not restored: `tools/map_check.py` and its workflow (the checker); restore them only if the map becomes live again.
The current plan is `docs/saas/README.md`.
