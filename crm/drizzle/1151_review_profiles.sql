-- SPEC-2-08 Part A: one validated Google review link per tenant. Part B (Business Profile API) is skipped.
CREATE TABLE review_profiles (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  google_review_url text CHECK (google_review_url IS NULL OR (
    google_review_url LIKE 'https://%' AND length(google_review_url) <= 500)),
  connection_status text NOT NULL DEFAULT 'none'
    CHECK (connection_status IN ('none','link_only','connected','needs_reauth','denied')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('review_profiles'::regclass);
--> statement-breakpoint
-- Backfill from the legacy opm.config.review_url when it is a valid https link.
INSERT INTO review_profiles (tenant_id, google_review_url, connection_status)
SELECT tenant_id, config ->> 'review_url', 'link_only' FROM tenant_modules
WHERE module_key = 'opm' AND config ->> 'review_url' LIKE 'https://%'
  AND length(config ->> 'review_url') <= 500
ON CONFLICT DO NOTHING;
