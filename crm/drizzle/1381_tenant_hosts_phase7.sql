-- SPEC-7-05 (T7-A): the Phase 7 columns on tenant_hosts, the custom-host lookup the routing layer needs,
-- the list of hosts due a DNS check for the hosts.sweep job, and the custom_domains module key.
ALTER TABLE tenant_hosts
  ADD COLUMN redirect_to_canonical boolean NOT NULL DEFAULT false,
  ADD COLUMN activated_at timestamptz,
  ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
-- The return type grows (redirect flag and tenant slug), so the function is dropped and made again.
DROP FUNCTION resolve_host(text);
--> statement-breakpoint
CREATE FUNCTION resolve_host(p_hostname text)
RETURNS TABLE (
  tenant_id uuid, status text, is_canonical boolean, canonical_hostname text,
  redirect_to_canonical boolean, tenant_slug text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT h.tenant_id, h.status, h.is_canonical,
         (SELECT c.hostname FROM tenant_hosts c
           WHERE c.tenant_id = h.tenant_id AND c.is_canonical AND c.status = 'active' LIMIT 1),
         h.redirect_to_canonical, t.slug
    FROM tenant_hosts h JOIN tenants t ON t.id = h.tenant_id
   WHERE h.hostname = lower(p_hostname) AND h.status = 'active'
     AND t.status NOT IN ('suspended', 'offboarded')
     AND app_role() IN ('system', 'public_booking') $$;
--> statement-breakpoint
ALTER FUNCTION resolve_host(text) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION resolve_host(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_host(text) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
-- hosts.sweep works across tenants, so it asks which hosts are due a check. System role only, ids only.
-- Waiting hosts: every 5 minutes for 72 hours, then daily for 14 more days. Live hosts: daily.
CREATE FUNCTION host_checks_due(p_limit integer DEFAULT 200)
RETURNS TABLE (host_id uuid, tenant_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT h.id, h.tenant_id FROM tenant_hosts h JOIN tenants t ON t.id = h.tenant_id
     WHERE t.status NOT IN ('suspended', 'offboarded')
       AND (
         (h.status IN ('pending_dns', 'cert_failed', 'dns_lost') AND (
            (h.status_changed_at > now() - interval '72 hours'
              AND (h.last_checked_at IS NULL OR h.last_checked_at < now() - interval '5 minutes'))
         OR (h.status_changed_at > now() - interval '17 days'
              AND (h.last_checked_at IS NULL OR h.last_checked_at < now() - interval '1 day'))))
         OR (h.status = 'active'
              AND (h.last_checked_at IS NULL OR h.last_checked_at < now() - interval '1 day')))
     ORDER BY h.last_checked_at NULLS FIRST
     LIMIT p_limit;
END $$;
--> statement-breakpoint
ALTER FUNCTION host_checks_due(integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION host_checks_due(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION host_checks_due(integer) TO kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE keys text;
BEGIN
  -- keep every key another phase has already added, and add ours
  SELECT string_agg(quote_literal(k), ',') INTO keys
  FROM (SELECT module_key AS k FROM module_catalog UNION SELECT 'custom_domains') s;
  ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
  EXECUTE 'ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (' || keys || '))';
END $$;
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('custom_domains', 'Custom domains', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
