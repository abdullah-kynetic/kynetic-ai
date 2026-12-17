-- SPEC-2-08 Part B: Google Business Profile review feed. Built behind GBP_FEED_ENABLED (off) and a
-- fake provider; the real adapter and the OAuth connect flow wait for API access (OQ-4).
-- The Google authorization lives in tenant_secrets (provider 'gbp', name 'conn'), never in a row.
ALTER TABLE review_profiles
  ADD COLUMN google_place_id text
    CHECK (google_place_id IS NULL OR length(btrim(google_place_id)) BETWEEN 1 AND 300),
  ADD COLUMN gbp_location_id text
    CHECK (gbp_location_id IS NULL OR length(btrim(gbp_location_id)) BETWEEN 1 AND 300),
  ADD COLUMN last_synced_at timestamptz,
  ADD COLUMN last_error text CHECK (last_error IS NULL OR length(last_error) <= 300);
--> statement-breakpoint
-- Ratings are stored because the Reviews page shows them as received. No code path may use them to
-- decide whom to ask for a review (SPEC-2-07-A5).
CREATE TABLE review_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  source text NOT NULL DEFAULT 'google' CHECK (source IN ('google')),
  external_id text NOT NULL CHECK (length(btrim(external_id)) BETWEEN 1 AND 500),
  rating smallint CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  reviewer_display_name text CHECK (reviewer_display_name IS NULL OR length(reviewer_display_name) <= 200),
  comment text CHECK (comment IS NULL OR length(comment) <= 4000),
  published_at timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source, external_id)
);
--> statement-breakpoint
CREATE INDEX review_items_published_idx ON review_items (tenant_id, published_at DESC);
--> statement-breakpoint
SELECT app_enable_tenant_rls('review_items'::regclass);
