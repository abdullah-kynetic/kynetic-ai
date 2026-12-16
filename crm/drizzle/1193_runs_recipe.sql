-- SPEC-4-S1-04: an n8n run knows which recipe and which settings version it used.
ALTER TABLE runs ADD COLUMN recipe_key text CHECK (recipe_key IS NULL OR char_length(recipe_key) <= 64);
--> statement-breakpoint
ALTER TABLE runs ADD COLUMN settings_version integer;
--> statement-breakpoint
-- A client token's request runs as kynetic_app, which has no UPDATE policy on runs. A report moves one
-- of the caller's own n8n runs forward through this function, and nothing else.
CREATE FUNCTION service_run_report(
  p_run uuid, p_status text, p_ended timestamptz, p_cost integer, p_error text,
  p_recipe text, p_settings_version integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE cur text;
BEGIN
  IF app_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'tenant required' USING ERRCODE = '42501';
  END IF;
  SELECT status INTO cur FROM runs
    WHERE id = p_run AND tenant_id = app_tenant_id() AND kind = 'n8n.execution' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Status only moves forward: running -> a terminal status. A terminal status can be repeated, never changed.
  IF cur <> 'running' AND cur <> p_status THEN
    RAISE EXCEPTION 'illegal_status_move' USING ERRCODE = 'P0001';
  END IF;
  UPDATE runs SET
    status = p_status,
    ended_at = CASE WHEN p_status = 'running' THEN ended_at ELSE coalesce(ended_at, p_ended, now()) END,
    cost_cents = greatest(cost_cents, coalesce(p_cost, 0)),
    error = coalesce(left(p_error, 500), error),
    recipe_key = coalesce(recipe_key, p_recipe),
    settings_version = coalesce(settings_version, p_settings_version)
  WHERE id = p_run;
  RETURN true;
END $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION service_run_report(uuid, text, timestamptz, integer, text, text, integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION service_run_report(uuid, text, timestamptz, integer, text, text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION service_run_report(uuid, text, timestamptz, integer, text, text, integer) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
-- n8n runs the portal opened but n8n never reported on: failed, no_report (SPEC-4-S1-04 section 6).
CREATE FUNCTION n8n_runs_mark_stale(p_minutes integer DEFAULT 15)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  UPDATE runs SET status = 'failed', error = 'no_report', ended_at = now()
  WHERE kind = 'n8n.execution' AND status = 'running'
    AND started_at < now() - make_interval(mins => p_minutes);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
ALTER FUNCTION n8n_runs_mark_stale(integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION n8n_runs_mark_stale(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION n8n_runs_mark_stale(integer) TO kynetic_worker;
