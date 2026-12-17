-- T4-A2 (SPEC-4-S1-02 sections 6 and 11): a failed n8n push can be sent again by a Kynetic admin, and
-- repeated failures raise an alert. A failed attempt keeps its envelope (ids only, the same body that was
-- signed and posted) so the replay re-enqueues the same event id. Delivered and skipped rows keep none.
ALTER TABLE event_hook_deliveries
  ADD COLUMN envelope jsonb,
  ADD COLUMN replayed_at timestamptz,
  ADD CONSTRAINT event_hook_deliveries_envelope_failed_only
    CHECK (envelope IS NULL OR status = 'failed');
--> statement-breakpoint
-- monitor.check works across tenants, so it asks for counts only. Same pattern as tool_health_tenants (1320):
-- system role only, owned by kynetic_rollup, which reads past RLS.
CREATE FUNCTION hook_failure_tenants(p_since timestamptz)
RETURNS TABLE (tenant_id uuid, failures integer) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT d.tenant_id, count(*)::integer
    FROM event_hook_deliveries d
    WHERE d.status = 'failed' AND d.created_at >= p_since
    GROUP BY d.tenant_id;
END $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION hook_failure_tenants(timestamptz) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON event_hook_deliveries TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION hook_failure_tenants(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION hook_failure_tenants(timestamptz) TO kynetic_worker;
--> statement-breakpoint
-- T4-A2 (SPEC-4-S1-03 section 10): the recipe settings screen shows who changed the settings last and how.
-- No foreign key on the user: a removed user keeps the history readable as "a former team member".
ALTER TABLE automations
  ADD COLUMN config_changed_at timestamptz,
  ADD COLUMN config_changed_by uuid,
  ADD COLUMN config_changed_via text
    CHECK (config_changed_via IS NULL OR config_changed_via IN ('portal', 'service-api'));
