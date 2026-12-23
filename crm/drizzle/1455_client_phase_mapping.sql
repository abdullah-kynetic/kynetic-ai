-- S1-18 (SPEC-PH-01): Phase 1, 2 or 3 per client and per system, with pause rules. A Phase 1 system is
-- never paused without a Kynetic admin (the owner); Phase 2 and 3 systems can also be paused by a VA.
-- Staff write only, through the admin functions below. The client's owner can read their own rows.
ALTER TABLE client_build_systems
  ADD COLUMN phase integer NOT NULL DEFAULT 1 CHECK (phase BETWEEN 1 AND 3),
  ADD COLUMN paused_at timestamptz,
  ADD COLUMN paused_by uuid REFERENCES users(id) ON DELETE RESTRICT;
--> statement-breakpoint
CREATE TABLE client_phase_map (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  phase integer NOT NULL DEFAULT 1 CHECK (phase BETWEEN 1 AND 3),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE RESTRICT
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('client_phase_map'::regclass);
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON client_phase_map FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON client_phase_map TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION admin_client_phase_get(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v integer;
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  SELECT phase INTO v FROM client_phase_map WHERE tenant_id = p_tenant;
  RETURN COALESCE(v, 1);
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_client_phase_set(p_tenant uuid, p_phase integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_before integer;
BEGIN
  PERFORM rollup_require_role('admin');
  IF app_read_only() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF p_phase IS NULL OR p_phase NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'invalid phase' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant) THEN
    RAISE EXCEPTION 'tenant not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT phase INTO v_before FROM client_phase_map WHERE tenant_id = p_tenant;
  INSERT INTO client_phase_map (tenant_id, phase, updated_by) VALUES (p_tenant, p_phase, app_user_id())
    ON CONFLICT (tenant_id) DO UPDATE SET phase = excluded.phase, updated_by = excluded.updated_by, updated_at = now();
  PERFORM rollup_audit(p_tenant, 'client_phase.set', 'client_phase', p_tenant::text,
    jsonb_build_object('phase', COALESCE(v_before, 1)), jsonb_build_object('phase', p_phase));
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_list_system_phases(p_tenant uuid)
RETURNS TABLE (system_key text, phase integer, paused_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  RETURN QUERY SELECT b.system_key, b.phase, b.paused_at
    FROM client_build_systems b WHERE b.tenant_id = p_tenant ORDER BY b.sort_order, b.name;
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_system_phase_set(p_tenant uuid, p_key text, p_phase integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_before integer;
BEGIN
  PERFORM rollup_require_role('admin');
  IF app_read_only() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF p_phase IS NULL OR p_phase NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'invalid phase' USING ERRCODE = '22023';
  END IF;
  SELECT phase INTO v_before FROM client_build_systems WHERE tenant_id = p_tenant AND system_key = p_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'system not found' USING ERRCODE = 'P0002'; END IF;
  UPDATE client_build_systems SET phase = p_phase, updated_at = now() WHERE tenant_id = p_tenant AND system_key = p_key;
  PERFORM rollup_audit(p_tenant, 'system_phase.set', 'build_system', p_key,
    jsonb_build_object('phase', v_before), jsonb_build_object('phase', p_phase));
END $$;
--> statement-breakpoint
-- Pause or resume one system. Phase 2 and 3 systems: admin or VA. Phase 1 systems: admin only.
CREATE FUNCTION admin_system_pause(p_tenant uuid, p_key text, p_paused boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_phase integer; v_was timestamptz;
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  IF app_read_only() OR app_user_id() IS NULL THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF p_paused IS NULL THEN RAISE EXCEPTION 'invalid pause value' USING ERRCODE = '22023'; END IF;
  SELECT phase, paused_at INTO v_phase, v_was FROM client_build_systems
    WHERE tenant_id = p_tenant AND system_key = p_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'system not found' USING ERRCODE = 'P0002'; END IF;
  IF v_phase = 1 AND app_role() <> 'admin' THEN
    RAISE EXCEPTION 'a Phase 1 system is paused only with the owner' USING ERRCODE = '42501';
  END IF;
  UPDATE client_build_systems
    SET paused_at = CASE WHEN p_paused THEN COALESCE(v_was, now()) ELSE NULL END,
        paused_by = CASE WHEN p_paused THEN COALESCE(paused_by, app_user_id()) ELSE NULL END,
        updated_at = now()
    WHERE tenant_id = p_tenant AND system_key = p_key;
  PERFORM rollup_audit(p_tenant, CASE WHEN p_paused THEN 'system.pause' ELSE 'system.resume' END,
    'build_system', p_key, jsonb_build_object('paused', v_was IS NOT NULL, 'phase', v_phase),
    jsonb_build_object('paused', p_paused, 'phase', v_phase));
END $$;
--> statement-breakpoint
ALTER FUNCTION admin_client_phase_get(uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_client_phase_set(uuid, integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_list_system_phases(uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_system_phase_set(uuid, text, integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_system_pause(uuid, text, boolean) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION admin_client_phase_get(uuid), admin_client_phase_set(uuid, integer),
  admin_list_system_phases(uuid), admin_system_phase_set(uuid, text, integer),
  admin_system_pause(uuid, text, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_client_phase_get(uuid), admin_client_phase_set(uuid, integer),
  admin_list_system_phases(uuid), admin_system_phase_set(uuid, text, integer),
  admin_system_pause(uuid, text, boolean) TO kynetic_app;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
