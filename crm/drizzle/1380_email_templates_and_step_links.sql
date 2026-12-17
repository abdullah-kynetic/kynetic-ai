-- SPEC-6-05 and SPEC-6-03 (T6-B): email templates, click records, the frozen link map on a message,
-- the email step link on messages (exactly-once per run step), and step config. Additive only.
CREATE TABLE email_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL DEFAULT 'marketing' CHECK (kind IN ('marketing','system')),
  subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 200),
  preheader text CHECK (preheader IS NULL OR length(preheader) <= 200),
  blocks jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(blocks) = 'array'),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX email_templates_name_key ON email_templates (tenant_id, name) WHERE archived_at IS NULL;
CREATE INDEX email_templates_updated_idx ON email_templates (tenant_id, updated_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls('email_templates'::regclass);
--> statement-breakpoint
REVOKE DELETE ON email_templates FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE TABLE email_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  message_id uuid NOT NULL,
  contact_id uuid,
  url text NOT NULL CHECK (length(url) <= 2000),
  clicked_at timestamptz NOT NULL DEFAULT now(),
  user_agent_class text NOT NULL CHECK (user_agent_class IN ('human','bot','apple_proxy')),
  ip_hash text
);
--> statement-breakpoint
CREATE INDEX email_clicks_message_idx ON email_clicks (tenant_id, message_id);
CREATE INDEX email_clicks_clicked_idx ON email_clicks (tenant_id, clicked_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls('email_clicks'::regclass);
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN automation_run_id uuid;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN automation_step_key text;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN template_id uuid;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN link_map jsonb;
--> statement-breakpoint
CREATE UNIQUE INDEX messages_automation_step_key ON messages (automation_run_id, automation_step_key)
  WHERE automation_run_id IS NOT NULL AND automation_step_key IS NOT NULL;
--> statement-breakpoint
ALTER TABLE automation_steps ADD COLUMN config jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE automation_runs DROP CONSTRAINT IF EXISTS automation_runs_status_check;
--> statement-breakpoint
ALTER TABLE automation_runs ADD CONSTRAINT automation_runs_status_check CHECK (status IN ('active','completed','stopped_reply','stopped_booked','stopped_won_lost','stopped_manual','stopped_module_off','failed','cancelled'));
