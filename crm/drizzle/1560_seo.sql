-- SPEC-SEO (S4-A1): full SEO system. Tracking tables only; no provider is called and nothing is sent.
-- Rollback: drop seo_reports, seo_citations, seo_rank_snapshots, seo_keywords, seo_checklist_items in that
-- order, delete the 'seo' rows from tenant_modules and module_catalog, and rebuild the module_key check.
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE keys text;
BEGIN
  -- keep every key another phase has already added, and add ours
  SELECT string_agg(quote_literal(k), ',') INTO keys
  FROM (SELECT module_key AS k FROM module_catalog UNION SELECT 'seo') s;
  ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
  EXECUTE 'ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (' || keys || '))';
END $$;
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('seo', 'Full SEO', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE seo_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  item_key text NOT NULL CHECK (length(btrim(item_key)) BETWEEN 1 AND 60),
  category text NOT NULL CHECK (category IN ('technical','on_page','local','content','reputation')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'todo'
    CHECK (status IN ('todo','in_progress','done','needs_attention','not_applicable')),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  done_at timestamptz,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, item_key),
  UNIQUE (tenant_id, id)
);
--> statement-breakpoint
CREATE TABLE seo_keywords (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  keyword text NOT NULL CHECK (length(btrim(keyword)) BETWEEN 1 AND 120 AND keyword = lower(keyword)),
  location text NOT NULL DEFAULT '' CHECK (length(location) <= 120 AND location = lower(location)),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, keyword, location),
  UNIQUE (tenant_id, id)
);
--> statement-breakpoint
CREATE TABLE seo_rank_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  keyword_id uuid NOT NULL,
  captured_on date NOT NULL,
  position integer CHECK (position BETWEEN 1 AND 100),
  source text NOT NULL CHECK (length(btrim(source)) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, keyword_id, captured_on),
  FOREIGN KEY (tenant_id, keyword_id) REFERENCES seo_keywords (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE seo_citations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  directory text NOT NULL CHECK (length(btrim(directory)) BETWEEN 1 AND 80),
  status text NOT NULL CHECK (status IN ('listed','missing','inconsistent')),
  checked_on date NOT NULL,
  source text NOT NULL CHECK (length(btrim(source)) BETWEEN 1 AND 60),
  UNIQUE (tenant_id, directory)
);
--> statement-breakpoint
CREATE TABLE seo_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  period_start date NOT NULL CHECK (extract(day FROM period_start) = 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','reviewed')),
  summary jsonb NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  UNIQUE (tenant_id, period_start),
  CHECK ((status = 'reviewed') = (reviewed_at IS NOT NULL))
);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['seo_checklist_items','seo_keywords','seo_rank_snapshots','seo_citations','seo_reports']::regclass[]) AS t;
--> statement-breakpoint
GRANT SELECT, DELETE ON seo_checklist_items, seo_keywords, seo_rank_snapshots, seo_citations, seo_reports TO kynetic_rollup;
