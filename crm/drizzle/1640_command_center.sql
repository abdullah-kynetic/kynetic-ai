-- Command Center: the admin's own task lists, repeating tasks, a change log, and one scoped token per agent.
-- Additive only. Every table belongs to the agency workspace tenant. Admin session or an agent token
-- (system role in the agency tenant) can read and write; nobody else sees a row. No seed rows.
CREATE TABLE cc_task_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  owner_kind text NOT NULL DEFAULT 'me' CHECK (owner_kind IN ('me','agent')),
  owner_agent text CHECK (owner_agent IS NULL OR length(owner_agent) BETWEEN 1 AND 40),
  link_kind text CHECK (link_kind IN ('client','lead')),
  link_id uuid,
  link_label text CHECK (link_label IS NULL OR length(link_label) <= 120),
  cadence text NOT NULL CHECK (cadence IN ('daily','weekly','monthly')),
  weekdays smallint[] NOT NULL DEFAULT '{}',
  month_day smallint,
  active boolean NOT NULL DEFAULT true,
  created_on date NOT NULL,
  last_period_start date,
  created_by_kind text NOT NULL CHECK (created_by_kind IN ('user','agent')),
  created_by_label text NOT NULL CHECK (length(created_by_label) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((owner_kind = 'agent') = (owner_agent IS NOT NULL)),
  CHECK ((link_kind IS NULL) = (link_id IS NULL)),
  CHECK (cadence <> 'weekly' OR (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[0,1,2,3,4,5,6]::smallint[])),
  CHECK (cadence <> 'monthly' OR (month_day BETWEEN 1 AND 31))
);
--> statement-breakpoint
CREATE TABLE cc_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  horizon text NOT NULL CHECK (horizon IN ('today','week','month')),
  due_on date,
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  owner_kind text NOT NULL DEFAULT 'me' CHECK (owner_kind IN ('me','agent')),
  owner_agent text CHECK (owner_agent IS NULL OR length(owner_agent) BETWEEN 1 AND 40),
  link_kind text CHECK (link_kind IN ('client','lead')),
  link_id uuid,
  link_label text CHECK (link_label IS NULL OR length(link_label) <= 120),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  done_at timestamptz,
  done_by_label text CHECK (done_by_label IS NULL OR length(done_by_label) <= 80),
  sort_order integer NOT NULL DEFAULT 0,
  template_id uuid,
  created_by_kind text NOT NULL CHECK (created_by_kind IN ('user','agent','system')),
  created_by_label text NOT NULL CHECK (length(created_by_label) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, template_id) REFERENCES cc_task_templates (tenant_id, id) ON DELETE RESTRICT,
  CHECK ((owner_kind = 'agent') = (owner_agent IS NOT NULL)),
  CHECK ((link_kind IS NULL) = (link_id IS NULL)),
  CHECK ((status = 'done') = (done_at IS NOT NULL))
);
--> statement-breakpoint
-- A repeating task makes at most one copy per due day, so a refill that runs twice changes nothing.
CREATE UNIQUE INDEX cc_tasks_template_due ON cc_tasks (template_id, due_on) WHERE template_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX cc_tasks_open_idx ON cc_tasks (tenant_id, horizon, sort_order, created_at) WHERE status = 'open' AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX cc_tasks_done_idx ON cc_tasks (tenant_id, done_at DESC) WHERE status = 'done';
--> statement-breakpoint
CREATE TABLE cc_agent_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
  agent_name text NOT NULL CHECK (agent_name ~ '^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$'),
  prefix text NOT NULL UNIQUE CHECK (prefix ~ '^[0-9a-f]{16}$'),
  key_hash text NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] NOT NULL DEFAULT ARRAY['tasks']::text[] CHECK (cardinality(scopes) >= 1 AND scopes <@ ARRAY['tasks']::text[]),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (tenant_id, id)
);
--> statement-breakpoint
-- One live token per agent name.
CREATE UNIQUE INDEX cc_agent_tokens_one_live ON cc_agent_tokens (tenant_id, lower(agent_name)) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE TABLE cc_task_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
  task_id uuid,
  template_id uuid,
  action text NOT NULL CHECK (action IN ('create','update','complete','reopen','reorder','delete','refill','template_create','template_update','template_delete')),
  actor_kind text NOT NULL CHECK (actor_kind IN ('user','agent','system')),
  actor_label text NOT NULL CHECK (length(actor_label) BETWEEN 1 AND 80),
  actor_agent_id uuid,
  actor_user_id uuid,
  before jsonb,
  after jsonb,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, task_id) REFERENCES cc_tasks (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, template_id) REFERENCES cc_task_templates (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, actor_agent_id) REFERENCES cc_agent_tokens (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX cc_task_events_task_idx ON cc_task_events (tenant_id, task_id, at DESC);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['cc_task_templates','cc_tasks','cc_agent_tokens','cc_task_events']::regclass[]) AS t;
--> statement-breakpoint
-- Admin or the system role (agent API) in the agency tenant only. Anyone else, including other roles in
-- the same tenant, sees nothing.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cc_task_templates','cc_tasks','cc_agent_tokens','cc_task_events'] LOOP
    EXECUTE format($p$CREATE POLICY %1$s_admin_only ON %1$I AS RESTRICTIVE
      USING (app_role() IN ('admin','system') AND tenant_id = app_tenant_id())
      WITH CHECK (app_role() IN ('admin','system') AND tenant_id = app_tenant_id())$p$, t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Tokens are only made and revoked by a signed-in admin, never by an agent token.
CREATE POLICY cc_agent_tokens_admin_write ON cc_agent_tokens AS RESTRICTIVE FOR INSERT
  WITH CHECK (app_role() = 'admin' AND tenant_id = app_tenant_id() AND app_user_id() IS NOT NULL);
--> statement-breakpoint
CREATE POLICY cc_agent_tokens_admin_update ON cc_agent_tokens AS RESTRICTIVE FOR UPDATE
  USING (app_role() = 'admin' AND tenant_id = app_tenant_id() AND app_user_id() IS NOT NULL)
  WITH CHECK (app_role() = 'admin' AND tenant_id = app_tenant_id() AND app_user_id() IS NOT NULL);
--> statement-breakpoint
-- History is kept: no deletes anywhere, and the change log is append-only.
REVOKE DELETE ON cc_task_templates, cc_tasks, cc_agent_tokens, cc_task_events FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE UPDATE ON cc_task_events FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE UPDATE ON cc_agent_tokens FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT UPDATE (revoked_at) ON cc_agent_tokens TO kynetic_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON cc_task_templates, cc_tasks, cc_agent_tokens, cc_task_events TO kynetic_rollup;
--> statement-breakpoint
GRANT UPDATE (last_used_at) ON cc_agent_tokens TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
-- Pre-auth lookup, same shape as service_token_lookup. Returns only what the verifier needs.
CREATE FUNCTION cc_agent_token_lookup(p_prefix text)
RETURNS TABLE (id uuid, tenant_id uuid, agent_name text, key_hash text, scopes text[], revoked_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.tenant_id, t.agent_name, t.key_hash, t.scopes, t.revoked_at
  FROM cc_agent_tokens t WHERE t.prefix = p_prefix $$;
--> statement-breakpoint
CREATE FUNCTION cc_agent_token_touch(p_id uuid) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE cc_agent_tokens SET last_used_at = now() WHERE id = p_id AND revoked_at IS NULL $$;
--> statement-breakpoint
ALTER FUNCTION cc_agent_token_lookup(text) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION cc_agent_token_touch(uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION cc_agent_token_lookup(text), cc_agent_token_touch(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION cc_agent_token_lookup(text), cc_agent_token_touch(uuid) TO kynetic_app, kynetic_worker;
