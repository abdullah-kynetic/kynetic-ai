-- T1-E / SPEC-O3: saved views for the data viewer. A viewer preference, not business data.
CREATE TABLE data_viewer_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  table_name text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, table_name, name)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('data_viewer_views'::regclass);
