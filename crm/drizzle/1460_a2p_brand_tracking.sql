-- SPEC-1-21: per-client A2P 10DLC status tracking. The registration itself is done by Abdullah in Twilio;
-- this table only records where the brand and the campaign stand, with dates and a reason when rejected.
-- It makes no provider call and never opens the SMS gate (the gate reads phone_numbers.a2p_status).
CREATE TABLE a2p_brand_tracking (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  brand_status text NOT NULL DEFAULT 'not_started'
    CHECK (brand_status IN ('not_started','submitted','approved','rejected')),
  brand_submitted_at timestamptz,
  brand_decided_at timestamptz,
  brand_reason text CHECK (brand_reason IS NULL OR length(btrim(brand_reason)) BETWEEN 5 AND 500),
  campaign_status text NOT NULL DEFAULT 'not_started'
    CHECK (campaign_status IN ('not_started','submitted','approved','rejected')),
  campaign_submitted_at timestamptz,
  campaign_decided_at timestamptz,
  campaign_reason text CHECK (campaign_reason IS NULL OR length(btrim(campaign_reason)) BETWEEN 5 AND 500),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (campaign_status NOT IN ('submitted','approved') OR brand_status = 'approved')
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('a2p_brand_tracking'::regclass);
--> statement-breakpoint
REVOKE DELETE ON a2p_brand_tracking FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
-- Owners and staff can read their own row; only a Kynetic admin working inside the business can change it.
CREATE POLICY a2p_brand_tracking_admin_insert ON a2p_brand_tracking AS RESTRICTIVE FOR INSERT
  WITH CHECK (app_role() = 'admin' AND tenant_id = app_tenant_id());
--> statement-breakpoint
CREATE POLICY a2p_brand_tracking_admin_update ON a2p_brand_tracking AS RESTRICTIVE FOR UPDATE
  USING (app_role() = 'admin' AND tenant_id = app_tenant_id())
  WITH CHECK (app_role() = 'admin' AND tenant_id = app_tenant_id());
--> statement-breakpoint
-- Client deletion (SPEC-7-08) removes every tenant table's rows as kynetic_rollup.
GRANT SELECT, DELETE ON a2p_brand_tracking TO kynetic_rollup;
