-- SPEC-ER-01: estimate reminders. Per-tenant settings (off by default, opt-in per service) and the
-- reminder schedule for booked estimate visits. Nothing here sends; the worker sends only through the
-- outbound gate and only when ESTIMATE_REMINDERS_ENABLED and the tenant setting are both on.
CREATE TABLE estimate_reminder_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT false,
  service_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(service_ids) <= 20),
  offsets_minutes int[] NOT NULL DEFAULT '{1440,120}'
    CHECK (cardinality(offsets_minutes) BETWEEN 1 AND 3 AND 30 <= ALL (offsets_minutes) AND 10080 >= ALL (offsets_minutes)),
  channel_preference text NOT NULL DEFAULT 'sms_then_email'
    CHECK (channel_preference IN ('sms_then_email','email_only','sms_only')),
  prep_note text CHECK (prep_note IS NULL OR char_length(prep_note) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE estimate_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  appointment_id uuid NOT NULL,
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
  UNIQUE (appointment_id, due_at)
);
--> statement-breakpoint
CREATE INDEX estimate_reminders_due_idx ON estimate_reminders (tenant_id, status, due_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY[
  'estimate_reminder_settings','estimate_reminders'
]::regclass[]) AS t;
--> statement-breakpoint
-- Client deletion (SPEC-7-08) removes every tenant table's rows as kynetic_rollup.
GRANT SELECT, DELETE ON estimate_reminder_settings, estimate_reminders TO kynetic_rollup;
