-- S1-14: per-client target go-live date, handoff date and contract term, used by the fee-free cancel rule
-- (src/server/agency/cancel-terms.ts). Staff-only: clients never see or write these rows.
CREATE TABLE client_engagement_terms (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  target_go_live date,
  handoff_at date,
  term_start date,
  term_months integer CHECK (term_months IS NULL OR term_months BETWEEN 1 AND 36),
  monthly_cents integer CHECK (monthly_cents IS NULL OR monthly_cents >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE RESTRICT
);
--> statement-breakpoint
ALTER TABLE client_engagement_terms ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE client_engagement_terms FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY client_engagement_terms_rollup ON client_engagement_terms
  TO kynetic_rollup USING (true) WITH CHECK (true);
--> statement-breakpoint
REVOKE ALL ON client_engagement_terms FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON client_engagement_terms TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION admin_client_terms_get(p_tenant uuid)
RETURNS TABLE (target_go_live date, handoff_at date, term_start date, term_months integer, monthly_cents integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() NOT IN ('admin', 'va') OR app_user_id() IS NULL THEN
    RAISE EXCEPTION 'staff only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT t.target_go_live, t.handoff_at, t.term_start, t.term_months, t.monthly_cents
    FROM client_engagement_terms t WHERE t.tenant_id = p_tenant;
END $$;
--> statement-breakpoint
ALTER FUNCTION admin_client_terms_get(uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION admin_client_terms_get(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_client_terms_get(uuid) TO kynetic_app;
--> statement-breakpoint
CREATE FUNCTION admin_client_terms_set(
  p_tenant uuid, p_target date, p_handoff date, p_term_start date, p_term_months integer, p_monthly integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() <> 'admin' OR app_user_id() IS NULL OR app_read_only() THEN
    RAISE EXCEPTION 'admin only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant) THEN
    RAISE EXCEPTION 'client not found' USING ERRCODE = '02000';
  END IF;
  INSERT INTO client_engagement_terms
    (tenant_id, target_go_live, handoff_at, term_start, term_months, monthly_cents, updated_by)
    VALUES (p_tenant, p_target, p_handoff, p_term_start, p_term_months, p_monthly, app_user_id())
    ON CONFLICT (tenant_id) DO UPDATE SET target_go_live = excluded.target_go_live,
      handoff_at = excluded.handoff_at, term_start = excluded.term_start,
      term_months = excluded.term_months, monthly_cents = excluded.monthly_cents,
      updated_by = excluded.updated_by, updated_at = now();
END $$;
--> statement-breakpoint
ALTER FUNCTION admin_client_terms_set(uuid, date, date, date, integer, integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION admin_client_terms_set(uuid, date, date, date, integer, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_client_terms_set(uuid, date, date, date, integer, integer) TO kynetic_app;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
