-- T1-C / SPEC-O1: correlation id on webhook_events; retention and reaper functions.
-- messages.run_id and calls.run_id are deferred (messaging tables belong to T1-A); see BUILD-NOTES.
ALTER TABLE webhook_events ADD COLUMN correlation_id uuid;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
GRANT SELECT, UPDATE, DELETE ON runs TO kynetic_rollup;
--> statement-breakpoint
GRANT SELECT, UPDATE, DELETE ON run_steps TO kynetic_rollup;
--> statement-breakpoint
GRANT SELECT, DELETE ON run_links TO kynetic_rollup;
--> statement-breakpoint
-- Nulls step payloads older than p_days (failed runs keep p_failed_days) and deletes whole runs older
-- than p_months. System role only. Headers, status, timing and cost are kept until the month cutoff.
CREATE FUNCTION runs_retention(p_days integer DEFAULT 30, p_failed_days integer DEFAULT 90, p_months integer DEFAULT 13)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  UPDATE run_steps s SET input = NULL, output = NULL, payload_dropped_at = now()
  FROM runs r
  WHERE r.id = s.run_id AND s.payload_dropped_at IS NULL
    AND (s.input IS NOT NULL OR s.output IS NOT NULL)
    AND s.started_at < now() - make_interval(days => CASE WHEN r.status = 'failed' THEN p_failed_days ELSE p_days END);
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM run_links WHERE run_id IN (SELECT id FROM runs WHERE started_at < now() - make_interval(months => p_months));
  DELETE FROM run_steps WHERE run_id IN (SELECT id FROM runs WHERE started_at < now() - make_interval(months => p_months));
  DELETE FROM runs WHERE started_at < now() - make_interval(months => p_months)
    AND NOT EXISTS (SELECT 1 FROM runs c WHERE c.parent_run_id = runs.id);
  RETURN n;
END $$;
--> statement-breakpoint
-- Closes runs stuck in running for more than p_minutes as failed: abandoned.
CREATE FUNCTION runs_reap(p_minutes integer DEFAULT 15)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  UPDATE runs SET status = 'failed', error = 'abandoned', ended_at = now()
  WHERE status = 'running' AND started_at < now() - make_interval(mins => p_minutes);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
ALTER FUNCTION runs_retention(integer, integer, integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION runs_reap(integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION runs_retention(integer, integer, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION runs_reap(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION runs_retention(integer, integer, integer) TO kynetic_worker;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION runs_reap(integer) TO kynetic_worker;
