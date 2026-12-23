-- SPEC-T-01: one partner per niche per 60-mile radius from the center of the service area. Platform data:
-- forced RLS with no app policy; read and written only through the admin_territory_* functions.
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE TABLE territory_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  radius_miles numeric(6,2) NOT NULL DEFAULT 60 CHECK (radius_miles > 0 AND radius_miles <= 500),
  borderline_margin_miles numeric(6,2) NOT NULL DEFAULT 5 CHECK (borderline_margin_miles >= 0 AND borderline_margin_miles < 100),
  updated_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO territory_settings (singleton) VALUES (true);
--> statement-breakpoint
CREATE TABLE territories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  niche text NOT NULL CHECK (niche = lower(niche) AND length(niche) BETWEEN 1 AND 60),
  label text CHECK (label IS NULL OR length(label) <= 120),
  center_lat numeric(9,6) NOT NULL CHECK (center_lat BETWEEN -90 AND 90),
  center_lng numeric(9,6) NOT NULL CHECK (center_lng BETWEEN -180 AND 180),
  status text NOT NULL CHECK (status IN ('active', 'pending_ruling', 'released')),
  borderline_neighbors jsonb NOT NULL DEFAULT '[]'::jsonb,
  ruling_note text CHECK (ruling_note IS NULL OR length(ruling_note) <= 500),
  ruled_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  ruled_at timestamptz,
  release_reason text CHECK (release_reason IS NULL OR length(release_reason) <= 200),
  released_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'released') = (released_at IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX territories_one_live_per_client_niche ON territories (tenant_id, niche) WHERE status <> 'released';
--> statement-breakpoint
CREATE INDEX territories_niche_live_idx ON territories (niche) WHERE status <> 'released';
--> statement-breakpoint
ALTER TABLE territory_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE territory_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE territories ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE territories FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY territory_settings_rollup ON territory_settings TO kynetic_rollup USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY territories_rollup ON territories TO kynetic_rollup USING (true) WITH CHECK (true);
--> statement-breakpoint
REVOKE ALL ON territory_settings, territories FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON territories TO kynetic_rollup;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON territory_settings TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION territory_distance_miles(lat1 numeric, lng1 numeric, lat2 numeric, lng2 numeric)
RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT 2 * 3958.7613 * asin(least(1.0, sqrt(
    power(sin(radians((lat2 - lat1)::double precision) / 2), 2) +
    cos(radians(lat1::double precision)) * cos(radians(lat2::double precision)) *
    power(sin(radians((lng2 - lng1)::double precision) / 2), 2)
  )))
$$;
--> statement-breakpoint
CREATE FUNCTION territory_release_for(p_tenant uuid, p_reason text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  UPDATE territories SET status = 'released', released_at = now(), release_reason = left(p_reason, 200)
  WHERE tenant_id = p_tenant AND status <> 'released';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
ALTER FUNCTION territory_release_for(uuid, text) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION territory_release_for(uuid, text) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION territory_release_on_tenant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM territory_release_for(NEW.id, 'client_offboarded');
  RETURN NEW;
END $$;
--> statement-breakpoint
ALTER FUNCTION territory_release_on_tenant() OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION territory_release_on_tenant() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER territory_release_tenant AFTER UPDATE ON tenants FOR EACH ROW
  WHEN ((NEW.status = 'offboarded' AND OLD.status IS DISTINCT FROM 'offboarded')
     OR (NEW.offboarded_at IS NOT NULL AND OLD.offboarded_at IS NULL))
  EXECUTE FUNCTION territory_release_on_tenant();
--> statement-breakpoint
CREATE FUNCTION territory_release_on_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM territory_release_for(NEW.tenant_id, 'client_' || NEW.stage);
  RETURN NEW;
END $$;
--> statement-breakpoint
ALTER FUNCTION territory_release_on_lifecycle() OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION territory_release_on_lifecycle() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER territory_release_lifecycle AFTER INSERT OR UPDATE OF stage ON client_lifecycle FOR EACH ROW
  WHEN (NEW.stage IN ('churned', 'archived'))
  EXECUTE FUNCTION territory_release_on_lifecycle();
--> statement-breakpoint
CREATE FUNCTION admin_territory_claim(p_tenant uuid, p_niche text, p_lat numeric, p_lng numeric, p_label text)
RETURNS TABLE (territory_id uuid, outcome text, conflicts jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_niche text := lower(btrim(p_niche));
  v_radius numeric; v_margin numeric;
  v_hard jsonb; v_border jsonb; v_id uuid;
BEGIN
  IF app_role() NOT IN ('admin', 'va') OR app_user_id() IS NULL OR app_read_only() THEN
    RAISE EXCEPTION 'staff only' USING ERRCODE = '42501';
  END IF;
  IF v_niche IS NULL OR length(v_niche) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'invalid niche' USING ERRCODE = '22023';
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'invalid coordinates' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM tenants WHERE id = p_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'client not found' USING ERRCODE = '02000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('territory:' || v_niche));
  IF EXISTS (SELECT 1 FROM territories WHERE tenant_id = p_tenant AND niche = v_niche AND status <> 'released') THEN
    RAISE EXCEPTION 'already holds a territory' USING ERRCODE = '23505';
  END IF;
  SELECT radius_miles, borderline_margin_miles INTO v_radius, v_margin FROM territory_settings;
  SELECT coalesce(jsonb_agg(jsonb_build_object('tenant_id', x.tenant_id, 'distance_miles', round(x.d::numeric, 2))), '[]'::jsonb)
    INTO v_hard
    FROM (SELECT t.tenant_id, territory_distance_miles(p_lat, p_lng, t.center_lat, t.center_lng) AS d
          FROM territories t WHERE t.niche = v_niche AND t.status <> 'released' AND t.tenant_id <> p_tenant) x
    WHERE x.d < (v_radius - v_margin)::double precision;
  IF v_hard <> '[]'::jsonb THEN
    RETURN QUERY SELECT NULL::uuid, 'conflict'::text, v_hard;
    RETURN;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('tenant_id', x.tenant_id, 'distance_miles', round(x.d::numeric, 2))), '[]'::jsonb)
    INTO v_border
    FROM (SELECT t.tenant_id, territory_distance_miles(p_lat, p_lng, t.center_lat, t.center_lng) AS d
          FROM territories t WHERE t.niche = v_niche AND t.status <> 'released' AND t.tenant_id <> p_tenant) x
    WHERE x.d <= (v_radius + v_margin)::double precision;
  INSERT INTO territories (tenant_id, niche, label, center_lat, center_lng, status, borderline_neighbors, created_by)
    VALUES (p_tenant, v_niche, nullif(btrim(p_label), ''), p_lat, p_lng,
            CASE WHEN v_border = '[]'::jsonb THEN 'active' ELSE 'pending_ruling' END, v_border, app_user_id())
    RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, CASE WHEN v_border = '[]'::jsonb THEN 'claimed' ELSE 'borderline' END, v_border;
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_territory_rule(p_id uuid, p_decision text, p_note text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_status text; v_niche text;
BEGIN
  IF app_role() <> 'admin' OR app_user_id() IS NULL OR app_read_only() THEN
    RAISE EXCEPTION 'admin only' USING ERRCODE = '42501';
  END IF;
  IF p_decision NOT IN ('allow', 'refuse') THEN
    RAISE EXCEPTION 'invalid decision' USING ERRCODE = '22023';
  END IF;
  SELECT niche INTO v_niche FROM territories WHERE id = p_id;
  IF v_niche IS NULL THEN RAISE EXCEPTION 'territory not found' USING ERRCODE = '02000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('territory:' || v_niche));
  SELECT status INTO v_status FROM territories WHERE id = p_id FOR UPDATE;
  IF v_status <> 'pending_ruling' THEN
    RAISE EXCEPTION 'not pending ruling' USING ERRCODE = '55000';
  END IF;
  IF p_decision = 'allow' THEN
    UPDATE territories SET status = 'active', ruling_note = left(p_note, 500), ruled_by = app_user_id(), ruled_at = now() WHERE id = p_id;
    RETURN 'active';
  END IF;
  UPDATE territories SET status = 'released', ruling_note = left(p_note, 500), ruled_by = app_user_id(), ruled_at = now(),
    released_at = now(), release_reason = 'ruling_refused' WHERE id = p_id;
  RETURN 'released';
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_territory_release(p_tenant uuid, p_reason text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() <> 'admin' OR app_user_id() IS NULL OR app_read_only() THEN
    RAISE EXCEPTION 'admin only' USING ERRCODE = '42501';
  END IF;
  RETURN territory_release_for(p_tenant, coalesce(nullif(btrim(p_reason), ''), 'manual'));
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_territory_list()
RETURNS TABLE (id uuid, tenant_id uuid, tenant_name text, niche text, label text, center_lat numeric, center_lng numeric,
  status text, borderline_neighbors jsonb, ruling_note text, released_at timestamptz, release_reason text, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() NOT IN ('admin', 'va') OR app_user_id() IS NULL THEN
    RAISE EXCEPTION 'staff only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT t.id, t.tenant_id, n.name, t.niche, t.label, t.center_lat, t.center_lng, t.status,
    t.borderline_neighbors, t.ruling_note, t.released_at, t.release_reason, t.created_at
    FROM territories t JOIN tenants n ON n.id = t.tenant_id ORDER BY t.created_at;
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_territory_settings_get()
RETURNS TABLE (radius_miles numeric, borderline_margin_miles numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() NOT IN ('admin', 'va') OR app_user_id() IS NULL THEN
    RAISE EXCEPTION 'staff only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT s.radius_miles, s.borderline_margin_miles FROM territory_settings s;
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_territory_settings_set(p_radius numeric, p_margin numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() <> 'admin' OR app_user_id() IS NULL OR app_read_only() THEN
    RAISE EXCEPTION 'admin only' USING ERRCODE = '42501';
  END IF;
  UPDATE territory_settings SET radius_miles = p_radius, borderline_margin_miles = p_margin,
    updated_by = app_user_id(), updated_at = now();
END $$;
--> statement-breakpoint
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_territory_claim(uuid, text, numeric, numeric, text)',
    'admin_territory_rule(uuid, text, text)',
    'admin_territory_release(uuid, text)',
    'admin_territory_list()',
    'admin_territory_settings_get()',
    'admin_territory_settings_set(numeric, numeric)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO kynetic_rollup', f);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO kynetic_app', f);
  END LOOP;
END $$;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
