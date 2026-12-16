-- SPEC-1-09 (T1-D): a tenant may narrow the contact window (never widen it) and a text blocked by quiet hours is held.
CREATE TABLE tenant_quiet_hours (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  quiet_start_minute int NOT NULL CHECK (quiet_start_minute >= 480),
  quiet_end_minute int NOT NULL CHECK (quiet_end_minute <= 1260),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (quiet_start_minute < quiet_end_minute)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('tenant_quiet_hours'::regclass);
--> statement-breakpoint
CREATE TABLE held_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  contact_id uuid NOT NULL,
  channel text NOT NULL DEFAULT 'sms' CHECK (channel = 'sms'),
  module text NOT NULL,
  purpose text,
  body text NOT NULL,
  idempotency_key text NOT NULL,
  release_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'held' CHECK (status IN ('held','released','expired','cancelled','failed')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX held_sends_due_idx ON held_sends (release_at) WHERE status = 'held';
--> statement-breakpoint
SELECT app_enable_tenant_rls('held_sends'::regclass);
