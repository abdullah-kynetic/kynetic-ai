-- SPEC-1-08 (T1-D): missed-call text-back v2. Settings, and one row per (caller, window) so a caller is texted once.
CREATE TABLE tenant_missed_call_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT false,
  body text CHECK (body IS NULL OR length(body) <= 320),
  delay_seconds int NOT NULL DEFAULT 60 CHECK (delay_seconds BETWEEN 0 AND 900),
  window_minutes int NOT NULL DEFAULT 240 CHECK (window_minutes BETWEEN 15 AND 1440),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('tenant_missed_call_settings'::regclass);
--> statement-breakpoint
CREATE TABLE missed_call_textbacks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  call_id uuid NOT NULL,
  caller_e164 text NOT NULL,
  contact_id uuid,
  window_start timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('scheduled','sent','blocked','skipped','failed','cancelled')),
  skip_reason text,
  message_id uuid,
  scheduled_for timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, caller_e164, window_start),
  UNIQUE (tenant_id, call_id)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('missed_call_textbacks'::regclass);
