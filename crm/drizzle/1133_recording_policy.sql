-- SPEC-1-10 (T1-D): per-client call recording policy and its append-only history. Recording stays off (counsel, DN-09).
CREATE TABLE tenant_recording_policy (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  recording_enabled boolean NOT NULL DEFAULT false,
  disclosure_text text NOT NULL CHECK (length(btrim(disclosure_text)) BETWEEN 1 AND 600),
  disclosure_version text NOT NULL CHECK (disclosure_version ~ '^sha256:[0-9a-f]{12}$'),
  play_disclosure_every_call boolean NOT NULL DEFAULT true,
  two_party_mode text NOT NULL DEFAULT 'disclose_all'
    CHECK (two_party_mode IN ('disclose_all','disclose_two_party_only','no_recording_two_party')),
  recording_retention_days int NOT NULL DEFAULT 30 CHECK (recording_retention_days BETWEEN 1 AND 365),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('tenant_recording_policy'::regclass);
--> statement-breakpoint
CREATE TABLE tenant_recording_policy_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  disclosure_version text NOT NULL,
  disclosure_text text NOT NULL,
  recording_enabled boolean NOT NULL,
  two_party_mode text NOT NULL,
  recording_retention_days int NOT NULL,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX tenant_recording_policy_history_idx ON tenant_recording_policy_history (tenant_id, changed_at DESC);
--> statement-breakpoint
SELECT app_enable_tenant_rls('tenant_recording_policy_history'::regclass);
--> statement-breakpoint
-- History is append-only for the runtime, like audit_log.
REVOKE UPDATE, DELETE ON tenant_recording_policy_history FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN recording_basis text
  CHECK (recording_basis IS NULL OR recording_basis IN ('disclosed_all','two_party_disclosed','no_recording'));
