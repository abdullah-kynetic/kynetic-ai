-- T4-C2 (SPEC-4-07, SPEC-4-09). Agent runs and their steps (tenant tables), and the platform-level eval
-- reports and recipe approvals. Recipe manifests are code (crm/src/server/agents/recipes), not rows.

-- The new model task for the first agent recipe (quote drafting). The task list is also checked in code.
ALTER TABLE llm_usage DROP CONSTRAINT llm_usage_task_check;
--> statement-breakpoint
ALTER TABLE llm_usage ADD CONSTRAINT llm_usage_task_check
  CHECK (task IN ('call_summary', 'message_draft', 'lead_brief', 'agent_quote_draft'));
--> statement-breakpoint
ALTER TABLE llm_audit DROP CONSTRAINT llm_audit_task_check;
--> statement-breakpoint
ALTER TABLE llm_audit ADD CONSTRAINT llm_audit_task_check
  CHECK (task IN ('call_summary', 'message_draft', 'lead_brief', 'agent_quote_draft'));
--> statement-breakpoint
CREATE TABLE agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  run_id uuid,
  correlation_id uuid,
  recipe_key text NOT NULL CHECK (char_length(recipe_key) <= 64),
  recipe_version integer NOT NULL CHECK (recipe_version >= 1),
  prompt_hash text NOT NULL CHECK (char_length(prompt_hash) <= 64),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running','awaiting_approval','done','failed','cancelled','capped','timed_out')),
  inputs jsonb NOT NULL CHECK (pg_column_size(inputs) < 16384),
  output jsonb CHECK (output IS NULL OR pg_column_size(output) < 32768),
  steps_used integer NOT NULL DEFAULT 0 CHECK (steps_used >= 0),
  max_steps integer NOT NULL CHECK (max_steps BETWEEN 1 AND 50),
  tokens_in integer NOT NULL DEFAULT 0,
  tokens_out integer NOT NULL DEFAULT 0,
  cost_micros bigint NOT NULL DEFAULT 0,
  requested_by uuid,
  idempotency_key text CHECK (idempotency_key IS NULL OR char_length(idempotency_key) <= 128),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  error_code text CHECK (error_code IS NULL OR char_length(error_code) <= 64)
);
--> statement-breakpoint
CREATE UNIQUE INDEX agent_runs_idem_uq ON agent_runs (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
--> statement-breakpoint
CREATE INDEX agent_runs_tenant_started_idx ON agent_runs (tenant_id, started_at DESC);
--> statement-breakpoint
SELECT app_enable_tenant_rls('agent_runs'::regclass);
--> statement-breakpoint
-- Append-only: a step is written, then only its status may move from 'started' to its end state.
CREATE TABLE agent_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_run_id uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  seq integer NOT NULL CHECK (seq >= 1),
  kind text NOT NULL CHECK (kind IN ('model','tool','check','finish')),
  tool_slug text CHECK (tool_slug IS NULL OR char_length(tool_slug) <= 120),
  input jsonb CHECK (input IS NULL OR pg_column_size(input) < 16384),
  output jsonb CHECK (output IS NULL OR pg_column_size(output) < 16384),
  llm_usage_id uuid,
  llm_audit_id uuid,
  status text NOT NULL
    CHECK (status IN ('started','ok','refused','failed','unknown','bad_output')),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_run_id, seq)
);
--> statement-breakpoint
CREATE INDEX agent_steps_tenant_run_idx ON agent_steps (tenant_id, agent_run_id, seq);
--> statement-breakpoint
SELECT app_enable_tenant_rls('agent_steps'::regclass);
--> statement-breakpoint
-- Platform tables: synthetic fixtures only, no tenant data. Everyone signed in may read; only Kynetic
-- staff in platform context (role admin) or the system role (CLI) may write.
CREATE TABLE eval_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_key text NOT NULL CHECK (char_length(recipe_key) <= 64),
  recipe_version integer NOT NULL CHECK (recipe_version >= 1),
  model text NOT NULL CHECK (char_length(model) <= 120),
  prompt_hash text NOT NULL CHECK (char_length(prompt_hash) <= 64),
  set_version integer NOT NULL CHECK (set_version >= 1),
  total integer NOT NULL CHECK (total >= 0),
  passed integer NOT NULL CHECK (passed >= 0 AND passed <= total),
  rate numeric(5,4) NOT NULL CHECK (rate >= 0 AND rate <= 1),
  threshold numeric(5,4) NOT NULL CHECK (threshold > 0 AND threshold <= 1),
  passed_threshold boolean NOT NULL,
  status text NOT NULL DEFAULT 'complete' CHECK (status IN ('complete','incomplete')),
  results jsonb NOT NULL CHECK (pg_column_size(results) < 262144),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX eval_reports_recipe_idx ON eval_reports (recipe_key, recipe_version, created_at DESC);
--> statement-breakpoint
CREATE TABLE recipe_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_key text NOT NULL CHECK (char_length(recipe_key) <= 64),
  recipe_version integer NOT NULL CHECK (recipe_version >= 1),
  eval_report_id uuid NOT NULL REFERENCES eval_reports(id) ON DELETE RESTRICT,
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid,
  revoked_at timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX recipe_approvals_live_uq ON recipe_approvals (recipe_key, recipe_version)
  WHERE revoked_at IS NULL;
--> statement-breakpoint
ALTER TABLE eval_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE eval_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY eval_reports_read ON eval_reports FOR SELECT TO kynetic_app, kynetic_worker USING (true);
--> statement-breakpoint
CREATE POLICY eval_reports_write ON eval_reports FOR INSERT TO kynetic_app, kynetic_worker
  WITH CHECK (app_tenant_id() IS NULL AND app_role() IN ('admin','system') AND NOT app_read_only());
--> statement-breakpoint
ALTER TABLE recipe_approvals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE recipe_approvals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY recipe_approvals_read ON recipe_approvals FOR SELECT TO kynetic_app, kynetic_worker USING (true);
--> statement-breakpoint
CREATE POLICY recipe_approvals_insert ON recipe_approvals FOR INSERT TO kynetic_app, kynetic_worker
  WITH CHECK (app_tenant_id() IS NULL AND app_role() = 'admin' AND NOT app_read_only());
--> statement-breakpoint
CREATE POLICY recipe_approvals_update ON recipe_approvals FOR UPDATE TO kynetic_app, kynetic_worker
  USING (app_tenant_id() IS NULL AND app_role() = 'admin' AND NOT app_read_only())
  WITH CHECK (app_tenant_id() IS NULL AND app_role() = 'admin' AND NOT app_read_only());
--> statement-breakpoint
REVOKE DELETE ON eval_reports, recipe_approvals FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE UPDATE ON eval_reports FROM kynetic_app, kynetic_worker;
