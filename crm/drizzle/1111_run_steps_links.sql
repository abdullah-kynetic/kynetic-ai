-- T1-C / SPEC-O1: steps are append-only; links tie a run to what it touched.
CREATE TABLE run_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE RESTRICT,
  tenant_id uuid REFERENCES tenants(id) ON DELETE RESTRICT,
  seq integer NOT NULL,
  name text NOT NULL,
  status text NOT NULL CHECK (status IN ('ok','failed','skipped')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  attempt integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  input jsonb CHECK (input IS NULL OR pg_column_size(input) < 16384),
  output jsonb CHECK (output IS NULL OR pg_column_size(output) < 16384),
  error text CHECK (error IS NULL OR char_length(error) <= 500),
  payload_dropped_at timestamptz,
  UNIQUE (run_id, attempt, seq)
);
--> statement-breakpoint
CREATE INDEX run_steps_tenant_idx ON run_steps (tenant_id, started_at DESC);
--> statement-breakpoint
CREATE TABLE run_links (
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE RESTRICT,
  tenant_id uuid REFERENCES tenants(id) ON DELETE RESTRICT,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  relation text NOT NULL CHECK (relation IN ('caused','read','created','updated','blocked')),
  PRIMARY KEY (run_id, entity_type, entity_id, relation)
);
--> statement-breakpoint
CREATE INDEX run_links_entity_idx ON run_links (tenant_id, entity_type, entity_id);
--> statement-breakpoint
ALTER TABLE run_steps ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE run_steps FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE run_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE run_links FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Visible only when the parent run is visible (same client-safe rule).
CREATE POLICY run_steps_select ON run_steps FOR SELECT TO kynetic_app, kynetic_worker
  USING (tenant_id = app_tenant_id()
    AND EXISTS (SELECT 1 FROM runs r WHERE r.id = run_steps.run_id));
--> statement-breakpoint
CREATE POLICY run_links_select ON run_links FOR SELECT TO kynetic_app, kynetic_worker
  USING (tenant_id = app_tenant_id()
    AND EXISTS (SELECT 1 FROM runs r WHERE r.id = run_links.run_id));
--> statement-breakpoint
CREATE POLICY run_steps_app_insert ON run_steps FOR INSERT TO kynetic_app
  WITH CHECK ((tenant_id IS NULL OR tenant_id = app_tenant_id()) AND NOT app_read_only());
--> statement-breakpoint
CREATE POLICY run_links_app_insert ON run_links FOR INSERT TO kynetic_app
  WITH CHECK ((tenant_id IS NULL OR tenant_id = app_tenant_id()) AND NOT app_read_only());
--> statement-breakpoint
CREATE POLICY run_steps_worker_ins ON run_steps FOR INSERT TO kynetic_worker WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY run_links_worker_ins ON run_links FOR INSERT TO kynetic_worker WITH CHECK (true);
--> statement-breakpoint
REVOKE UPDATE, DELETE ON run_steps FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON run_links FROM kynetic_app, kynetic_worker;
