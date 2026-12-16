-- SPEC-2-03 and SPEC-2-06: reminder settings and schedule, manage links, no-show follow-up settings.
CREATE TABLE booking_reminder_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  confirmation_enabled boolean NOT NULL DEFAULT true,
  offsets_minutes int[] NOT NULL DEFAULT '{1440,120}'
    CHECK (cardinality(offsets_minutes) <= 4 AND 15 <= ALL (offsets_minutes) AND 20160 >= ALL (offsets_minutes)),
  channel_preference text NOT NULL DEFAULT 'sms_then_email'
    CHECK (channel_preference IN ('sms_then_email','email_only','sms_only')),
  templates jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE appointment_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  appointment_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('confirmation','reminder','cancelled','rescheduled','no_show_rebook')),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','skipped','failed','cancelled')),
  skip_reason text,
  channel text CHECK (channel IN ('sms','email')),
  message_id uuid,
  attempts int NOT NULL DEFAULT 0,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id) ON DELETE CASCADE,
  UNIQUE (appointment_id, kind, due_at)
);
--> statement-breakpoint
CREATE INDEX appointment_reminders_due_idx ON appointment_reminders (tenant_id, status, due_at);
--> statement-breakpoint
CREATE TABLE booking_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  appointment_id uuid NOT NULL,
  purpose text NOT NULL DEFAULT 'manage' CHECK (purpose IN ('manage','rebook')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  use_count int NOT NULL DEFAULT 0,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE booking_followup_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  rebook_enabled boolean NOT NULL DEFAULT false,
  rebook_delay_minutes int NOT NULL DEFAULT 60 CHECK (rebook_delay_minutes BETWEEN 15 AND 4320),
  rebook_template text,
  auto_close_enabled boolean NOT NULL DEFAULT false,
  auto_close_grace_minutes int NOT NULL DEFAULT 120 CHECK (auto_close_grace_minutes BETWEEN 30 AND 1440),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY[
  'booking_reminder_settings','appointment_reminders','booking_links','booking_followup_settings'
]::regclass[]) AS t;
--> statement-breakpoint
ALTER TABLE appointments ADD COLUMN status_changed_at timestamptz, ADD COLUMN status_changed_by uuid;
--> statement-breakpoint
ALTER TABLE appointments DISABLE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE appointments SET status_changed_at = updated_at WHERE status <> 'scheduled';
--> statement-breakpoint
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION appointments_status_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_changed_at := now();
    NEW.status_changed_by := app_user_id();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER appointments_status_stamp BEFORE UPDATE ON appointments
  FOR EACH ROW EXECUTE FUNCTION appointments_status_stamp();
--> statement-breakpoint
-- Token lookup for public manage links. Returns ids only; the caller then works under tenant context.
-- Runs as kynetic_rollup (BYPASSRLS). An expired, revoked or unknown token returns no row.
GRANT SELECT ON booking_links TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public_resolve_booking_link(p_token_hash text, p_now timestamptz DEFAULT now())
RETURNS TABLE (tenant_id uuid, appointment_id uuid, link_id uuid, purpose text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.tenant_id, l.appointment_id, l.id, l.purpose FROM booking_links l
   WHERE l.token_hash = p_token_hash AND l.revoked_at IS NULL AND l.expires_at > p_now
     AND app_role() IN ('system', 'public_booking') $$;
--> statement-breakpoint
ALTER FUNCTION public_resolve_booking_link(text, timestamptz) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_resolve_booking_link(text, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_resolve_booking_link(text, timestamptz) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
