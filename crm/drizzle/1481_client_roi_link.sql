-- S1-20: which saved audit (a deal or a prospect in the agency workspace) a client's payback and ROI view reads.
-- Staff-only, admin only. No new table: two columns on the staff-only engagement terms.
ALTER TABLE client_engagement_terms ADD COLUMN audit_deal_id uuid;
--> statement-breakpoint
ALTER TABLE client_engagement_terms ADD COLUMN audit_prospect_id uuid;
--> statement-breakpoint
ALTER TABLE client_engagement_terms ADD CONSTRAINT client_engagement_terms_audit_one_check
  CHECK (audit_deal_id IS NULL OR audit_prospect_id IS NULL);
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION admin_client_roi_link_set(p_tenant uuid, p_deal uuid, p_prospect uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin');
  IF app_read_only() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF p_deal IS NOT NULL AND p_prospect IS NOT NULL THEN
    RAISE EXCEPTION 'one of deal or prospect' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant) THEN
    RAISE EXCEPTION 'tenant not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO client_engagement_terms (tenant_id, audit_deal_id, audit_prospect_id, updated_by)
    VALUES (p_tenant, p_deal, p_prospect, app_user_id())
    ON CONFLICT (tenant_id) DO UPDATE SET audit_deal_id = excluded.audit_deal_id,
      audit_prospect_id = excluded.audit_prospect_id, updated_by = excluded.updated_by, updated_at = now();
  PERFORM rollup_audit(p_tenant, 'client_roi.link_set', 'client_engagement_terms', p_tenant::text,
    NULL, jsonb_build_object('deal_id', p_deal, 'prospect_id', p_prospect));
END $$;
--> statement-breakpoint
CREATE FUNCTION admin_client_roi_link_get(p_tenant uuid)
RETURNS TABLE (deal_id uuid, prospect_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin');
  RETURN QUERY SELECT e.audit_deal_id, e.audit_prospect_id FROM client_engagement_terms e WHERE e.tenant_id = p_tenant;
END $$;
--> statement-breakpoint
ALTER FUNCTION admin_client_roi_link_set(uuid, uuid, uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION admin_client_roi_link_get(uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION admin_client_roi_link_set(uuid, uuid, uuid), admin_client_roi_link_get(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_client_roi_link_set(uuid, uuid, uuid), admin_client_roi_link_get(uuid) TO kynetic_app;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
