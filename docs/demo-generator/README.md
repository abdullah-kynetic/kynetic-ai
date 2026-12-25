# Demo generator (Kynetic Remodel)

Behind `DEMO_GENERATOR_ENABLED` (admin pages and worker API) and `DEMO_SHARE_LINKS_ENABLED` (public `/demo/<slug>-<token>`). Both default to off.

- Demo clients live in their own platform-level tables (`demo_clients`, `demo_views`, `demo_build_jobs`, `demo_notifications`; migration `1630_demo_generator`). No tenant id, so they never reach real client lists, reports, billing or command center numbers, and they have no send path.
- Admin: `/admin/demo-generator` (manual form, scan batch import by batch number, 5 per batch, list, notifications). Detail page shows views, brand override, Build now.
- Flow: problem card, brand pull (plain HTTP), brand check (Playwright screenshots plus `claude -p`; low confidence pauses as `needs_brand_review`), brief, one-at-a-time queue, outputs, in-app notification "Demo ready".
- Worker: `crm/scripts/demo-worker/` (README there). Not installed, not started. Uses `claude -p` on the subscription login only; API-key env vars are stripped. Token from the environment (`DEMO_WORKER_TOKEN`).
- Rules baked in: Weak-only main problem is skipped, FL/OK and AM-1 are rejected, estimate carries the exact disclaimer or says "Dollar estimate: not confirmed", brand line and CTA are exact, no named assistant.
- Sample: `docs/demo-generator/sample/`.
