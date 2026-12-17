-- T4-B2 (SPEC-COMP section 6). The hourly tools.health job works across tenants, so it first asks which
-- tenants have an active tool connection. Same pattern as approvals_expiring_tenants (1194): system role only.
CREATE FUNCTION tool_health_tenants()
RETURNS TABLE (tenant_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT DISTINCT c.tenant_id FROM client_tool_connections c WHERE c.status = 'active';
END $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION tool_health_tenants() OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON client_tool_connections TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION tool_health_tenants() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION tool_health_tenants() TO kynetic_worker;
