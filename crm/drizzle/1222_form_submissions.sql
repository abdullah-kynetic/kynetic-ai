-- SPEC-5-03: one record per form submission, with attribution and a link to the lead it made.
CREATE TABLE form_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  form_id uuid NOT NULL,
  form_version_id uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 128),
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','processed','failed','spam_dropped','consent_error')),
  "values" jsonb NOT NULL CHECK (pg_column_size("values") <= 16384),
  consent_snapshot jsonb NOT NULL DEFAULT '[]',
  attribution jsonb NOT NULL DEFAULT '{}',
  ip inet,
  user_agent text CHECK (user_agent IS NULL OR length(user_agent) <= 300),
  file_ids uuid[] NOT NULL DEFAULT '{}',
  webhook_event_id uuid,
  contact_id uuid,
  deal_id uuid,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, form_id, idempotency_key),
  FOREIGN KEY (form_id, tenant_id) REFERENCES forms (id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (form_version_id, tenant_id) REFERENCES form_versions (id, tenant_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX form_submissions_form_idx ON form_submissions (tenant_id, form_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX form_submissions_open_idx ON form_submissions (tenant_id, status) WHERE status <> 'processed';
--> statement-breakpoint
SELECT app_enable_tenant_rls('form_submissions'::regclass);
--> statement-breakpoint
REVOKE DELETE ON form_submissions FROM kynetic_app, kynetic_worker;
