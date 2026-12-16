-- T1-B / SPEC-1-07: two-way inbox. No conversations table: a thread is (tenant, contact) or (tenant, unknown number).
-- read_at is also added by 1118 (T1-A); IF NOT EXISTS keeps the two safe in either order.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS read_at timestamptz;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN IF NOT EXISTS client_key text;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN IF NOT EXISTS media jsonb;
--> statement-breakpoint
CREATE UNIQUE INDEX messages_tenant_client_key_uq ON messages (tenant_id, client_key) WHERE client_key IS NOT NULL;
--> statement-breakpoint
CREATE INDEX messages_unread_inbound_idx ON messages (tenant_id, channel, read_at)
  WHERE direction = 'inbound' AND read_at IS NULL;
--> statement-breakpoint
CREATE TABLE thread_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  contact_id uuid,
  counterpart_e164 text,
  assignee_user_id uuid,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','snoozed','closed')),
  snoozed_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT thread_assignments_key_chk CHECK ((contact_id IS NOT NULL) <> (counterpart_e164 IS NOT NULL)),
  CONSTRAINT thread_assignments_assignee_fk FOREIGN KEY (tenant_id, assignee_user_id)
    REFERENCES memberships (tenant_id, user_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX thread_assignments_contact_uq ON thread_assignments (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX thread_assignments_number_uq ON thread_assignments (tenant_id, counterpart_e164) WHERE counterpart_e164 IS NOT NULL;
--> statement-breakpoint
CREATE TABLE message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
--> statement-breakpoint
CREATE INDEX message_templates_tenant_idx ON message_templates (tenant_id) WHERE archived_at IS NULL;
--> statement-breakpoint
SELECT app_enable_tenant_rls('thread_assignments');
--> statement-breakpoint
SELECT app_enable_tenant_rls('message_templates');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON thread_assignments, message_templates TO kynetic_app, kynetic_worker;
--> statement-breakpoint
-- One row per conversation. security_invoker: messages RLS applies to the caller.
CREATE VIEW message_threads_view WITH (security_invoker = true) AS
SELECT
  m.tenant_id,
  m.contact_id,
  CASE WHEN m.contact_id IS NULL
    THEN CASE WHEN m.direction = 'inbound' THEN m.from_address ELSE m.to_address END
  END AS counterpart_e164,
  coalesce(m.contact_id::text, CASE WHEN m.direction = 'inbound' THEN m.from_address ELSE m.to_address END) AS thread_key,
  max(m.created_at) AS last_activity_at,
  count(*) FILTER (WHERE m.direction = 'inbound' AND m.read_at IS NULL) AS unread_count,
  (array_agg(m.id ORDER BY m.created_at DESC, m.id DESC))[1] AS last_message_id
FROM messages m
WHERE m.channel = 'sms'
GROUP BY m.tenant_id, m.contact_id,
  CASE WHEN m.contact_id IS NULL
    THEN CASE WHEN m.direction = 'inbound' THEN m.from_address ELSE m.to_address END END,
  coalesce(m.contact_id::text, CASE WHEN m.direction = 'inbound' THEN m.from_address ELSE m.to_address END);
--> statement-breakpoint
GRANT SELECT ON message_threads_view TO kynetic_app, kynetic_worker;
