-- SPEC-5-06 (T5-C). Files a visitor attaches to a hosted form. The object lives in storage under
-- <tenant_id>/forms/<form_id>/<file_id>.<ext>; this row is its record. A purged file keeps its row as a
-- tombstone with no name and no key.
CREATE TABLE form_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  form_id uuid NOT NULL,
  submission_id uuid,
  contact_id uuid,
  field_key text NOT NULL CHECK (field_key ~ '^[a-z][a-z0-9_]{0,39}$'),
  storage_key text UNIQUE,
  original_name text CHECK (original_name IS NULL OR length(original_name) <= 120),
  detected_type text NOT NULL
    CHECK (detected_type IN ('image/jpeg','image/png','image/webp','image/heic','application/pdf')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status text NOT NULL DEFAULT 'pending'
    CHECK (scan_status IN ('pending','clean','infected','scan_failed','skipped')),
  scanned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  purge_after timestamptz NOT NULL,
  purged_at timestamptz,
  UNIQUE (id, tenant_id),
  CHECK ((purged_at IS NULL) = (storage_key IS NOT NULL AND original_name IS NOT NULL)),
  FOREIGN KEY (form_id, tenant_id) REFERENCES forms (id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (submission_id, tenant_id) REFERENCES form_submissions (id, tenant_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX form_files_submission_idx ON form_files (tenant_id, submission_id);
--> statement-breakpoint
CREATE INDEX form_files_purge_idx ON form_files (tenant_id, purge_after) WHERE purged_at IS NULL;
--> statement-breakpoint
SELECT app_enable_tenant_rls('form_files'::regclass);
--> statement-breakpoint
REVOKE DELETE ON form_files FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
-- Only the worker changes a file row: the scan result, the contact link and the purge tombstone.
REVOKE UPDATE ON form_files FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT UPDATE (scan_status, scanned_at, contact_id, purged_at, storage_key, original_name) ON form_files TO kynetic_worker;
