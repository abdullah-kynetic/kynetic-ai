-- T1-B / O-1 screens: staff read of runs across tenants through SECURITY DEFINER functions
-- (runs RLS is tenant-only; withPlatform alone grants no tenant rows). Every call by a staff role.
CREATE FUNCTION admin_list_runs(
  p_status text, p_kind text, p_tenant uuid, p_search text, p_before timestamptz, p_limit integer
) RETURNS TABLE (
  id uuid, tenant_id uuid, tenant_name text, kind text, source text, status text,
  started_at timestamptz, ended_at timestamptz, correlation_id uuid, cost_cents integer,
  attempt integer, error text
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  RETURN QUERY
  SELECT r.id, r.tenant_id, coalesce(t.name, 'Platform'), r.kind, r.source, r.status,
    r.started_at, r.ended_at, r.correlation_id, r.cost_cents, r.attempt, r.error
  FROM runs r LEFT JOIN tenants t ON t.id = r.tenant_id
  WHERE (p_status IS NULL OR r.status = p_status)
    AND (p_kind IS NULL OR r.kind = p_kind)
    AND (p_tenant IS NULL OR r.tenant_id = p_tenant)
    AND (p_search IS NULL OR r.correlation_id::text = p_search OR r.external_ref = p_search OR r.id::text = p_search)
    AND (p_before IS NULL OR r.started_at < p_before)
  ORDER BY r.started_at DESC
  LIMIT least(greatest(coalesce(p_limit, 50), 1), 100);
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_get_run(p_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  SELECT jsonb_build_object(
    'run', to_jsonb(r) || jsonb_build_object('tenant_name', coalesce(t.name, 'Platform')),
    'steps', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.attempt, s.seq) FROM run_steps s WHERE s.run_id = r.id), '[]'::jsonb),
    'links', coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM run_links l WHERE l.run_id = r.id), '[]'::jsonb),
    'children', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'status', c.status) ORDER BY c.started_at)
       FROM runs c WHERE c.parent_run_id = r.id), '[]'::jsonb),
    'siblings', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'status', c.status) ORDER BY c.started_at)
       FROM runs c WHERE c.correlation_id = r.correlation_id AND c.id <> r.id), '[]'::jsonb)
  ) INTO result
  FROM runs r LEFT JOIN tenants t ON t.id = r.tenant_id WHERE r.id = p_id;
  RETURN result;
END $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_list_runs(text, text, uuid, text, timestamptz, integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_get_run(uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON runs, run_steps, run_links, tenants TO kynetic_rollup;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_list_runs(text, text, uuid, text, timestamptz, integer) TO kynetic_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_get_run(uuid) TO kynetic_app;
