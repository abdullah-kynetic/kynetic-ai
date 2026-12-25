-- Demo generator (DEMO_GENERATOR_ENABLED, off by default). Demo clients are their own platform-level
-- tables with no tenant_id and no tenants row, so they can never appear in real client lists, billing,
-- reports or command center numbers, and no module, provider or outbound path can reach them.
CREATE TABLE demo_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  share_token text NOT NULL CHECK (share_token ~ '^[a-f0-9]{32}$'),
  business_name text NOT NULL CHECK (length(btrim(business_name)) BETWEEN 1 AND 160),
  website_url text NOT NULL CHECK (length(website_url) BETWEEN 4 AND 500),
  metro text NOT NULL CHECK (length(btrim(metro)) BETWEEN 1 AND 80),
  prospect_id uuid,
  custom_values jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(custom_values) = 'object' AND pg_column_size(custom_values) <= 524288),
  main_problem text NOT NULL CHECK (main_problem ~ '^P([1-9]|1[0-4])$'),
  second_problem text CHECK (second_problem IS NULL OR second_problem ~ '^P([1-9]|1[0-4])$'),
  systems text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','queued','checking_brand','needs_brand_review','building','ready','failed','expired','archived')),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  build_brief text NOT NULL DEFAULT '',
  build_log text NOT NULL DEFAULT '' CHECK (length(build_log) <= 200000),
  outputs jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(outputs) = 'object' AND pg_column_size(outputs) <= 1048576),
  is_sample boolean NOT NULL DEFAULT false,
  problem_card jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(problem_card) = 'object'),
  batch_number integer CHECK (batch_number IS NULL OR batch_number >= 1),
  scan_rank integer CHECK (scan_rank IS NULL OR scan_rank >= 1),
  brand_confidence text CHECK (brand_confidence IS NULL OR brand_confidence IN ('high','medium','low','not_checked')),
  brand_reason text CHECK (brand_reason IS NULL OR length(brand_reason) <= 1000),
  loom_url text CHECK (loom_url IS NULL OR length(loom_url) <= 500),
  notes text CHECK (notes IS NULL OR length(notes) <= 4000),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX demo_clients_status_idx ON demo_clients (status, created_at DESC);
--> statement-breakpoint
CREATE TABLE demo_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo_id uuid NOT NULL REFERENCES demo_clients(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  module text NOT NULL CHECK (length(module) BETWEEN 1 AND 60),
  device text NOT NULL CHECK (device IN ('desktop','mobile','tablet','unknown'))
);
--> statement-breakpoint
CREATE INDEX demo_views_demo_idx ON demo_views (demo_id, viewed_at DESC);
--> statement-breakpoint
CREATE TABLE demo_build_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo_id uuid NOT NULL REFERENCES demo_clients(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','waiting_for_reset','done','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  worker text CHECK (worker IS NULL OR length(worker) <= 80),
  started_at timestamptz,
  ended_at timestamptz,
  heartbeat_at timestamptz,
  error text CHECK (error IS NULL OR length(error) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- One build at a time on the subscription: the database refuses a second running job.
CREATE UNIQUE INDEX demo_build_jobs_one_running ON demo_build_jobs ((true)) WHERE status = 'running';
--> statement-breakpoint
CREATE UNIQUE INDEX demo_build_jobs_one_open_per_demo ON demo_build_jobs (demo_id)
  WHERE status IN ('queued','running','waiting_for_reset');
--> statement-breakpoint
CREATE INDEX demo_build_jobs_next_idx ON demo_build_jobs (status, next_attempt_at);
--> statement-breakpoint
CREATE TABLE demo_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo_id uuid REFERENCES demo_clients(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('demo_ready','needs_brand_review','build_failed')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 4000),
  link text CHECK (link IS NULL OR length(link) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
--> statement-breakpoint
CREATE INDEX demo_notifications_idx ON demo_notifications (read_at, created_at DESC);
--> statement-breakpoint
REVOKE ALL ON demo_clients, demo_views, demo_build_jobs, demo_notifications FROM kynetic_auth;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['demo_clients','demo_views','demo_build_jobs','demo_notifications'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    -- Kynetic staff (no tenant): the admin pages.
    EXECUTE format($p$CREATE POLICY staff_all ON %I FOR ALL TO kynetic_app
      USING (app_role() IN ('admin','va') AND app_tenant_id() IS NULL AND NOT app_read_only())
      WITH CHECK (app_role() IN ('admin','va') AND app_tenant_id() IS NULL AND NOT app_read_only())$p$, t);
    -- The system role: the public share page and the worker endpoints.
    EXECUTE format($p$CREATE POLICY system_all ON %I FOR ALL TO kynetic_worker
      USING (app_role() = 'system') WITH CHECK (app_role() = 'system')$p$, t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Nothing is ever hard-deleted by the app; demos are archived.
REVOKE DELETE ON demo_clients, demo_build_jobs, demo_notifications FROM kynetic_app, kynetic_worker;
