-- SPEC-SEO addendum: local rank grid and Google Business Profile checklist. Tracking tables only; no provider is
-- called and nothing is sent. The feature is behind RANK_GRID_ENABLED (off by default). Paid rank lookups are
-- behind RANK_GRID_PAID_PROVIDER_ENABLED (off by default) and a per-client budget in rank_grid_settings.
-- Rollback: drop gbp_checklist_items, rank_grid_points, rank_grid_runs, rank_grid_settings in that order.
CREATE TABLE rank_grid_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  paid_enabled boolean NOT NULL DEFAULT false,
  max_lookups_per_run integer NOT NULL DEFAULT 0 CHECK (max_lookups_per_run BETWEEN 0 AND 1000),
  max_lookups_per_month integer NOT NULL DEFAULT 0 CHECK (max_lookups_per_month BETWEEN 0 AND 100000),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id)
);
--> statement-breakpoint
CREATE TABLE rank_grid_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  keyword text NOT NULL CHECK (length(btrim(keyword)) BETWEEN 1 AND 120),
  business_name text NOT NULL DEFAULT '' CHECK (length(business_name) <= 160),
  grid_shape text NOT NULL CHECK (grid_shape IN ('hex','square','custom')),
  point_count integer NOT NULL CHECK (point_count BETWEEN 1 AND 200),
  radius_miles numeric(6,2) NOT NULL CHECK (radius_miles > 0 AND radius_miles <= 100),
  center_lat double precision NOT NULL CHECK (center_lat BETWEEN -90 AND 90),
  center_lng double precision NOT NULL CHECK (center_lng BETWEEN -180 AND 180),
  depth integer NOT NULL DEFAULT 20 CHECK (depth BETWEEN 1 AND 100),
  ran_on date NOT NULL,
  source text NOT NULL CHECK (source IN ('sample','import','paid')),
  provider text NOT NULL CHECK (length(btrim(provider)) BETWEEN 1 AND 60),
  is_sample boolean NOT NULL,
  paid_lookups integer NOT NULL DEFAULT 0 CHECK (paid_lookups >= 0),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (is_sample = (source = 'sample')),
  CHECK (paid_lookups = 0 OR source = 'paid'),
  UNIQUE (tenant_id, id)
);
--> statement-breakpoint
CREATE INDEX rank_grid_runs_tenant_idx ON rank_grid_runs (tenant_id, ran_on DESC, created_at DESC);
--> statement-breakpoint
CREATE TABLE rank_grid_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  run_id uuid NOT NULL,
  point_index integer NOT NULL CHECK (point_index >= 0),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  status text NOT NULL CHECK (status IN ('ranked','not_found','incomplete')),
  rank integer CHECK (rank BETWEEN 1 AND 100),
  UNIQUE (tenant_id, run_id, point_index),
  CHECK ((status = 'ranked') = (rank IS NOT NULL)),
  FOREIGN KEY (tenant_id, run_id) REFERENCES rank_grid_runs (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE gbp_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  item_key text NOT NULL CHECK (length(btrim(item_key)) BETWEEN 1 AND 60),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done','n/a')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  checked_by uuid,
  -- Name of the Kynetic person at the time, kept here because a client cannot read staff user rows.
  checked_by_name text NOT NULL DEFAULT '' CHECK (length(checked_by_name) <= 120),
  checked_at timestamptz,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, item_key),
  UNIQUE (tenant_id, id),
  CHECK ((checked_by IS NULL) = (checked_at IS NULL))
);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['rank_grid_settings','rank_grid_runs','rank_grid_points','gbp_checklist_items']::regclass[]) AS t;
--> statement-breakpoint
GRANT SELECT, DELETE ON rank_grid_settings, rank_grid_runs, rank_grid_points, gbp_checklist_items TO kynetic_rollup;
