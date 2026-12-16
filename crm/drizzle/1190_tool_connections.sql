-- Per-client tool connections (SPEC-COMP, DN-24). One Composio user per client; the portal stores ids
-- and status only (Composio holds OAuth tokens). Default is no tools; send-class tools can never be enabled.
CREATE TABLE client_tool_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  composio_user_id text NOT NULL CHECK (composio_user_id = 'kyn_' || tenant_id::text),
  toolkit text NOT NULL CHECK (length(btrim(toolkit)) BETWEEN 1 AND 60),
  connected_account_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'needs_reconnect', 'revoked', 'failed')),
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 300),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, toolkit),
  UNIQUE (composio_user_id, toolkit)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('client_tool_connections'::regclass);
--> statement-breakpoint
CREATE TABLE client_allowed_tools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  toolkit text NOT NULL,
  tool_slug text NOT NULL CHECK (length(btrim(tool_slug)) BETWEEN 1 AND 120),
  access text NOT NULL CHECK (access IN ('read', 'write')),
  enabled boolean NOT NULL DEFAULT false,
  enabled_by uuid REFERENCES users(id) ON DELETE SET NULL,
  enabled_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, tool_slug)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('client_allowed_tools'::regclass);
--> statement-breakpoint
-- Platform-level review of every tool. A tool with no row is treated as 'send' (blocked).
CREATE TABLE tool_catalog_snapshot (
  tool_slug text PRIMARY KEY CHECK (length(btrim(tool_slug)) BETWEEN 1 AND 120),
  toolkit text NOT NULL,
  access_class text NOT NULL CHECK (access_class IN ('read', 'write', 'send')),
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  composio_version text
);
--> statement-breakpoint
ALTER TABLE tool_catalog_snapshot ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tool_catalog_snapshot FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tool_catalog_read ON tool_catalog_snapshot FOR SELECT TO kynetic_app, kynetic_worker USING (true);
--> statement-breakpoint
CREATE POLICY tool_catalog_admin_insert ON tool_catalog_snapshot FOR INSERT TO kynetic_app
  WITH CHECK (app_role() = 'admin' AND app_tenant_id() IS NULL AND NOT app_read_only());
--> statement-breakpoint
CREATE POLICY tool_catalog_admin_update ON tool_catalog_snapshot FOR UPDATE TO kynetic_app
  USING (app_role() = 'admin' AND app_tenant_id() IS NULL AND NOT app_read_only())
  WITH CHECK (app_role() = 'admin' AND app_tenant_id() IS NULL AND NOT app_read_only());
--> statement-breakpoint
REVOKE ALL ON tool_catalog_snapshot FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT ON tool_catalog_snapshot TO kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT INSERT, UPDATE ON tool_catalog_snapshot TO kynetic_app;
--> statement-breakpoint
-- Per-day call counter for the per-client cap (SPEC-COMP rule 8). Stands in for run-step counting until O-1 lands.
CREATE TABLE tool_call_usage (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  day date NOT NULL,
  calls integer NOT NULL DEFAULT 0 CHECK (calls >= 0),
  PRIMARY KEY (tenant_id, day)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('tool_call_usage'::regclass);
