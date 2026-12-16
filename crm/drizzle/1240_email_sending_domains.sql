-- SPEC-6-01: per-tenant sending domains (two streams) and sender identities. Additive.
CREATE TABLE email_sending_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  stream text NOT NULL CHECK (stream IN ('system','marketing')),
  domain text NOT NULL CHECK (domain = lower(domain)),
  resend_domain_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verifying','verified','failed','suspended')),
  records jsonb NOT NULL DEFAULT '[]'::jsonb,
  dmarc_policy text CHECK (dmarc_policy IN ('none','quarantine','reject')),
  last_checked_at timestamptz,
  verified_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain)
);
--> statement-breakpoint
CREATE UNIQUE INDEX email_sending_domains_tenant_stream_idx ON email_sending_domains (tenant_id, stream) WHERE status <> 'suspended';
--> statement-breakpoint
SELECT app_enable_tenant_rls('email_sending_domains'::regclass);
--> statement-breakpoint
REVOKE DELETE ON email_sending_domains FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE TABLE email_senders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  stream text NOT NULL CHECK (stream IN ('system','marketing')),
  domain_id uuid NOT NULL REFERENCES email_sending_domains(id) ON DELETE RESTRICT,
  from_name text NOT NULL,
  local_part text NOT NULL CHECK (local_part ~ '^[a-z0-9._-]{1,64}$'),
  reply_to text,
  is_default boolean NOT NULL DEFAULT true,
  business_address text,
  CHECK (stream <> 'marketing' OR business_address IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX email_senders_tenant_idx ON email_senders (tenant_id, stream);
--> statement-breakpoint
SELECT app_enable_tenant_rls('email_senders'::regclass);
--> statement-breakpoint
REVOKE DELETE ON email_senders FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
-- The platform plan limit counts every tenant's domains. The runtime roles cannot read across tenants,
-- so one SECURITY DEFINER function, owned by the roll-up role, returns the single count and nothing else.
GRANT SELECT (status) ON email_sending_domains TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION email_domain_count() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(*)::int FROM email_sending_domains WHERE status <> 'suspended' $$;
--> statement-breakpoint
ALTER FUNCTION email_domain_count() OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION email_domain_count() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION email_domain_count() TO kynetic_worker, kynetic_app;
