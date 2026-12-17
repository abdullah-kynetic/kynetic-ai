-- SPEC-6-08 mobile field mode (T6-C). Adds the `field_mode` module, three tenant tables with forced RLS
-- (notes, photos, sign-offs) and nothing else. Every field row carries a device-made client_uuid so a
-- retried sync never creates a second row. No tenant is switched on by this migration.
-- module_catalog is under FORCE ROW LEVEL SECURITY, so FORCE is lifted for this transaction and put back,
-- the same way 1097 did it.
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
--> statement-breakpoint
ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (
  'platform','alex_core','quote_followup','after_hours','missed_call_textback',
  'reactivation','opm','followup_bundle','crm','shop_ops','forms','surveys','sites','field_mode'));
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('field_mode', 'Mobile field mode', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE field_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  appointment_id uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('typed', 'voice_draft', 'voice_confirmed')),
  body text NOT NULL CHECK (length(body) <= 10000),
  audio_key text,
  client_uuid uuid NOT NULL,
  device_created_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, client_uuid)
);
--> statement-breakpoint
CREATE INDEX field_notes_appointment_idx ON field_notes (tenant_id, appointment_id, created_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls('field_notes'::regclass);
--> statement-breakpoint
CREATE TABLE field_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  appointment_id uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  storage_key text NOT NULL,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes integer NOT NULL CHECK (bytes > 0 AND bytes <= 15728640),
  caption text CHECK (caption IS NULL OR length(caption) <= 500),
  taken_at timestamptz,
  client_uuid uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, client_uuid)
);
--> statement-breakpoint
CREATE INDEX field_photos_appointment_idx ON field_photos (tenant_id, appointment_id, created_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls('field_photos'::regclass);
--> statement-breakpoint
-- A sign-off is evidence that the visit was completed, not a contract signature (e-sign stays the contract flow).
CREATE TABLE field_signoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  appointment_id uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  signer_name text NOT NULL CHECK (length(btrim(signer_name)) BETWEEN 1 AND 200),
  signature_key text,
  statement_text text NOT NULL CHECK (length(btrim(statement_text)) BETWEEN 1 AND 2000),
  signed_at timestamptz NOT NULL DEFAULT now(),
  device_created_at timestamptz,
  client_uuid uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, client_uuid)
);
--> statement-breakpoint
CREATE INDEX field_signoffs_appointment_idx ON field_signoffs (tenant_id, appointment_id);
--> statement-breakpoint
SELECT app_enable_tenant_rls('field_signoffs'::regclass);
