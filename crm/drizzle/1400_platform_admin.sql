-- SPEC-7-08 (T7-B part 1): platform admin. The size snapshot table, the deletion certificate table (used by
-- part 2), tenants.legal_hold_at (OQ-7-10), the prior status kept while a client is suspended, and the
-- staff-only read functions for the health panel and the DB size per client report. Both new tables are
-- platform data about one tenant: RLS on and forced with no policy, so no tenant context reads or writes
-- them. Writes go through SECURITY DEFINER functions only.
ALTER TABLE tenants
  ADD COLUMN legal_hold_at timestamptz,
  ADD COLUMN suspended_prior_status text
    CHECK (suspended_prior_status IS NULL OR suspended_prior_status IN ('onboarding', 'active'));
--> statement-breakpoint
COMMENT ON COLUMN tenants.legal_hold_at IS
  'SPEC-7-08 section 13. Set while a legal hold applies; tenant deletion is refused while it is set.';
--> statement-breakpoint
COMMENT ON COLUMN tenants.suspended_prior_status IS
  'SPEC-7-08 A6. The status before platform suspend, restored by resume. NULL when not suspended that way.';
--> statement-breakpoint
CREATE TABLE tenant_size_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  taken_at timestamptz NOT NULL DEFAULT now(),
  table_name text NOT NULL CHECK (char_length(table_name) BETWEEN 1 AND 63),
  row_count bigint NOT NULL CHECK (row_count >= 0),
  approx_bytes bigint NOT NULL CHECK (approx_bytes >= 0),
  storage_bytes bigint CHECK (storage_bytes IS NULL OR storage_bytes >= 0),
  method text NOT NULL DEFAULT 'column_size_sum',
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (storage_bytes IS NULL OR table_name = '_total'),
  UNIQUE (tenant_id, taken_at, table_name)
);
--> statement-breakpoint
CREATE INDEX tenant_size_snapshots_tenant_idx ON tenant_size_snapshots (tenant_id, taken_at DESC);
--> statement-breakpoint
ALTER TABLE tenant_size_snapshots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenant_size_snapshots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON tenant_size_snapshots FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON tenant_size_snapshots TO kynetic_rollup;
--> statement-breakpoint
-- Staff-only platform data: the app and worker roles have no grant at all. This policy names the
-- one role that reads it (kynetic_rollup also bypasses RLS) so the table is never left policy-less.
CREATE POLICY tenant_size_snapshots_platform_only ON tenant_size_snapshots FOR ALL TO kynetic_rollup USING (true) WITH CHECK (true);
--> statement-breakpoint
--> statement-breakpoint
-- No foreign key on tenant_id: the row outlives the tenant and is its deletion certificate.
CREATE TABLE tenant_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  tenant_slug text NOT NULL,
  tenant_name text NOT NULL,
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  backup_run_id uuid NOT NULL,
  export_ready_at timestamptz NOT NULL,
  recordings_waiver_noted_at timestamptz NOT NULL,
  recordings_waiver_note text NOT NULL CHECK (char_length(btrim(recordings_waiver_note)) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'running', 'done', 'failed', 'cancelled')),
  finished_at timestamptz,
  row_counts jsonb,
  error_code text,
  step integer NOT NULL DEFAULT 0 CHECK (step >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX tenant_deletion_requests_open_idx ON tenant_deletion_requests (tenant_id)
  WHERE status IN ('requested', 'running');
--> statement-breakpoint
ALTER TABLE tenant_deletion_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenant_deletion_requests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON tenant_deletion_requests FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON tenant_deletion_requests TO kynetic_rollup;
--> statement-breakpoint
-- Staff-only platform data: the app and worker roles have no grant at all. This policy names the
-- one role that reads it (kynetic_rollup also bypasses RLS) so the table is never left policy-less.
CREATE POLICY tenant_deletion_requests_platform_only ON tenant_deletion_requests FOR ALL TO kynetic_rollup USING (true) WITH CHECK (true);
--> statement-breakpoint
--> statement-breakpoint
GRANT SELECT ON webhook_events, backup_runs, tenant_hosts, tenants, tenant_modules TO kynetic_rollup;
--> statement-breakpoint
GRANT UPDATE (status, suspended_prior_status, updated_at) ON tenants TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
-- Health panel signals per tenant: lifecycle dates, kill switch, hosts, failed webhooks, last snapshot.
-- Counts, dates and ids only; no contact data. Admin and VA (read-only staff).
CREATE FUNCTION platform_tenant_signals()
RETURNS TABLE (
  tenant_id uuid, offboarded_at timestamptz, deletion_due_on date, legal_hold_at timestamptz,
  kill_switch boolean, hosts_total integer, hosts_problem integer, failed_webhooks_24h integer,
  snapshot_at timestamptz, snapshot_rows bigint, snapshot_bytes bigint, storage_bytes bigint
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  RETURN QUERY
    SELECT t.id, t.offboarded_at, t.deletion_due_on, t.legal_hold_at,
      coalesce((SELECT (m.config->>'outbound_kill_switch')::boolean FROM tenant_modules m
                 WHERE m.tenant_id = t.id AND m.module_key = 'platform'), false),
      (SELECT count(*)::int FROM tenant_hosts h WHERE h.tenant_id = t.id),
      (SELECT count(*)::int FROM tenant_hosts h WHERE h.tenant_id = t.id AND h.status IN ('cert_failed', 'dns_lost')),
      (SELECT count(*)::int FROM webhook_events w WHERE w.tenant_id = t.id AND w.processed_at IS NULL
          AND w.last_error IS NOT NULL AND w.received_at > now() - interval '24 hours'),
      s.taken_at, s.row_count, s.approx_bytes, s.storage_bytes
    FROM tenants t
    LEFT JOIN LATERAL (
      SELECT x.taken_at, x.row_count, x.approx_bytes, x.storage_bytes FROM tenant_size_snapshots x
       WHERE x.tenant_id = t.id AND x.table_name = '_total' ORDER BY x.taken_at DESC LIMIT 1
    ) s ON true
    ORDER BY t.name;
END $$;
--> statement-breakpoint
ALTER FUNCTION platform_tenant_signals() OWNER TO kynetic_rollup;
--> statement-breakpoint
-- One client's custom domains for the detail page: host name, status and canonical flag only.
CREATE FUNCTION platform_tenant_hosts(p_tenant uuid)
RETURNS TABLE (hostname text, status text, is_canonical boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  RETURN QUERY SELECT h.hostname::text, h.status, h.is_canonical FROM tenant_hosts h
    WHERE h.tenant_id = p_tenant AND h.status <> 'removed' ORDER BY h.is_canonical DESC, h.hostname;
END $$;
--> statement-breakpoint
ALTER FUNCTION platform_tenant_hosts(uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
-- The DB size per client report: every table row of each tenant's latest snapshot on or before p_as_of.
CREATE FUNCTION platform_storage_report(p_as_of date DEFAULT NULL)
RETURNS TABLE (
  tenant_id uuid, tenant_name text, tenant_slug text, taken_at timestamptz, table_name text,
  row_count bigint, approx_bytes bigint, storage_bytes bigint
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  RETURN QUERY
    WITH latest AS (
      SELECT x.tenant_id, max(x.taken_at) AS taken_at FROM tenant_size_snapshots x
       WHERE p_as_of IS NULL OR x.taken_at < (p_as_of + 1)::timestamp AT TIME ZONE 'UTC'
       GROUP BY x.tenant_id
    )
    SELECT s.tenant_id, t.name, t.slug, s.taken_at, s.table_name, s.row_count, s.approx_bytes, s.storage_bytes
      FROM latest l
      JOIN tenant_size_snapshots s ON s.tenant_id = l.tenant_id AND s.taken_at = l.taken_at
      JOIN tenants t ON t.id = s.tenant_id
     ORDER BY t.name, (s.table_name = '_total') DESC, s.approx_bytes DESC, s.table_name;
END $$;
--> statement-breakpoint
ALTER FUNCTION platform_storage_report(date) OWNER TO kynetic_rollup;
--> statement-breakpoint
-- Written by the platform.size_snapshot job (system role). One set of rows per tenant and UTC day: a
-- second run on the same day replaces the first (SPEC-7-08 A5). p_rows: [{table, rows, bytes}].
CREATE FUNCTION platform_record_size_snapshot(p_tenant uuid, p_day date, p_rows jsonb, p_storage_bytes bigint)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_at timestamptz := p_day::timestamp AT TIME ZONE 'UTC';
  v_n integer;
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant) THEN
    RAISE EXCEPTION 'tenant not found' USING ERRCODE = 'P0002';
  END IF;
  DELETE FROM tenant_size_snapshots WHERE tenant_id = p_tenant AND taken_at = v_at;
  INSERT INTO tenant_size_snapshots (tenant_id, taken_at, table_name, row_count, approx_bytes)
    SELECT p_tenant, v_at, r->>'table', (r->>'rows')::bigint, (r->>'bytes')::bigint
      FROM jsonb_array_elements(p_rows) r
     WHERE r->>'table' <> '_total';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  INSERT INTO tenant_size_snapshots (tenant_id, taken_at, table_name, row_count, approx_bytes, storage_bytes)
    SELECT p_tenant, v_at, '_total', coalesce(sum((r->>'rows')::bigint), 0), coalesce(sum((r->>'bytes')::bigint), 0),
           p_storage_bytes
      FROM jsonb_array_elements(p_rows) r WHERE r->>'table' <> '_total';
  RETURN v_n;
END $$;
--> statement-breakpoint
ALTER FUNCTION platform_record_size_snapshot(uuid, date, jsonb, bigint) OWNER TO kynetic_rollup;
--> statement-breakpoint
-- Every tenant the nightly size job measures, offboarded ones included until they are deleted. System only.
CREATE FUNCTION platform_snapshot_tenants() RETURNS TABLE (tenant_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT t.id FROM tenants t ORDER BY t.id;
END $$;
--> statement-breakpoint
ALTER FUNCTION platform_snapshot_tenants() OWNER TO kynetic_rollup;
--> statement-breakpoint
-- When the newest snapshot row was written, for the size_snapshot_stale monitoring rule. System only.
CREATE FUNCTION platform_last_snapshot_at() RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT max(recorded_at) FROM tenant_size_snapshots);
END $$;
--> statement-breakpoint
ALTER FUNCTION platform_last_snapshot_at() OWNER TO kynetic_rollup;
--> statement-breakpoint
-- Suspend or resume one client after the typed slug matches. Admin only. Repeating either returns the
-- current status and changes nothing. Resume restores the status saved at suspend (SPEC-7-08 A6).
CREATE FUNCTION platform_set_suspended(p_tenant uuid, p_slug text, p_suspend boolean)
RETURNS TABLE (status text, changed boolean) LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_status text;
  v_slug text;
  v_prior text;
  v_next text;
BEGIN
  PERFORM rollup_require_role('admin');
  IF app_read_only() THEN
    RAISE EXCEPTION 'insufficient privilege' USING ERRCODE = '42501';
  END IF;
  SELECT t.status, t.slug, t.suspended_prior_status INTO v_status, v_slug, v_prior
    FROM tenants t WHERE t.id = p_tenant FOR UPDATE;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'tenant not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_slug IS DISTINCT FROM btrim(p_slug) THEN
    RAISE EXCEPTION 'slug does not match' USING ERRCODE = '22023';
  END IF;
  IF v_status = 'offboarded' THEN
    RAISE EXCEPTION 'client is offboarded' USING ERRCODE = '22023';
  END IF;
  IF p_suspend THEN
    IF v_status = 'suspended' THEN
      RETURN QUERY SELECT v_status, false;
      RETURN;
    END IF;
    v_next := 'suspended';
    UPDATE tenants SET status = v_next, suspended_prior_status = v_status, updated_at = now() WHERE id = p_tenant;
  ELSE
    IF v_status <> 'suspended' THEN
      RETURN QUERY SELECT v_status, false;
      RETURN;
    END IF;
    v_next := coalesce(v_prior, 'active');
    UPDATE tenants SET status = v_next, suspended_prior_status = NULL, updated_at = now() WHERE id = p_tenant;
  END IF;
  PERFORM rollup_audit(p_tenant, CASE WHEN p_suspend THEN 'tenant.suspended' ELSE 'tenant.resumed' END,
    'tenant', p_tenant::text, jsonb_build_object('status', v_status), jsonb_build_object('status', v_next));
  RETURN QUERY SELECT v_next, true;
END $$;
--> statement-breakpoint
ALTER FUNCTION platform_set_suspended(uuid, text, boolean) OWNER TO kynetic_rollup;
--> statement-breakpoint
-- Audit row for a platform report export (no tenant; ids and counts only).
CREATE FUNCTION platform_audit_export(p_action text, p_rows integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  IF p_action NOT IN ('platform.storage_export', 'platform.cost_export') THEN
    RAISE EXCEPTION 'unknown export' USING ERRCODE = '22023';
  END IF;
  PERFORM rollup_audit(NULL, p_action, 'platform_report', NULL, NULL, jsonb_build_object('rows', p_rows));
END $$;
--> statement-breakpoint
ALTER FUNCTION platform_audit_export(text, integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION platform_tenant_signals(), platform_storage_report(date), platform_tenant_hosts(uuid),
  platform_record_size_snapshot(uuid, date, jsonb, bigint), platform_set_suspended(uuid, text, boolean),
  platform_audit_export(text, integer), platform_snapshot_tenants(), platform_last_snapshot_at() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_tenant_signals(), platform_storage_report(date), platform_tenant_hosts(uuid),
  platform_set_suspended(uuid, text, boolean), platform_audit_export(text, integer) TO kynetic_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_record_size_snapshot(uuid, date, jsonb, bigint), platform_snapshot_tenants(),
  platform_last_snapshot_at() TO kynetic_worker;
