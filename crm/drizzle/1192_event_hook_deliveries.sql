-- SPEC-4-S1-02: one row per attempt to push an event to a client's n8n. No payload is stored.
CREATE TABLE event_hook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  event_id uuid NOT NULL,
  event_name text NOT NULL,
  subscriber text NOT NULL,
  attempt integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  status text NOT NULL CHECK (status IN ('delivered','failed','skipped')),
  http_status integer,
  skip_reason text,
  run_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX event_hook_deliveries_tenant_idx ON event_hook_deliveries (tenant_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX event_hook_deliveries_event_idx ON event_hook_deliveries (tenant_id, event_id);
--> statement-breakpoint
SELECT app_enable_tenant_rls('event_hook_deliveries'::regclass);
