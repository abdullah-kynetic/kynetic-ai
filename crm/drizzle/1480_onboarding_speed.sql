-- S1-19: onboarding speed = days from signing to go-live, per client and per system.
-- Adds a signing date to the staff-only engagement terms and a live date to each build system (set when
-- the system reaches stage 'live'). No new table. Access via the admin_onboarding_speed_* functions.
ALTER TABLE client_engagement_terms ADD COLUMN signed_on date;
--> statement-breakpoint
ALTER TABLE client_build_systems ADD COLUMN live_on date;
--> statement-breakpoint
CREATE FUNCTION client_build_systems_live_on() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stage = 'live' THEN
    IF TG_OP = 'INSERT' OR OLD.stage IS DISTINCT FROM 'live' OR NEW.live_on IS NULL THEN
      NEW.live_on := COALESCE(NEW.live_on, current_date);
    END IF;
  ELSE
    NEW.live_on := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER client_build_systems_live_on BEFORE INSERT OR UPDATE ON client_build_systems
  FOR EACH ROW EXECUTE FUNCTION client_build_systems_live_on();
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION admin_onboarding_speed_set_signed(p_tenant uuid, p_signed_on date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin');
  IF app_read_only() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant) THEN
    RAISE EXCEPTION 'tenant not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO client_engagement_terms (tenant_id, signed_on, updated_by)
    VALUES (p_tenant, p_signed_on, app_user_id())
    ON CONFLICT (tenant_id) DO UPDATE SET signed_on = excluded.signed_on,
      updated_by = excluded.updated_by, updated_at = now();
  PERFORM rollup_audit(p_tenant, 'onboarding_speed.signed_on', 'client_engagement_terms', p_tenant::text,
    NULL, jsonb_build_object('signed_on', p_signed_on));
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_onboarding_speed_clients()
RETURNS TABLE (tenant_id uuid, name text, signed_on date, go_live_on date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  RETURN QUERY
    SELECT t.id, t.name, e.signed_on, (t.go_live_at AT TIME ZONE t.timezone)::date
    FROM tenants t JOIN client_lifecycle l ON l.tenant_id = t.id
    LEFT JOIN client_engagement_terms e ON e.tenant_id = t.id
    WHERE l.stage NOT IN ('demo', 'archived')
    ORDER BY t.name;
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_onboarding_speed_systems(p_tenant uuid)
RETURNS TABLE (system_key text, name text, stage text, live_on date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  RETURN QUERY SELECT b.system_key, b.name, b.stage, b.live_on
    FROM client_build_systems b WHERE b.tenant_id = p_tenant ORDER BY b.sort_order, b.name;
END $$;
--> statement-breakpoint
ALTER FUNCTION client_build_systems_live_on() OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_onboarding_speed_set_signed(uuid, date) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_onboarding_speed_clients() OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_onboarding_speed_systems(uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION admin_onboarding_speed_set_signed(uuid, date), admin_onboarding_speed_clients(), admin_onboarding_speed_systems(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_onboarding_speed_set_signed(uuid, date), admin_onboarding_speed_clients(), admin_onboarding_speed_systems(uuid) TO kynetic_app;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
