-- SPEC-PR-01 (S1-10): pricing settings and the Phase 1 catalog schema. DN-19 is open, so every value is an
-- editable draft. The defaults below are the only place these numbers live; code never holds them.
CREATE TABLE pricing_settings (
 tenant_id uuid PRIMARY KEY REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
 floor_percent integer NOT NULL DEFAULT 50 CHECK(floor_percent BETWEEN 0 AND 100),
 ratio_cap_percent integer CHECK(ratio_cap_percent IS NULL OR ratio_cap_percent BETWEEN 100 AND 100000),
 founder_percent integer NOT NULL DEFAULT 30 CHECK(founder_percent BETWEEN 0 AND 100),
 founder_slots integer NOT NULL DEFAULT 3 CHECK(founder_slots BETWEEN 0 AND 100),
 extra_location_setup_percent integer NOT NULL DEFAULT 25 CHECK(extra_location_setup_percent BETWEEN 0 AND 500),
 extra_location_monthly_percent integer NOT NULL DEFAULT 30 CHECK(extra_location_monthly_percent BETWEEN 0 AND 500),
 term_discount_6_percent integer NOT NULL DEFAULT 10 CHECK(term_discount_6_percent BETWEEN 0 AND 100),
 term_discount_12_percent integer NOT NULL DEFAULT 15 CHECK(term_discount_12_percent BETWEEN 0 AND 100),
 ten_x_multiple integer NOT NULL DEFAULT 10 CHECK(ten_x_multiple BETWEEN 1 AND 1000),
 updated_by uuid REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE pricing_catalog_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
 key text NOT NULL CHECK(key ~ '^[a-z][a-z0-9_]{1,59}$'),
 name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 200),
 phase integer NOT NULL DEFAULT 1 CHECK(phase BETWEEN 1 AND 3),
 setup_cents integer NOT NULL CHECK(setup_cents >= 0),
 monthly_cents integer NOT NULL CHECK(monthly_cents >= 0),
 anchor_setup_cents integer CHECK(anchor_setup_cents IS NULL OR anchor_setup_cents >= 0),
 anchor_monthly_cents integer CHECK(anchor_monthly_cents IS NULL OR anchor_monthly_cents >= 0),
 needs_consent boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved')),
 sort_order integer NOT NULL DEFAULT 0,
 updated_by uuid REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,key),
 UNIQUE(tenant_id,id)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['pricing_settings','pricing_catalog_items']::regclass[]) t;
--> statement-breakpoint
-- The tenant delete function runs as kynetic_rollup and needs these grants on every tenant table (SPEC-7-08-A9).
GRANT SELECT, DELETE ON pricing_settings, pricing_catalog_items TO kynetic_rollup;
