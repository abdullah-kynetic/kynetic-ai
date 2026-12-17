-- SPEC-6-02: email broadcasts. Adds the `email_marketing` module, the broadcast and recipient tables,
-- and messages.broadcast_id. Additive; sends stay behind EMAIL_BROADCASTS_ENABLED and the outbound gate.
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE keys text;
BEGIN
  -- keep every key another phase has already added, and add ours
  SELECT string_agg(quote_literal(k), ',') INTO keys
  FROM (SELECT module_key AS k FROM module_catalog UNION SELECT 'email_marketing') s;
  ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
  EXECUTE 'ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (' || keys || '))';
END $$;
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('email_marketing', 'Email marketing', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE email_broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 200),
  preheader text CHECK (preheader IS NULL OR length(preheader) <= 200),
  template_id uuid,
  body_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  sender_id uuid NOT NULL REFERENCES email_senders(id) ON DELETE RESTRICT,
  segment jsonb NOT NULL DEFAULT '{}'::jsonb,
  segment_count_preview integer,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','sending','paused','sent','cancelled','failed')),
  pause_reason text,
  scheduled_at timestamptz,
  throttle_per_hour integer NOT NULL DEFAULT 500 CHECK (throttle_per_hour BETWEEN 1 AND 5000),
  test_sent_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  failed_batches integer NOT NULL DEFAULT 0,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX email_broadcasts_status_idx ON email_broadcasts (tenant_id, status, scheduled_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls('email_broadcasts'::regclass);
--> statement-breakpoint
REVOKE DELETE ON email_broadcasts FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE TABLE email_broadcast_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  broadcast_id uuid NOT NULL REFERENCES email_broadcasts(id) ON DELETE RESTRICT,
  contact_id uuid NOT NULL,
  address text NOT NULL CHECK (address = lower(address)),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','delivered','bounced','complained','skipped','failed')),
  skip_reason text,
  message_id uuid,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (broadcast_id, contact_id)
);
--> statement-breakpoint
CREATE INDEX email_broadcast_recipients_status_idx ON email_broadcast_recipients (broadcast_id, status);
--> statement-breakpoint
SELECT app_enable_tenant_rls('email_broadcast_recipients'::regclass);
--> statement-breakpoint
REVOKE DELETE ON email_broadcast_recipients FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN broadcast_id uuid;
--> statement-breakpoint
CREATE INDEX messages_broadcast_idx ON messages (broadcast_id) WHERE broadcast_id IS NOT NULL;
