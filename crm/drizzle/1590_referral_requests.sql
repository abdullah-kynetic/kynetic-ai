-- SPEC-RR-01 (S4-A4): referral requests. Adds the `referral_requests` module (default off), the per-tenant
-- settings, the chosen audience of happy past clients, and the requests. Sends are gated and flag-off.
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE keys text;
BEGIN
  -- keep every key another phase has already added, and add ours
  SELECT string_agg(quote_literal(k), ',') INTO keys
  FROM (SELECT module_key AS k FROM module_catalog UNION SELECT 'referral_requests') s;
  ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
  EXECUTE 'ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (' || keys || '))';
END $$;
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('referral_requests', 'Referral requests', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE referral_request_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  min_days_since_job integer NOT NULL DEFAULT 14 CHECK (min_days_since_job BETWEEN 0 AND 365),
  window_days integer NOT NULL DEFAULT 180 CHECK (window_days BETWEEN 30 AND 730),
  channel_preference text NOT NULL DEFAULT 'sms_then_email'
    CHECK (channel_preference IN ('sms_then_email','email_then_sms','sms','email')),
  message_template text CHECK (message_template IS NULL OR length(message_template) <= 400),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE referral_audience (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  contact_id uuid NOT NULL,
  marked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  marked_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  removed_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE UNIQUE INDEX referral_audience_one_live ON referral_audience (tenant_id, contact_id) WHERE removed_at IS NULL;
--> statement-breakpoint
CREATE TABLE referral_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  contact_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('sms','email')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','completed','cancelled')),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','api')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  send_after timestamptz,
  sent_at timestamptz,
  completed_at timestamptz,
  cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 120),
  consent_id uuid,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX referral_requests_tenant_idx ON referral_requests (tenant_id, requested_at DESC);
--> statement-breakpoint
CREATE INDEX referral_requests_contact_idx ON referral_requests (tenant_id, contact_id, requested_at DESC);
--> statement-breakpoint
ALTER TABLE client_referrals ADD COLUMN request_id uuid;
--> statement-breakpoint
ALTER TABLE client_referrals ADD CONSTRAINT client_referrals_request_fk
  FOREIGN KEY (tenant_id, request_id) REFERENCES referral_requests (tenant_id, id) ON DELETE SET NULL (request_id);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY[
  'referral_request_settings','referral_audience','referral_requests'
]::regclass[]) AS t;
--> statement-breakpoint
GRANT SELECT, DELETE ON referral_request_settings, referral_audience, referral_requests TO kynetic_rollup;
