-- SPEC-1-06 (reply templates), SPEC-1-11 (caps). One row per tenant, shared by later specs.
CREATE TABLE tenant_messaging_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  stop_reply text,
  help_reply text,
  start_reply text,
  treat_clear_refusal_as_opt_out boolean NOT NULL DEFAULT false,
  monthly_sms_cap_cents integer CHECK (monthly_sms_cap_cents IS NULL OR monthly_sms_cap_cents >= 0),
  number_rent_cap_cents integer CHECK (number_rent_cap_cents IS NULL OR number_rent_cap_cents >= 0),
  cap_warning_sent_month date,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('tenant_messaging_settings'::regclass);
--> statement-breakpoint
-- Clients cannot raise their own caps or edit templates through the web role.
REVOKE INSERT, UPDATE, DELETE ON tenant_messaging_settings FROM kynetic_app;
