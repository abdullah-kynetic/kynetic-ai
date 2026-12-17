-- SPEC-7-10: scale and cost review (T7-B part 3). Nothing here runs by itself and nothing touches production
-- data: the load-test CLI writes one row per run on staging or a local database, and the cost report is
-- computed on read from rows that already exist.
--
-- scale_test_runs holds metrics about load-test runs and no client data, so it has no tenant_id (the
-- platform exception OQ-7-12). Only kynetic_rollup reads or writes it, through the functions below.
CREATE TABLE scale_test_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_at timestamptz NOT NULL DEFAULT now(),
  git_sha text NOT NULL CHECK (git_sha ~ '^[0-9a-f]{7,40}$' OR git_sha = 'unknown'),
  environment text NOT NULL CHECK (environment IN ('staging', 'local')),
  tenant_count integer NOT NULL CHECK (tenant_count BETWEEN 0 AND 1000),
  scenario text NOT NULL CHECK (scenario ~ '^[a-z_]{1,40}$'),
  duration_seconds integer NOT NULL CHECK (duration_seconds >= 0),
  results jsonb NOT NULL CHECK (jsonb_typeof(results) = 'object'),
  passed boolean NOT NULL,
  notes text CHECK (notes IS NULL OR char_length(notes) <= 2000)
);
--> statement-breakpoint
CREATE INDEX scale_test_runs_run_at_idx ON scale_test_runs (run_at DESC);
--> statement-breakpoint
ALTER TABLE scale_test_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE scale_test_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON scale_test_runs FROM PUBLIC, kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE POLICY scale_test_runs_platform_only ON scale_test_runs FOR ALL TO kynetic_rollup
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT ON scale_test_runs TO kynetic_rollup;
--> statement-breakpoint
-- A synthetic load-test tenant can be deleted without the offboarding steps a real client needs, through
-- the same delete job (the rehearsal in SPEC-7-10 section 12). The flag marks such a request.
ALTER TABLE tenant_deletion_requests ADD COLUMN synthetic boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE tenant_deletion_requests ALTER COLUMN requested_by DROP NOT NULL,
  ALTER COLUMN backup_run_id DROP NOT NULL, ALTER COLUMN export_ready_at DROP NOT NULL;
--> statement-breakpoint
-- A real client's request still needs the person, the backup and the export.
ALTER TABLE tenant_deletion_requests ADD CONSTRAINT tenant_deletion_requests_real_needs_evidence
  CHECK (synthetic OR (requested_by IS NOT NULL AND backup_run_id IS NOT NULL AND export_ready_at IS NOT NULL));
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
-- Records one run. Called by the CLI as the system role; never from a page.
CREATE FUNCTION platform_record_scale_run(
  p_git_sha text, p_environment text, p_tenant_count integer, p_scenario text, p_duration integer,
  p_results jsonb, p_passed boolean, p_notes text
) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM rollup_require_role('system');
  INSERT INTO scale_test_runs (git_sha, environment, tenant_count, scenario, duration_seconds, results, passed, notes)
    VALUES (p_git_sha, p_environment, p_tenant_count, p_scenario, p_duration, p_results, p_passed, p_notes)
    RETURNING id INTO v_id;
  RETURN v_id;
END $$;
--> statement-breakpoint
-- The last runs for the cost and scale screen.
CREATE FUNCTION platform_scale_runs(p_limit integer DEFAULT 10) RETURNS TABLE (
  id uuid, run_at timestamptz, git_sha text, environment text, tenant_count integer, scenario text,
  duration_seconds integer, results jsonb, passed boolean, notes text
)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va', 'system');
  RETURN QUERY SELECT r.id, r.run_at, r.git_sha, r.environment, r.tenant_count, r.scenario,
      r.duration_seconds, r.results, r.passed, r.notes
    FROM scale_test_runs r ORDER BY r.run_at DESC LIMIT least(greatest(coalesce(p_limit, 10), 1), 100);
END $$;
--> statement-breakpoint
-- Per-client cost for one month (SPEC-7-10 section 3). Costs, never prices. A cell whose source is missing
-- is NULL, never zero: no usage rows at all, a usage row marked cost_unknown, or no size snapshot that month.
CREATE FUNCTION platform_tenant_cost_month(p_month date) RETURNS TABLE (
  tenant_id uuid, tenant_name text, tenant_slug text, usage_days integer,
  call_count integer, call_seconds integer, call_cost_cents integer,
  sms_count integer, email_count integer, message_cost_cents integer,
  llm_cost_micros bigint, cost_unknown boolean, total_cost_cents integer, cap_cents integer,
  db_bytes bigint, storage_bytes bigint, snapshot_at timestamptz
)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va', 'system');
  IF p_month IS NULL OR extract(day FROM p_month) <> 1 THEN
    RAISE EXCEPTION 'month must be the first day' USING ERRCODE = '22023';
  END IF;
  PERFORM rollup_audit(NULL, 'platform.cost_read', 'usage_daily', to_char(p_month, 'YYYY-MM'), NULL,
    jsonb_build_object('month', to_char(p_month, 'YYYY-MM')));
  RETURN QUERY
    WITH u AS (
      SELECT d.tenant_id AS tid, count(*)::int AS days,
        sum(d.call_count)::int AS calls, sum(d.call_seconds)::int AS secs, sum(d.call_cost_cents)::int AS call_cents,
        sum(d.sms_count)::int AS sms, sum(d.email_count)::int AS emails, sum(d.message_cost_cents)::int AS msg_cents,
        sum(d.llm_cost_micros)::bigint AS llm, bool_or(d.cost_unknown) AS unknown
      FROM usage_daily d
      WHERE d.day >= p_month AND d.day < (p_month + interval '1 month')::date
      GROUP BY d.tenant_id
    ), s AS (
      SELECT DISTINCT ON (x.tenant_id) x.tenant_id AS tid, x.approx_bytes, x.storage_bytes, x.taken_at
      FROM tenant_size_snapshots x
      WHERE x.table_name = '_total' AND x.taken_at >= p_month AND x.taken_at < (p_month + interval '1 month')
      ORDER BY x.tenant_id, x.taken_at DESC
    )
    SELECT t.id, t.name, t.slug, coalesce(u.days, 0),
      u.calls, u.secs, CASE WHEN u.unknown THEN NULL ELSE u.call_cents END,
      u.sms, u.emails, CASE WHEN u.unknown THEN NULL ELSE u.msg_cents END,
      u.llm, coalesce(u.unknown, true),
      CASE WHEN u.tid IS NULL OR u.unknown THEN NULL
        ELSE (u.call_cents + u.msg_cents + ceil(u.llm / 10000.0))::int END,
      t.monthly_spend_cap_cents,
      s.approx_bytes, s.storage_bytes, s.taken_at
    FROM tenants t
    LEFT JOIN u ON u.tid = t.id
    LEFT JOIN s ON s.tid = t.id
    ORDER BY t.name, t.id;
END $$;
--> statement-breakpoint
-- Opens a delete request for a synthetic load-test tenant, skipping the offboarding steps a real client needs.
-- System role only (the CLI), and only for a tenant whose slug starts loadtest- and whose name ends
-- "(synthetic)". Protection still applies.
CREATE FUNCTION platform_open_synthetic_deletion(p_tenant uuid) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v tenants%ROWTYPE; v_id uuid;
BEGIN
  PERFORM rollup_require_role('system');
  SELECT * INTO v FROM tenants WHERE id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'client not found' USING ERRCODE = 'P0002'; END IF;
  IF v.slug NOT LIKE 'loadtest-%' OR v.name NOT LIKE '% (synthetic)' THEN
    RAISE EXCEPTION 'NOT_SYNTHETIC' USING ERRCODE = '55000';
  END IF;
  IF v.name = 'Kynetic Restoration (Demo)' OR v.name ILIKE '%AA Auto Body%' OR v.slug ILIKE 'aa-auto-body%'
     OR EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id = p_tenant AND m.module_key = 'shop_ops' AND m.enabled)
     OR EXISTS (SELECT 1 FROM agency_workspaces w WHERE w.tenant_id = p_tenant)
     OR EXISTS (SELECT 1 FROM demo_seed_records d WHERE d.tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'PROTECTED' USING ERRCODE = '55000';
  END IF;
  SELECT r.id INTO v_id FROM tenant_deletion_requests r
   WHERE r.tenant_id = p_tenant AND r.status IN ('requested', 'running');
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO tenant_deletion_requests (tenant_id, tenant_slug, tenant_name, requested_by, backup_run_id,
      export_ready_at, recordings_waiver_noted_at, recordings_waiver_note, synthetic)
    VALUES (p_tenant, v.slug, v.name, NULL, NULL, NULL, now(), 'Synthetic load-test data; no recordings.', true)
    RETURNING id INTO v_id;
  PERFORM rollup_audit(p_tenant, 'tenant.delete_requested', 'tenant', p_tenant::text, NULL,
    jsonb_build_object('requestId', v_id, 'synthetic', true));
  RETURN v_id;
END $$;
--> statement-breakpoint
-- The job's state read now also says whether the request is synthetic: a synthetic run is not stopped by
-- TENANT_DELETE_ENABLED, because it only ever deletes load-test data on staging or a local database.
DROP FUNCTION platform_delete_state(uuid);
--> statement-breakpoint
CREATE FUNCTION platform_delete_state(p_request uuid)
  RETURNS TABLE (tenant_id uuid, status text, step integer, synthetic boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('system');
  RETURN QUERY SELECT r.tenant_id, r.status, r.step, r.synthetic FROM tenant_deletion_requests r WHERE r.id = p_request;
END $$;
--> statement-breakpoint
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'platform_delete_state(uuid)',
    'platform_record_scale_run(text, text, integer, text, integer, jsonb, boolean, text)',
    'platform_scale_runs(integer)', 'platform_tenant_cost_month(date)', 'platform_open_synthetic_deletion(uuid)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO kynetic_rollup', f);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_scale_runs(integer), platform_tenant_cost_month(date) TO kynetic_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_record_scale_run(text, text, integer, text, integer, jsonb, boolean, text),
  platform_scale_runs(integer), platform_tenant_cost_month(date), platform_open_synthetic_deletion(uuid),
  platform_delete_state(uuid)
  TO kynetic_worker;
