-- SPEC-1-03: A2P 10DLC registration state. The full EIN is never a column (tenant_secrets only).
CREATE TABLE a2p_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  subaccount_id uuid NOT NULL REFERENCES tenant_sms_accounts(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started','submitted','pending','approved','rejected','suspended')),
  business_legal_name text,
  ein_last4 text CHECK (ein_last4 IS NULL OR ein_last4 ~ '^[0-9]{4}$'),
  business_address jsonb,
  website text,
  contact_name text,
  contact_email text,
  use_case text,
  sample_messages jsonb,
  opt_in_description text,
  opt_in_proof_url text,
  profile_sid text,
  brand_sid text,
  campaign_sid text,
  messaging_service_sid text,
  rejection_code text,
  rejection_reason text,
  submitted_at timestamptz,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  attempt integer NOT NULL DEFAULT 1 CHECK (attempt >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX a2p_registrations_one_live ON a2p_registrations (tenant_id)
  WHERE status NOT IN ('rejected','suspended');
--> statement-breakpoint
SELECT app_enable_tenant_rls('a2p_registrations'::regclass);
--> statement-breakpoint
UPDATE phone_numbers SET a2p_status = 'not_registered'
  WHERE a2p_status NOT IN ('not_registered','submitted','pending','approved','rejected','suspended');
--> statement-breakpoint
ALTER TABLE phone_numbers ADD CONSTRAINT phone_numbers_a2p_status_check
  CHECK (a2p_status IN ('not_registered','submitted','pending','approved','rejected','suspended'));
