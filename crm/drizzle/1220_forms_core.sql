-- SPEC-5-01: forms and immutable form versions. The `forms` module is added to the module check.
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
--> statement-breakpoint
ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (
  'platform','alex_core','quote_followup','after_hours','missed_call_textback',
  'reactivation','opm','followup_bundle','crm','shop_ops','forms'));
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('forms', 'Forms and consent capture', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind text NOT NULL DEFAULT 'lead' CHECK (kind IN ('lead','survey_link')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  published_version_id uuid,
  success_message text NOT NULL DEFAULT 'Thanks. We will be in touch.' CHECK (length(success_message) <= 500),
  redirect_url text CHECK (redirect_url IS NULL OR redirect_url ~ '^https://'),
  allowed_embed_origins text[] NOT NULL DEFAULT '{}',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX forms_slug_uq ON forms (tenant_id, slug) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE INDEX forms_status_idx ON forms (tenant_id, status);
--> statement-breakpoint
CREATE TABLE form_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  form_id uuid NOT NULL,
  version int NOT NULL CHECK (version >= 1),
  definition jsonb NOT NULL CHECK (pg_column_size(definition) <= 65536),
  definition_sha256 text,
  consent_wording_ids uuid[] NOT NULL DEFAULT '{}',
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (form_id, version),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (form_id, tenant_id) REFERENCES forms (id, tenant_id) ON DELETE RESTRICT
);
--> statement-breakpoint
ALTER TABLE forms ADD CONSTRAINT forms_published_version_fk
  FOREIGN KEY (published_version_id, tenant_id) REFERENCES form_versions (id, tenant_id);
--> statement-breakpoint
-- A published version is frozen. Editing creates version N+1.
CREATE OR REPLACE FUNCTION form_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'form_versions: published version % is immutable', OLD.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER form_versions_immutable BEFORE UPDATE OR DELETE ON form_versions
  FOR EACH ROW EXECUTE FUNCTION form_versions_immutable();
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['forms','form_versions']::regclass[]) AS t;
--> statement-breakpoint
REVOKE DELETE ON forms, form_versions FROM kynetic_app, kynetic_worker;
