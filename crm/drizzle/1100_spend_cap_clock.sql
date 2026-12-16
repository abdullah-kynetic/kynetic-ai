-- P0-22: the spend-cap note takes an injectable clock so tests can freeze it. p_now defaults to now().
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
DROP FUNCTION IF EXISTS note_spend_cap_reached(uuid);
--> statement-breakpoint
CREATE FUNCTION note_spend_cap_reached(p_tenant uuid, p_now timestamptz DEFAULT now())
  RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_name text;
  v_zone text;
  v_month text;
  v_key text;
  v_id uuid;
BEGIN
  IF app_tenant_id() IS DISTINCT FROM p_tenant THEN
    RAISE EXCEPTION 'insufficient privilege' USING ERRCODE = '42501';
  END IF;
  SELECT name, timezone INTO v_name, v_zone FROM tenants WHERE id = p_tenant;
  IF v_name IS NULL THEN RETURN false; END IF;
  v_month := to_char(p_now AT TIME ZONE coalesce(v_zone, 'UTC'), 'YYYY-MM');
  v_key := 'spend-cap:' || p_tenant::text || ':' || v_month;
  INSERT INTO staff_notifications (kind, title, body, link, dedupe_key)
  VALUES (
    'spend_cap',
    'Spend cap reached',
    v_name || ' reached the monthly spend cap. New calls are blocked. The cap was not raised.',
    '/admin/usage',
    v_key
  )
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN false; END IF;
  PERFORM rollup_audit(p_tenant, 'tenant.spend_cap_reached', 'tenant', p_tenant::text, NULL,
    jsonb_build_object('month', v_month));
  RETURN true;
END $$;
--> statement-breakpoint
ALTER FUNCTION note_spend_cap_reached(uuid, timestamptz) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION note_spend_cap_reached(uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION note_spend_cap_reached(uuid, timestamptz) TO kynetic_app, kynetic_worker;
