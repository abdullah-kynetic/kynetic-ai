-- SPEC-PR-02 (S1-16): founder pricing. Who holds a founder slot, and whether a cancelled founder's slot
-- returns to the pool (Abdullah's call; default no). The percent and slot count are S1-10 settings.
ALTER TABLE pricing_settings ADD COLUMN founder_slot_returns_on_cancel boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE founder_clients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
 client_tenant_id uuid REFERENCES tenants(id) ON DELETE SET NULL,
 claimed_at timestamptz NOT NULL DEFAULT now(),
 claimed_by uuid REFERENCES users(id),
 released_at timestamptz,
 released_by uuid REFERENCES users(id),
 UNIQUE(tenant_id, client_tenant_id)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['founder_clients']::regclass[]) t;
--> statement-breakpoint
-- The tenant delete function runs as kynetic_rollup and needs these grants on every tenant table (SPEC-7-08-A9).
GRANT SELECT, DELETE ON founder_clients TO kynetic_rollup;
