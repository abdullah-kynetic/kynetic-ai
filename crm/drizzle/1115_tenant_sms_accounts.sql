-- SPEC-1-01: one Twilio subaccount per tenant. The auth token lives only in tenant_secrets.
CREATE TABLE tenant_sms_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE RESTRICT,
  provider text NOT NULL DEFAULT 'twilio' CHECK (provider = 'twilio'),
  account_sid text UNIQUE CHECK (account_sid IS NULL OR account_sid ~ '^AC[0-9a-f]{32}$'),
  status text NOT NULL DEFAULT 'not_created'
    CHECK (status IN ('not_created','creating','active','suspended','closed','failed')),
  friendly_name text NOT NULL,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
--> statement-breakpoint
CREATE INDEX tenant_sms_accounts_status_idx ON tenant_sms_accounts (status) WHERE status IN ('creating','failed');
--> statement-breakpoint
SELECT app_enable_tenant_rls('tenant_sms_accounts'::regclass);
--> statement-breakpoint
-- The web role has no access to this table (it holds the sid). Staff and worker code read it.
REVOKE ALL ON tenant_sms_accounts FROM kynetic_app;
