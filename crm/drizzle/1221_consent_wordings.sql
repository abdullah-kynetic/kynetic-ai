-- SPEC-5-02: immutable consent wordings, and the evidence columns on consents.
CREATE TABLE consent_wordings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  key text NOT NULL CHECK (key ~ '^[a-z0-9_]{3,40}$'),
  version int NOT NULL CHECK (version >= 1),
  channel text NOT NULL CHECK (channel IN ('phone_call','sms','email')),
  text text NOT NULL CHECK (length(text) BETWEEN 20 AND 1500),
  text_sha256 text NOT NULL DEFAULT '',
  required_elements jsonb NOT NULL DEFAULT '{}',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key, version),
  UNIQUE (id, tenant_id)
);
--> statement-breakpoint
-- The hash is computed here so it can never disagree with the text.
CREATE OR REPLACE FUNCTION consent_wordings_hash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.text_sha256 := encode(sha256(convert_to(NEW.text, 'UTF8')), 'hex');
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER consent_wordings_hash BEFORE INSERT ON consent_wordings
  FOR EACH ROW EXECUTE FUNCTION consent_wordings_hash();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION consent_wordings_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'consent_wordings are append only' USING ERRCODE = 'integrity_constraint_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER consent_wordings_no_change BEFORE UPDATE OR DELETE ON consent_wordings
  FOR EACH ROW EXECUTE FUNCTION consent_wordings_no_change();
--> statement-breakpoint
SELECT app_enable_tenant_rls('consent_wordings'::regclass);
--> statement-breakpoint
REVOKE UPDATE, DELETE ON consent_wordings FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
-- A form version may only pin wordings of its own tenant (ISO-5-02-pin).
CREATE OR REPLACE FUNCTION form_versions_pin_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF cardinality(NEW.consent_wording_ids) > 0 AND (
    SELECT count(*) FROM consent_wordings w
     WHERE w.id = ANY(NEW.consent_wording_ids) AND w.tenant_id = NEW.tenant_id
  ) <> cardinality(NEW.consent_wording_ids) THEN
    RAISE EXCEPTION 'form_versions: consent wording does not belong to this tenant' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER form_versions_pin_check BEFORE INSERT OR UPDATE ON form_versions
  FOR EACH ROW EXECUTE FUNCTION form_versions_pin_check();
--> statement-breakpoint
ALTER TABLE consents
  ADD COLUMN page_url text CHECK (page_url IS NULL OR length(page_url) <= 2000),
  ADD COLUMN form_version_id uuid,
  ADD COLUMN wording_id uuid,
  ADD COLUMN user_agent text CHECK (user_agent IS NULL OR length(user_agent) <= 300);
--> statement-breakpoint
ALTER TABLE consents
  ADD CONSTRAINT consents_form_version_fkey FOREIGN KEY (form_version_id, tenant_id)
    REFERENCES form_versions (id, tenant_id) ON DELETE RESTRICT,
  ADD CONSTRAINT consents_wording_fkey FOREIGN KEY (wording_id, tenant_id)
    REFERENCES consent_wordings (id, tenant_id) ON DELETE RESTRICT;
--> statement-breakpoint
-- Hosted-form rows (source 'portal_form') must carry full evidence. Rows from the signed lead webhook
-- keep source 'form' and are not affected.
ALTER TABLE consents ADD CONSTRAINT consents_portal_form_evidence CHECK (
  source <> 'portal_form' OR (
    captured_text IS NOT NULL AND wording_id IS NOT NULL AND ip IS NOT NULL AND form_version_id IS NOT NULL));
--> statement-breakpoint
CREATE INDEX consents_wording_idx ON consents (tenant_id, wording_id) WHERE wording_id IS NOT NULL;
