-- Rank-and-rent lead sites. A lead site is a normal tenant (created by onboarding) plus one row here: the
-- service, the town, the tracking number (a placeholder until Abdullah approves a real one), the site
-- config it was built from, the optional renter and the receptionist choice. Forced RLS; only a Kynetic
-- admin writes it. No provider is called from here and no number is bought.
CREATE TABLE lead_sites (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  service_slug text NOT NULL CHECK (service_slug ~ '^[a-z0-9-]{2,60}$'),
  service_label text NOT NULL CHECK (length(btrim(service_label)) BETWEEN 1 AND 80),
  town text NOT NULL CHECK (length(btrim(town)) BETWEEN 1 AND 80),
  state_code text NOT NULL CHECK (state_code ~ '^[A-Z]{2}$' AND state_code NOT IN ('FL','OK')),
  site_config_path text NOT NULL CHECK (site_config_path ~ '^rank-and-rent/sites/[a-z0-9-]{3,80}\.json$'),
  tracking_status text NOT NULL DEFAULT 'placeholder' CHECK (tracking_status IN ('placeholder','provisioned')),
  tracking_number_e164 text CHECK (tracking_number_e164 IS NULL OR tracking_number_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  renter_name text CHECK (renter_name IS NULL OR length(btrim(renter_name)) BETWEEN 1 AND 120),
  renter_monthly_fee_cents integer CHECK (renter_monthly_fee_cents IS NULL OR renter_monthly_fee_cents BETWEEN 0 AND 5000000),
  avg_job_value_cents integer NOT NULL CHECK (avg_job_value_cents BETWEEN 1000 AND 50000000),
  assumed_close_rate_pct integer NOT NULL DEFAULT 20 CHECK (assumed_close_rate_pct BETWEEN 1 AND 80),
  allowed_origins text[] NOT NULL DEFAULT '{}' CHECK (cardinality(allowed_origins) <= 5),
  receptionist jsonb NOT NULL CHECK (jsonb_typeof(receptionist) = 'object' AND pg_column_size(receptionist) <= 16384),
  receptionist_stack text NOT NULL DEFAULT 'pipecat' CHECK (receptionist_stack IN ('pipecat','elevenlabs')),
  is_sample boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((renter_name IS NULL) = (renter_monthly_fee_cents IS NULL)),
  CHECK (tracking_status = 'placeholder' OR tracking_number_e164 IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX lead_sites_tracking_uq ON lead_sites (tracking_number_e164) WHERE tracking_number_e164 IS NOT NULL;
--> statement-breakpoint
SELECT app_enable_tenant_rls('lead_sites'::regclass);
--> statement-breakpoint
REVOKE DELETE ON lead_sites FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE POLICY lead_sites_admin_insert ON lead_sites AS RESTRICTIVE FOR INSERT
  WITH CHECK (app_role() IN ('admin','system') AND tenant_id = app_tenant_id());
--> statement-breakpoint
CREATE POLICY lead_sites_admin_update ON lead_sites AS RESTRICTIVE FOR UPDATE
  USING (app_role() IN ('admin','system') AND tenant_id = app_tenant_id())
  WITH CHECK (app_role() IN ('admin','system') AND tenant_id = app_tenant_id());
--> statement-breakpoint
-- A call webhook carries no session, so tenant RLS would hide every row. This SECURITY DEFINER function,
-- owned by the NOLOGIN roll-up role, returns only the tenant id for one tracking number (same pattern as
-- alex_agent_tenant_lookup). It cannot list.
GRANT SELECT ON lead_sites TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION lead_site_tenant_for_number(p_number text)
RETURNS TABLE (tenant_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.tenant_id FROM lead_sites s WHERE s.tracking_number_e164 = p_number $$;
--> statement-breakpoint
ALTER FUNCTION lead_site_tenant_for_number(text) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION lead_site_tenant_for_number(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION lead_site_tenant_for_number(text) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
-- Client deletion (SPEC-7-08) removes every tenant table's rows as kynetic_rollup.
GRANT DELETE ON lead_sites TO kynetic_rollup;
