-- SPEC-PR-12 (S1-12): the assumptions behind the value formula. DN-19 is open, so every number is an
-- editable draft. The defaults below are the only place these numbers live; code never holds them.
-- Rates are basis points; typical_* is the typical remodeler the anchor prices are set against.
CREATE TABLE pricing_value_assumptions (
 tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
 key text NOT NULL CHECK(key ~ '^[a-z][a-z0-9_]{1,59}$'),
 value integer NOT NULL CHECK(value >= 0),
 updated_by uuid REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,key)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['pricing_value_assumptions']::regclass[]) t;
--> statement-breakpoint
GRANT SELECT, DELETE ON pricing_value_assumptions TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION pricing_value_seed(p_tenant uuid) RETURNS void LANGUAGE sql AS $$
 INSERT INTO pricing_value_assumptions(tenant_id,key,value)
 SELECT p_tenant, k, v FROM (VALUES
  ('speed_to_lead_uplift_bps',800),
  ('missed_call_recovery_bps',2000),
  ('quote_followup_recovery_bps',400),
  ('reactivation_rate_bps',39),
  ('review_requests_uplift_bps',300),
  ('scenario_expected_bps',15000),
  ('scenario_optimistic_bps',20000),
  ('typical_new_leads',30),
  ('typical_lead_to_job_bps',2500),
  ('typical_missed_calls',12),
  ('typical_quotes',10),
  ('typical_quote_close_bps',3500),
  ('typical_past_contacts',800),
  ('typical_avg_job_cents',2500000)
 ) AS d(k,v)
 ON CONFLICT (tenant_id,key) DO NOTHING
$$;
