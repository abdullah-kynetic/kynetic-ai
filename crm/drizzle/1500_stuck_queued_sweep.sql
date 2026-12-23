-- KI-056 (S3-11): the stuck-queued sweep works across tenants, so it first asks which tenants have a
-- sequence email row left `queued` since before the cutoff. Ids only; system role only.
CREATE FUNCTION stuck_queued_step_tenants(p_cutoff timestamptz)
RETURNS TABLE (tenant_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT DISTINCT m.tenant_id FROM messages m
    WHERE m.status = 'queued' AND m.automation_run_id IS NOT NULL
      AND m.automation_step_key IS NOT NULL AND m.created_at < p_cutoff;
END $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION stuck_queued_step_tenants(timestamptz) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON messages TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION stuck_queued_step_tenants(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stuck_queued_step_tenants(timestamptz) TO kynetic_worker;
