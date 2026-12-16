-- T1-C / SPEC-O1: run recorder. One traced unit of work. Index on top of the domain tables.
CREATE TABLE runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenants(id) ON DELETE RESTRICT,
  kind text NOT NULL,
  source text NOT NULL CHECK (source IN ('webhook','job','user','api','schedule','n8n')),
  trigger_ref text,
  external_ref text,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','failed','retrying','skipped')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  parent_run_id uuid REFERENCES runs(id) ON DELETE RESTRICT,
  correlation_id uuid NOT NULL,
  entity_type text,
  entity_id uuid,
  cost_cents integer NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  attempt integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  error text CHECK (error IS NULL OR char_length(error) <= 500),
  replayable boolean NOT NULL DEFAULT false,
  client_safe boolean NOT NULL DEFAULT false
);
--> statement-breakpoint
CREATE UNIQUE INDEX runs_kind_external_ref_uq ON runs (kind, external_ref) WHERE external_ref IS NOT NULL;
--> statement-breakpoint
CREATE INDEX runs_tenant_started_idx ON runs (tenant_id, started_at DESC);
--> statement-breakpoint
CREATE INDEX runs_correlation_idx ON runs (correlation_id);
--> statement-breakpoint
CREATE INDEX runs_tenant_kind_idx ON runs (tenant_id, kind, started_at DESC);
--> statement-breakpoint
CREATE INDEX runs_problem_idx ON runs (tenant_id, started_at DESC) WHERE status IN ('failed','retrying');
--> statement-breakpoint
CREATE INDEX runs_entity_idx ON runs (entity_type, entity_id);
--> statement-breakpoint
CREATE INDEX runs_running_idx ON runs (started_at) WHERE status = 'running';
--> statement-breakpoint
ALTER TABLE runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Tenant roles read their own tenant; client roles (owner, staff) only see client-safe kinds.
CREATE POLICY runs_tenant_select ON runs FOR SELECT TO kynetic_app, kynetic_worker
  USING (tenant_id = app_tenant_id() AND (client_safe OR app_role() IN ('admin','va','system')));
--> statement-breakpoint
-- The recorder knows its tenant explicitly (webhooks and jobs run without a tenant session).
CREATE POLICY runs_app_insert ON runs FOR INSERT TO kynetic_app
  WITH CHECK ((tenant_id IS NULL OR tenant_id = app_tenant_id()) AND NOT app_read_only());
--> statement-breakpoint
CREATE POLICY runs_worker_all ON runs FOR ALL TO kynetic_worker USING (true) WITH CHECK (true);
--> statement-breakpoint
REVOKE UPDATE, DELETE ON runs FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT UPDATE (status, ended_at, cost_cents, attempt, error) ON runs TO kynetic_app, kynetic_worker;
