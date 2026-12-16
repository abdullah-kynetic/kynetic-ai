-- SPEC-3-01: money webhook ingest. Adds routing and status columns to webhook_events and an insert-only
-- replay audit table. Additive; rollback drops the added columns.
ALTER TABLE webhook_events
  ADD COLUMN event_type text,
  ADD COLUMN provider_account text,
  ADD COLUMN livemode boolean NOT NULL DEFAULT false,
  ADD COLUMN provider_created_at timestamptz,
  ADD COLUMN status text NOT NULL DEFAULT 'received',
  ADD COLUMN dead_at timestamptz;
--> statement-breakpoint
UPDATE webhook_events SET status = 'processed' WHERE processed_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE webhook_events ADD CONSTRAINT webhook_events_status_check
  CHECK (status IN ('received', 'processed', 'unrouted', 'ignored', 'failed', 'dead'));
--> statement-breakpoint
CREATE INDEX webhook_events_money_status_idx ON webhook_events (status, received_at) WHERE source LIKE 'pay.%';
--> statement-breakpoint
CREATE TABLE webhook_replays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_event_id uuid NOT NULL REFERENCES webhook_events(id) ON DELETE RESTRICT,
  tenant_id uuid REFERENCES tenants(id) ON DELETE RESTRICT,
  requested_by uuid NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE webhook_replays ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE webhook_replays FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON webhook_replays FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
-- Replays are written by the worker process only (admin replay runs there); clients never reach it.
GRANT SELECT, INSERT ON webhook_replays TO kynetic_worker;
--> statement-breakpoint
CREATE POLICY webhook_replays_select ON webhook_replays FOR SELECT TO kynetic_worker
  USING (tenant_id = app_tenant_id());
--> statement-breakpoint
-- An admin replay runs with a platform context (no tenant) and names the event's tenant on the row.
CREATE POLICY webhook_replays_insert ON webhook_replays FOR INSERT TO kynetic_worker
  WITH CHECK (app_role() = 'admin' AND (app_tenant_id() IS NULL OR tenant_id = app_tenant_id()));
