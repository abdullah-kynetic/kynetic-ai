-- SPEC-5-07: results of the publish-time and weekly checks. Append only; no visitor data.
CREATE TABLE page_check_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  surface_kind text NOT NULL CHECK (surface_kind IN ('form','page','survey')),
  surface_id uuid NOT NULL,
  version_id uuid NOT NULL,
  "check" text NOT NULL CHECK (length("check") BETWEEN 1 AND 40),
  status text NOT NULL CHECK (status IN ('pass','warn','fail')),
  detail jsonb NOT NULL DEFAULT '{}' CHECK (pg_column_size(detail) <= 4096),
  checked_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX page_check_results_idx ON page_check_results (tenant_id, surface_kind, surface_id, checked_at DESC);
--> statement-breakpoint
SELECT app_enable_tenant_rls('page_check_results'::regclass);
--> statement-breakpoint
REVOKE UPDATE, DELETE ON page_check_results FROM kynetic_app, kynetic_worker;
