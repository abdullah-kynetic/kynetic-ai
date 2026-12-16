-- T1-E / SPEC-O2: History tab. Read-path indexes plus a staff-only, tenant-scoped audit read.
CREATE INDEX IF NOT EXISTS audit_entity_time_idx ON audit_log (tenant_id, entity, entity_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS contact_decisions_contact_time_idx ON contact_decisions (tenant_id, contact_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS messages_tenant_created_idx ON messages (tenant_id, created_at DESC, id DESC);
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
-- The app role cannot read audit_log. This returns one entity's rows for the tenant in context only,
-- and only to Kynetic staff; clients never see raw audit rows.
CREATE FUNCTION audit_entity_history(p_entity text, p_entity_ids text[], p_before timestamptz DEFAULT NULL, p_limit integer DEFAULT 51)
  RETURNS SETOF audit_log LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM rollup_require_role('admin', 'va');
  IF app_tenant_id() IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT * FROM audit_log a
  WHERE a.tenant_id = app_tenant_id()
    AND a.entity = p_entity
    AND a.entity_id = ANY (p_entity_ids)
    AND (p_before IS NULL OR a.created_at < p_before)
  ORDER BY a.created_at DESC, a.id DESC
  LIMIT least(greatest(p_limit, 1), 201);
END $$;
--> statement-breakpoint
ALTER FUNCTION audit_entity_history(text, text[], timestamptz, integer) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION audit_entity_history(text, text[], timestamptz, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION audit_entity_history(text, text[], timestamptz, integer) TO kynetic_app;
