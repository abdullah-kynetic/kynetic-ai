-- SPEC-7-08 sections 5 and 7: guarded, flagged, resumable tenant deletion (T7-B part 2).
-- Nothing here deletes anything by itself. A request needs an admin, every pre-condition, the typed slug,
-- the typed phrase and TENANT_DELETE_ENABLED (checked by the server); the job then deletes one table per
-- step, so a crash resumes at the next step (A11). The request row outlives the tenant as its certificate.
--
-- Append-only and frozen-row triggers still refuse every DELETE, except one made by kynetic_rollup inside
-- platform_delete_step while app.tenant_delete names that row's tenant. Only that function sets it.
CREATE FUNCTION platform_purge_allows(p_tenant uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT current_user = 'kynetic_rollup'
     AND p_tenant IS NOT NULL
     AND coalesce(current_setting('app.tenant_delete', true), '') = p_tenant::text
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ledger_block_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'ledger rows are append-only' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION money_block_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION '% rows are append-only', TG_TABLE_NAME USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION consent_wordings_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'consent_wordings are append only' USING ERRCODE = 'integrity_constraint_violation';
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION form_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'form_versions: published version % is immutable', OLD.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION survey_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'survey_template_versions: published version % is immutable', OLD.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION landing_versions_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'landing_page_versions: published version % cannot be deleted', OLD.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION quote_lines_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  IF TG_OP = 'DELETE' AND platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
  SELECT status INTO s FROM quotes
   WHERE tenant_id = coalesce(NEW.tenant_id, OLD.tenant_id) AND id = coalesce(NEW.quote_id, OLD.quote_id);
  IF s IS NOT NULL AND s <> 'draft' THEN
    RAISE EXCEPTION 'a sent quote cannot be edited; void and reissue it' USING ERRCODE = '55000';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION invoice_lines_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  IF TG_OP = 'DELETE' AND platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
  SELECT status INTO s FROM invoices
   WHERE tenant_id = coalesce(NEW.tenant_id, OLD.tenant_id) AND id = coalesce(NEW.invoice_id, OLD.invoice_id);
  IF s IS NOT NULL AND s <> 'draft' THEN
    RAISE EXCEPTION 'an issued invoice cannot be edited' USING ERRCODE = '55000';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION rebill_lines_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status text;
BEGIN
  IF TG_OP = 'DELETE' AND platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
  SELECT status INTO v_status FROM rebill_runs WHERE id = COALESCE(NEW.run_id, OLD.run_id);
  IF v_status IS NOT NULL AND v_status <> 'preview' THEN
    RAISE EXCEPTION 'rebill run is frozen' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION rebill_runs_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF platform_purge_allows(OLD.tenant_id) THEN RETURN OLD; END IF;
    IF OLD.status NOT IN ('preview','skipped') THEN
      RAISE EXCEPTION 'rebill run is frozen' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status IN ('approved','invoiced','void') THEN
    IF NEW.total_minor <> OLD.total_minor OR NEW.cost_total_minor <> OLD.cost_total_minor
       OR NEW.period <> OLD.period OR NEW.tenant_id <> OLD.tenant_id
       OR NEW.has_unknown_cost <> OLD.has_unknown_cost
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR (OLD.status = 'approved' AND NEW.status NOT IN ('approved','invoiced','void'))
       OR (OLD.status = 'invoiced' AND NEW.status NOT IN ('invoiced','void'))
       OR (OLD.status = 'void' AND NEW.status <> 'void') THEN
      RAISE EXCEPTION 'rebill run is frozen' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Tables with a tenant_id that a deletion keeps on purpose (A9). audit_log is append-only evidence of
-- what staff did and has no foreign key; tenant_deletion_requests is the deletion certificate.
CREATE FUNCTION platform_delete_keep_list() RETURNS text[]
  LANGUAGE sql IMMUTABLE AS $$ SELECT ARRAY['audit_log', 'tenant_deletion_requests']::text[] $$;
--> statement-breakpoint
-- The kynetic_rollup role deletes, so it needs SELECT and DELETE on every table it deletes from. A new
-- tenant table without these grants fails SPEC-7-08-A9.
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
       AND c.relname <> ALL (platform_delete_keep_list())
  LOOP
    EXECUTE format('GRANT SELECT, DELETE ON %I TO kynetic_rollup', t);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT DELETE ON tenants TO kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON tenant_exports, agency_workspaces, demo_seed_records TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
-- Every tenant table outside the keep-list, children before the tables they reference. Computed from the
-- schema each time, so a new table is never silently skipped (A9). Tables that point at each other (forms
-- and their published version, invoices and payment milestones) share one position and are deleted
-- together in one statement, so the foreign key checks at the end of that statement see both gone.
CREATE FUNCTION platform_delete_order() RETURNS TABLE (pos integer, table_name text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE remaining text[]; picked text[]; n integer := 0; t text;
BEGIN
  SELECT coalesce(array_agg(c.relname::text ORDER BY c.relname), '{}') INTO remaining
    FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
     AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
     AND c.relname <> ALL (platform_delete_keep_list());
  WHILE cardinality(remaining) > 0 LOOP
    -- Tables no other remaining table points at: each gets its own step.
    SELECT array_agg(r ORDER BY r) INTO picked FROM unnest(remaining) AS r
     WHERE NOT EXISTS (
       SELECT 1 FROM pg_constraint k JOIN pg_class child ON child.oid = k.conrelid
        WHERE k.contype = 'f' AND k.confrelid = format('public.%I', r)::regclass
          AND child.relname::text = ANY (remaining) AND child.relname::text <> r);
    IF picked IS NOT NULL THEN
      FOREACH t IN ARRAY picked LOOP
        n := n + 1; pos := n; table_name := t; RETURN NEXT;
      END LOOP;
    ELSE
      -- Only cycles are left: take the smallest group of tables that all reach each other and that no
      -- table outside the group points at, and delete that group in one step.
      WITH RECURSIVE e AS (
        SELECT DISTINCT ch.relname::text AS child, pa.relname::text AS parent
          FROM pg_constraint k JOIN pg_class ch ON ch.oid = k.conrelid JOIN pg_class pa ON pa.oid = k.confrelid
         WHERE k.contype = 'f' AND ch.oid <> pa.oid
           AND ch.relname::text = ANY (remaining) AND pa.relname::text = ANY (remaining)
      ), reach (src, dst) AS (
        SELECT e.child, e.parent FROM e
        UNION
        SELECT rc.src, e.parent FROM reach rc JOIN e ON e.child = rc.dst
      ), groups AS (
        SELECT DISTINCT (
          SELECT array_agg(m ORDER BY m) FROM (
            SELECT x AS m
            UNION
            SELECT r1.dst FROM reach r1
             WHERE r1.src = x AND EXISTS (SELECT 1 FROM reach r2 WHERE r2.src = r1.dst AND r2.dst = x)
          ) s
        ) AS members
        FROM unnest(remaining) AS x
      )
      SELECT g.members INTO picked FROM groups g
       WHERE cardinality(g.members) > 1
         AND NOT EXISTS (SELECT 1 FROM e WHERE e.parent = ANY (g.members) AND NOT (e.child = ANY (g.members)))
       ORDER BY cardinality(g.members), g.members[1] LIMIT 1;
      IF picked IS NULL THEN
        RAISE EXCEPTION 'no delete order among %', remaining USING ERRCODE = '55000';
      END IF;
      n := n + 1;
      FOREACH t IN ARRAY picked LOOP
        pos := n; table_name := t; RETURN NEXT;
      END LOOP;
    END IF;
    remaining := ARRAY(SELECT x FROM unnest(remaining) AS x WHERE x <> ALL (picked));
  END LOOP;
END $$;
--> statement-breakpoint
-- One result per pre-condition, true when it holds (the delete dialog's ticks and crosses).
CREATE FUNCTION platform_deletion_checks(p_tenant uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v tenants%ROWTYPE; v_protected boolean;
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  SELECT * INTO v FROM tenants WHERE id = p_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'client not found' USING ERRCODE = 'P0002'; END IF;
  -- Tenant zero (Kynetic's own agency workspace), AA Auto Body, the Kynetic Restoration demo and every
  -- seeded demo workspace can never be deleted (A10).
  v_protected := v.name = 'Kynetic Restoration (Demo)'
    OR v.name ILIKE '%AA Auto Body%' OR v.slug ILIKE 'aa-auto-body%'
    OR EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id = p_tenant AND m.module_key = 'shop_ops' AND m.enabled)
    OR EXISTS (SELECT 1 FROM agency_workspaces w WHERE w.tenant_id = p_tenant)
    OR EXISTS (SELECT 1 FROM demo_seed_records d WHERE d.tenant_id = p_tenant);
  RETURN jsonb_build_object(
    'NOT_PROTECTED', NOT v_protected,
    'NO_LEGAL_HOLD', v.legal_hold_at IS NULL,
    'OFFBOARDED', v.offboarded_at IS NOT NULL AND v.status = 'offboarded',
    'DUE_DATE_REACHED', v.deletion_due_on IS NOT NULL AND v.deletion_due_on <= current_date,
    'GOOD_BACKUP', v.offboarded_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM backup_runs b WHERE b.status = 'ok' AND b.kind IN ('nightly', 'manual')
         AND b.finished_at > v.offboarded_at),
    'EXPORT_DOWNLOADED', EXISTS (SELECT 1 FROM tenant_exports e WHERE e.tenant_id = p_tenant AND e.status = 'ready')
      AND EXISTS (SELECT 1 FROM audit_log a WHERE a.tenant_id = p_tenant AND a.action = 'tenant.export_download'),
    'last_good_backup_at', (SELECT max(b.finished_at) FROM backup_runs b
      WHERE b.status = 'ok' AND b.kind IN ('nightly', 'manual')));
END $$;
--> statement-breakpoint
-- Opens a request after every check passes. Error messages are the spec's codes; the server maps them.
-- The flag and the queued-job check are done by the server and passed in (pg-boss is not in this schema
-- at migration time).
CREATE FUNCTION platform_request_tenant_deletion(
  p_tenant uuid, p_slug text, p_phrase text, p_waiver_note text, p_active_jobs boolean
) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v tenants%ROWTYPE; c jsonb; v_backup uuid; v_id uuid; v_ready timestamptz;
BEGIN
  PERFORM rollup_require_role('admin');
  IF app_read_only() OR app_user_id() IS NULL THEN
    RAISE EXCEPTION 'insufficient privilege' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM tenants WHERE id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'client not found' USING ERRCODE = 'P0002'; END IF;
  IF p_slug IS DISTINCT FROM v.slug THEN RAISE EXCEPTION 'slug does not match' USING ERRCODE = '22023'; END IF;
  IF p_phrase IS DISTINCT FROM 'DELETE ' || v.slug THEN
    RAISE EXCEPTION 'phrase does not match' USING ERRCODE = '22023';
  END IF;
  c := platform_deletion_checks(p_tenant);
  IF NOT (c->>'NOT_PROTECTED')::boolean THEN RAISE EXCEPTION 'PROTECTED' USING ERRCODE = '55000'; END IF;
  IF NOT (c->>'NO_LEGAL_HOLD')::boolean THEN RAISE EXCEPTION 'LEGAL_HOLD' USING ERRCODE = '55000'; END IF;
  IF NOT (c->>'OFFBOARDED')::boolean THEN RAISE EXCEPTION 'NOT_OFFBOARDED' USING ERRCODE = '55000'; END IF;
  IF NOT (c->>'DUE_DATE_REACHED')::boolean THEN RAISE EXCEPTION 'DUE_DATE_NOT_REACHED' USING ERRCODE = '55000'; END IF;
  IF p_waiver_note IS NULL OR char_length(btrim(p_waiver_note)) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'RECORDINGS_WAIVER_MISSING' USING ERRCODE = '55000';
  END IF;
  IF NOT (c->>'GOOD_BACKUP')::boolean THEN RAISE EXCEPTION 'NO_GOOD_BACKUP' USING ERRCODE = '55000'; END IF;
  IF NOT (c->>'EXPORT_DOWNLOADED')::boolean THEN RAISE EXCEPTION 'EXPORT_NOT_DOWNLOADED' USING ERRCODE = '55000'; END IF;
  IF EXISTS (SELECT 1 FROM tenant_deletion_requests r WHERE r.tenant_id = p_tenant AND r.status IN ('requested', 'running')) THEN
    RAISE EXCEPTION 'OPEN_REQUEST' USING ERRCODE = '55000';
  END IF;
  IF p_active_jobs IS DISTINCT FROM false THEN RAISE EXCEPTION 'ACTIVE_JOBS' USING ERRCODE = '55000'; END IF;
  SELECT b.id INTO v_backup FROM backup_runs b
   WHERE b.status = 'ok' AND b.kind IN ('nightly', 'manual') AND b.finished_at > v.offboarded_at
   ORDER BY b.finished_at DESC LIMIT 1;
  SELECT max(e.ready_at) INTO v_ready FROM tenant_exports e WHERE e.tenant_id = p_tenant AND e.status = 'ready';
  INSERT INTO tenant_deletion_requests (tenant_id, tenant_slug, tenant_name, requested_by, backup_run_id,
      export_ready_at, recordings_waiver_noted_at, recordings_waiver_note)
    VALUES (p_tenant, v.slug, v.name, app_user_id(), v_backup, coalesce(v_ready, now()), now(), btrim(p_waiver_note))
    RETURNING id INTO v_id;
  PERFORM rollup_audit(p_tenant, 'tenant.delete_requested', 'tenant', p_tenant::text, NULL,
    jsonb_build_object('requestId', v_id, 'backupRunId', v_backup));
  RETURN v_id;
END $$;
--> statement-breakpoint
CREATE FUNCTION platform_cancel_tenant_deletion(p_request uuid) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r tenant_deletion_requests%ROWTYPE;
BEGIN
  PERFORM rollup_require_role('admin');
  IF app_read_only() THEN RAISE EXCEPTION 'insufficient privilege' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM tenant_deletion_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request not found' USING ERRCODE = 'P0002'; END IF;
  IF r.status = 'cancelled' THEN RETURN r.status; END IF;
  IF r.status <> 'requested' OR r.step > 0 THEN RAISE EXCEPTION 'ALREADY_RUNNING' USING ERRCODE = '55000'; END IF;
  UPDATE tenant_deletion_requests SET status = 'cancelled', finished_at = now() WHERE id = p_request;
  PERFORM rollup_audit(r.tenant_id, 'tenant.delete_cancelled', 'tenant', r.tenant_id::text, NULL,
    jsonb_build_object('requestId', p_request));
  RETURN 'cancelled';
END $$;
--> statement-breakpoint
CREATE FUNCTION platform_deletion_requests(p_tenant uuid) RETURNS TABLE (
  id uuid, status text, step integer, requested_at timestamptz, finished_at timestamptz,
  error_code text, row_counts jsonb
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id, r.status, r.step, r.requested_at, r.finished_at, r.error_code, r.row_counts
    FROM tenant_deletion_requests r, LATERAL (SELECT rollup_require_role('admin', 'va')) g
   WHERE r.tenant_id = p_tenant ORDER BY r.requested_at DESC
$$;
--> statement-breakpoint
-- The job's state read: which tenant, where it stands.
CREATE FUNCTION platform_delete_state(p_request uuid) RETURNS TABLE (tenant_id uuid, status text, step integer)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('system');
  RETURN QUERY SELECT r.tenant_id, r.status, r.step FROM tenant_deletion_requests r WHERE r.id = p_request;
END $$;
--> statement-breakpoint
-- Step 1 is the storage prefix, removed by the job before this is called.
CREATE FUNCTION platform_delete_storage_done(p_request uuid, p_objects integer) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('system');
  UPDATE tenant_deletion_requests
     SET status = 'running', step = greatest(step, 1),
         row_counts = coalesce(row_counts, '{}'::jsonb) || jsonb_build_object('_storage_objects', p_objects)
   WHERE id = p_request AND status IN ('requested', 'running');
  IF NOT FOUND THEN RAISE EXCEPTION 'request is not open' USING ERRCODE = '55000'; END IF;
END $$;
--> statement-breakpoint
-- One step: deletes one table's rows for the tenant, or the tenant row itself after the last table.
-- Each call is its own transaction, so a crash after step N resumes at step N + 1 (A11).
CREATE FUNCTION platform_delete_step(p_request uuid) RETURNS TABLE (status text, step integer, table_name text, deleted bigint)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r tenant_deletion_requests%ROWTYPE; v_tables text[]; v_count bigint; v_last integer; v_sql text;
  v_counts jsonb; v_total bigint;
BEGIN
  PERFORM rollup_require_role('system');
  SELECT * INTO r FROM tenant_deletion_requests t WHERE t.id = p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request not found' USING ERRCODE = 'P0002'; END IF;
  IF r.status = 'done' THEN
    status := r.status; step := r.step; RETURN NEXT; RETURN;
  END IF;
  IF r.status <> 'running' OR r.step < 1 THEN RAISE EXCEPTION 'request is not running' USING ERRCODE = '55000'; END IF;
  PERFORM set_config('app.tenant_delete', r.tenant_id::text, true);
  SELECT max(o.pos) INTO v_last FROM platform_delete_order() o;
  SELECT array_agg(o.table_name ORDER BY o.table_name) INTO v_tables FROM platform_delete_order() o WHERE o.pos = r.step;
  IF v_tables IS NOT NULL THEN
    -- One statement for the step's tables (one table, or a group that points at each other).
    SELECT 'WITH ' || string_agg(format('d%s AS (DELETE FROM %I WHERE tenant_id = $1 RETURNING 1)', i, tbl), ', ' ORDER BY i)
        || ' SELECT jsonb_build_object(' || string_agg(format('%L, (SELECT count(*) FROM d%s)', tbl, i), ', ' ORDER BY i) || ')'
      INTO v_sql FROM unnest(v_tables) WITH ORDINALITY AS u(tbl, i);
    EXECUTE v_sql INTO v_counts USING r.tenant_id;
    SELECT coalesce(sum(value::bigint), 0) INTO v_total FROM jsonb_each_text(v_counts);
    UPDATE tenant_deletion_requests t
       SET step = r.step + 1, row_counts = coalesce(t.row_counts, '{}'::jsonb) || v_counts
     WHERE t.id = p_request;
    status := 'running'; step := r.step + 1; table_name := array_to_string(v_tables, ',');
    deleted := v_total; RETURN NEXT; RETURN;
  END IF;
  -- Every table is done: the tenant row goes last, then the request becomes the certificate.
  DELETE FROM tenants WHERE id = r.tenant_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE tenant_deletion_requests t
     SET status = 'done', step = coalesce(v_last, 0) + 2, finished_at = now(), error_code = NULL,
         row_counts = coalesce(t.row_counts, '{}'::jsonb) || jsonb_build_object('tenants', v_count)
   WHERE t.id = p_request;
  PERFORM rollup_audit(r.tenant_id, 'tenant.deleted', 'tenant', r.tenant_id::text, NULL,
    jsonb_build_object('requestId', p_request));
  status := 'done'; step := coalesce(v_last, 0) + 2; table_name := 'tenants'; deleted := v_count; RETURN NEXT;
END $$;
--> statement-breakpoint
CREATE FUNCTION platform_delete_fail(p_request uuid, p_code text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('system');
  UPDATE tenant_deletion_requests
     SET status = 'failed', error_code = left(p_code, 64), finished_at = now()
   WHERE id = p_request AND status IN ('requested', 'running');
END $$;
--> statement-breakpoint
-- A person decides to resume a failed request (spec section 9): it goes back to running at its step.
CREATE FUNCTION platform_resume_tenant_deletion(p_request uuid) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r tenant_deletion_requests%ROWTYPE;
BEGIN
  PERFORM rollup_require_role('admin');
  IF app_read_only() THEN RAISE EXCEPTION 'insufficient privilege' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM tenant_deletion_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request not found' USING ERRCODE = 'P0002'; END IF;
  IF r.status <> 'failed' THEN RAISE EXCEPTION 'NOT_FAILED' USING ERRCODE = '55000'; END IF;
  UPDATE tenant_deletion_requests
     SET status = CASE WHEN r.step > 0 THEN 'running' ELSE 'requested' END, error_code = NULL, finished_at = NULL
   WHERE id = p_request;
  PERFORM rollup_audit(r.tenant_id, 'tenant.delete_resumed', 'tenant', r.tenant_id::text, NULL,
    jsonb_build_object('requestId', p_request, 'step', r.step));
  RETURN r.tenant_id::text;
END $$;
--> statement-breakpoint
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'platform_delete_order()', 'platform_deletion_checks(uuid)',
    'platform_request_tenant_deletion(uuid, text, text, text, boolean)',
    'platform_cancel_tenant_deletion(uuid)', 'platform_deletion_requests(uuid)',
    'platform_delete_state(uuid)', 'platform_delete_storage_done(uuid, integer)',
    'platform_delete_step(uuid)', 'platform_delete_fail(uuid, text)', 'platform_resume_tenant_deletion(uuid)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO kynetic_rollup', f);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_deletion_checks(uuid), platform_deletion_requests(uuid),
  platform_request_tenant_deletion(uuid, text, text, text, boolean), platform_cancel_tenant_deletion(uuid),
  platform_resume_tenant_deletion(uuid), platform_delete_order() TO kynetic_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_delete_state(uuid), platform_delete_storage_done(uuid, integer),
  platform_delete_step(uuid), platform_delete_fail(uuid, text), platform_delete_order() TO kynetic_worker;
