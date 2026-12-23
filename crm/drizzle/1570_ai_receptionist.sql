-- SPEC-S4-A2: AI receptionist, inbound only. Settings, a call log and an ordered transcript, all tenant data
-- under forced RLS. No provider is called from here and no tenant is switched on. Calls and lines are never
-- deleted by the app roles (client deletion runs as kynetic_rollup).
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE keys text;
BEGIN
  -- keep every key another step has already added, and add ours
  SELECT string_agg(quote_literal(k), ',') INTO keys
  FROM (SELECT module_key AS k FROM module_catalog UNION SELECT 'ai_receptionist') s;
  ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
  EXECUTE 'ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (' || keys || '))';
END $$;
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('ai_receptionist', 'AI receptionist', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE receptionist_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT false,
  answer_mode text NOT NULL DEFAULT 'after_hours_only'
    CHECK (answer_mode IN ('after_hours_only','overflow','always')),
  greeting text NOT NULL DEFAULT 'Thanks for calling. I am the automated assistant. How can I help?'
    CHECK (length(btrim(greeting)) BETWEEN 5 AND 300),
  may_say text CHECK (may_say IS NULL OR length(may_say) <= 1000),
  handoff_number_e164 text CHECK (handoff_number_e164 IS NULL OR handoff_number_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  escalation_keywords text[] NOT NULL
    DEFAULT ARRAY['emergency','flooding','fire','gas','injury','hurt','911','lawyer','sue'],
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('receptionist_settings'::regclass);
--> statement-breakpoint
REVOKE DELETE ON receptionist_settings FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE POLICY receptionist_settings_owner_insert ON receptionist_settings AS RESTRICTIVE FOR INSERT
  WITH CHECK (app_role() IN ('owner','admin') AND tenant_id = app_tenant_id());
--> statement-breakpoint
CREATE POLICY receptionist_settings_owner_update ON receptionist_settings AS RESTRICTIVE FOR UPDATE
  USING (app_role() IN ('owner','admin') AND tenant_id = app_tenant_id())
  WITH CHECK (app_role() IN ('owner','admin') AND tenant_id = app_tenant_id());
--> statement-breakpoint
CREATE TABLE receptionist_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider_call_id text NOT NULL CHECK (length(provider_call_id) BETWEEN 1 AND 200),
  caller_e164 text CHECK (caller_e164 IS NULL OR caller_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  outcome text NOT NULL CHECK (outcome IN ('answered','handed_off','needs_callback')),
  handoff_reason text CHECK (handoff_reason IS NULL OR length(handoff_reason) <= 200),
  reviewed_at timestamptz,
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider_call_id),
  UNIQUE (tenant_id, id),
  CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL))
);
--> statement-breakpoint
CREATE INDEX receptionist_calls_needs_person_idx ON receptionist_calls (tenant_id, started_at)
  WHERE outcome <> 'answered' AND reviewed_at IS NULL;
--> statement-breakpoint
SELECT app_enable_tenant_rls('receptionist_calls'::regclass);
--> statement-breakpoint
REVOKE DELETE ON receptionist_calls FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE TABLE receptionist_transcript_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  call_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq >= 0),
  speaker text NOT NULL CHECK (speaker IN ('caller','assistant','system')),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (call_id, seq),
  FOREIGN KEY (tenant_id, call_id) REFERENCES receptionist_calls (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('receptionist_transcript_lines'::regclass);
--> statement-breakpoint
REVOKE DELETE, UPDATE ON receptionist_transcript_lines FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
-- Client deletion (SPEC-7-08) removes every tenant table's rows as kynetic_rollup.
GRANT SELECT, DELETE ON receptionist_settings, receptionist_calls, receptionist_transcript_lines TO kynetic_rollup;
