-- Problem scan (PROBLEM_SCAN_ENABLED, off by default). One row per scan of one business: the input, the
-- evidence each free passive collector stored (URL, date), the per-problem findings, the scores and the
-- problem card. Platform-level like the demo generator tables: no tenant_id, so a scan never appears in a
-- client list, report or bill, and no module, provider or outbound path can reach it. Nothing here sends.
CREATE TABLE problem_scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name text NOT NULL CHECK (length(btrim(business_name)) BETWEEN 1 AND 160),
  website_url text NOT NULL DEFAULT '' CHECK (length(website_url) <= 500),
  metro text NOT NULL CHECK (length(btrim(metro)) BETWEEN 1 AND 80),
  city text NOT NULL DEFAULT '' CHECK (length(city) <= 80),
  state text NOT NULL DEFAULT '' CHECK (state = '' OR state ~ '^[A-Z]{2}$'),
  category text NOT NULL DEFAULT '' CHECK (length(category) <= 120),
  review_count integer CHECK (review_count IS NULL OR review_count >= 0),
  rating numeric(3,2) CHECK (rating IS NULL OR rating BETWEEN 0 AND 5),
  phone_line_type text NOT NULL DEFAULT '' CHECK (phone_line_type IN ('','mobile','landline','voip','unknown')),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('lead_row','manual','prospect')),
  prospect_id uuid,
  input jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(input) = 'object' AND pg_column_size(input) <= 524288),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  error text CHECK (error IS NULL OR length(error) <= 2000),
  signals jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(signals) = 'object' AND pg_column_size(signals) <= 1048576),
  findings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(findings) = 'object'),
  fit_passed boolean NOT NULL DEFAULT false,
  fit_reasons text[] NOT NULL DEFAULT '{}',
  fit_score integer NOT NULL DEFAULT 0,
  size_signals jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(size_signals) = 'object'),
  main_problem text CHECK (main_problem IS NULL OR main_problem ~ '^P([1-9]|1[0-4])$'),
  second_problem text CHECK (second_problem IS NULL OR second_problem ~ '^P([1-9]|1[0-4])$'),
  business_score numeric(8,3) NOT NULL DEFAULT 0,
  card jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(card) = 'object'),
  created_by uuid,
  scanned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- FL and OK businesses and AM-1 Roofing are never scanned (hard rule); the app refuses first, this is the backstop.
  CHECK (state NOT IN ('FL','OK')),
  CHECK (business_name !~* 'am-?1\s+roofing')
);
--> statement-breakpoint
CREATE INDEX problem_scans_metro_idx ON problem_scans (metro, status, created_at DESC);
--> statement-breakpoint
CREATE INDEX problem_scans_prospect_idx ON problem_scans (prospect_id) WHERE prospect_id IS NOT NULL;
--> statement-breakpoint
REVOKE ALL ON problem_scans FROM kynetic_auth;
--> statement-breakpoint
ALTER TABLE problem_scans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE problem_scans FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Kynetic staff (no tenant): the admin pages.
CREATE POLICY staff_all ON problem_scans FOR ALL TO kynetic_app
  USING (app_role() IN ('admin','va') AND app_tenant_id() IS NULL AND NOT app_read_only())
  WITH CHECK (app_role() IN ('admin','va') AND app_tenant_id() IS NULL AND NOT app_read_only());
--> statement-breakpoint
-- Nothing is ever hard-deleted by the app.
REVOKE DELETE ON problem_scans FROM kynetic_app, kynetic_worker;
