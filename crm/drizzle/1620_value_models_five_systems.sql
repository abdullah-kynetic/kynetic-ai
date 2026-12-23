-- SPEC-PR-12 (S4-C1): value-model assumptions for full SEO, AI receptionist, estimate reminders, referral
-- requests and the quote calculator. DN-19 is open, so every number is an editable draft setting row.
-- The seed function keeps ON CONFLICT DO NOTHING, so existing tenants gain only the new keys on next read.
CREATE OR REPLACE FUNCTION pricing_value_seed(p_tenant uuid) RETURNS void LANGUAGE sql AS $$
 INSERT INTO pricing_value_assumptions(tenant_id,key,value)
 SELECT p_tenant, k, v FROM (VALUES
  ('speed_to_lead_uplift_bps',800),
  ('missed_call_recovery_bps',2000),
  ('quote_followup_recovery_bps',400),
  ('reactivation_rate_bps',39),
  ('review_requests_uplift_bps',300),
  ('seo_lead_uplift_bps',800),
  ('seo_effective_months',3),
  ('ai_receptionist_recovery_bps',3000),
  ('estimate_noshow_rate_bps',1500),
  ('estimate_reminder_cut_bps',3000),
  ('referral_request_uplift_bps',400),
  ('quote_calculator_lead_uplift_bps',500),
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
