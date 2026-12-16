-- SPEC-2-10: hostname to tenant mapping (column names match SPEC-7-05).
CREATE TABLE tenant_hosts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  hostname text NOT NULL CHECK (
    length(hostname) <= 253 AND
    hostname ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
  ),
  status text NOT NULL DEFAULT 'pending_dns'
    CHECK (status IN ('pending_dns','dns_verified','cert_pending','active','cert_failed','dns_lost','removed')),
  verify_token text NOT NULL DEFAULT encode(sha256((gen_random_uuid()::text || gen_random_uuid()::text)::bytea), 'hex'),
  purpose text NOT NULL DEFAULT 'public_pages' CHECK (purpose IN ('public_pages')),
  is_canonical boolean NOT NULL DEFAULT false,
  verified_at timestamptz,
  last_checked_at timestamptz,
  last_error_code text,
  removed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX tenant_hosts_hostname_uq ON tenant_hosts (hostname) WHERE status <> 'removed';
--> statement-breakpoint
CREATE UNIQUE INDEX tenant_hosts_canonical_uq ON tenant_hosts (tenant_id) WHERE is_canonical AND status <> 'removed';
--> statement-breakpoint
CREATE INDEX tenant_hosts_tenant_idx ON tenant_hosts (tenant_id, status);
--> statement-breakpoint
SELECT app_enable_tenant_rls('tenant_hosts'::regclass);
--> statement-breakpoint
GRANT SELECT ON tenant_hosts TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_host(p_hostname text)
RETURNS TABLE (tenant_id uuid, status text, is_canonical boolean, canonical_hostname text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT h.tenant_id, h.status, h.is_canonical,
         (SELECT c.hostname FROM tenant_hosts c WHERE c.tenant_id = h.tenant_id AND c.is_canonical AND c.status <> 'removed' LIMIT 1)
    FROM tenant_hosts h JOIN tenants t ON t.id = h.tenant_id
   WHERE h.hostname = lower(p_hostname) AND h.status = 'active'
     AND t.status NOT IN ('suspended', 'offboarded')
     AND app_role() IN ('system', 'public_booking') $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION host_allowed(p_hostname text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM tenant_hosts h JOIN tenants t ON t.id = h.tenant_id
     WHERE h.hostname = lower(p_hostname) AND h.status IN ('dns_verified','cert_pending','active')
       AND t.status NOT IN ('suspended', 'offboarded')
       AND app_role() IN ('system', 'public_booking')) $$;
--> statement-breakpoint
ALTER FUNCTION resolve_host(text) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION host_allowed(text) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION resolve_host(text), host_allowed(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_host(text), host_allowed(text) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
