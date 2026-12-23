-- SPEC-PR-11 (S1-11): the numbers collected on the audit call, saved as numbered versions on a prospect
-- or a deal. Rows are never changed or removed by the app; a new save is a new version.
CREATE TABLE agency_audit_inputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
  deal_id uuid,
  prospect_id uuid REFERENCES agency_prospects(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version >= 1),
  new_leads_per_month integer NOT NULL CHECK (new_leads_per_month BETWEEN 0 AND 100000),
  lead_to_job_rate_bps integer NOT NULL CHECK (lead_to_job_rate_bps BETWEEN 0 AND 10000),
  missed_calls_per_month integer NOT NULL CHECK (missed_calls_per_month BETWEEN 0 AND 100000),
  quotes_per_month integer NOT NULL CHECK (quotes_per_month BETWEEN 0 AND 100000),
  quote_close_rate_bps integer NOT NULL CHECK (quote_close_rate_bps BETWEEN 0 AND 10000),
  past_contacts integer NOT NULL CHECK (past_contacts BETWEEN 0 AND 10000000),
  avg_job_revenue_cents bigint NOT NULL CHECK (avg_job_revenue_cents BETWEEN 0 AND 1000000000),
  locations integer NOT NULL CHECK (locations BETWEEN 1 AND 100),
  founder boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, deal_id) REFERENCES deals(tenant_id, id) ON DELETE RESTRICT,
  CHECK ((deal_id IS NULL) <> (prospect_id IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX agency_audit_inputs_deal_version ON agency_audit_inputs (tenant_id, deal_id, version) WHERE deal_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX agency_audit_inputs_prospect_version ON agency_audit_inputs (tenant_id, prospect_id, version) WHERE prospect_id IS NOT NULL;
--> statement-breakpoint
SELECT app_enable_tenant_rls('agency_audit_inputs'::regclass);
--> statement-breakpoint
REVOKE UPDATE, DELETE ON agency_audit_inputs FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE POLICY agency_audit_inputs_admin_insert ON agency_audit_inputs AS RESTRICTIVE FOR INSERT
  WITH CHECK (app_role() = 'admin' AND tenant_id = app_tenant_id());
--> statement-breakpoint
GRANT SELECT, DELETE ON agency_audit_inputs TO kynetic_rollup;
