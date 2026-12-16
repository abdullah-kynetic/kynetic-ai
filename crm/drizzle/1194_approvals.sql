-- SPEC-4-08: pending approvals (human checkpoints). An approval authorizes content, never delivery.
CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('money','legal','licensed','first_message','other')),
  subject_type text NOT NULL CHECK (char_length(subject_type) <= 64),
  subject_id text NOT NULL CHECK (char_length(subject_id) <= 120),
  run_id uuid,
  agent_run_id uuid,
  llm_audit_id uuid,
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 500),
  payload jsonb CHECK (payload IS NULL OR pg_column_size(payload) < 32768),
  required_role text NOT NULL DEFAULT 'owner' CHECK (required_role IN ('owner','staff')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','cancelled')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  edited_payload jsonb CHECK (edited_payload IS NULL OR pg_column_size(edited_payload) < 32768),
  reminded_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '72 hours',
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX approvals_run_subject_uq
  ON approvals (tenant_id, coalesce(run_id, '00000000-0000-0000-0000-000000000000'::uuid), subject_type, subject_id, kind);
--> statement-breakpoint
CREATE INDEX approvals_tenant_status_idx ON approvals (tenant_id, status, created_at DESC);
--> statement-breakpoint
SELECT app_enable_tenant_rls('approvals'::regclass);
--> statement-breakpoint
-- The expiry job works across tenants, so it first asks which tenants have an overdue pending approval.
CREATE FUNCTION approvals_expiring_tenants()
RETURNS TABLE (tenant_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT DISTINCT a.tenant_id FROM approvals a WHERE a.status = 'pending' AND a.expires_at < now();
END $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION approvals_expiring_tenants() OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON approvals TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION approvals_expiring_tenants() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION approvals_expiring_tenants() TO kynetic_worker;
