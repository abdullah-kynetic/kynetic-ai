-- SPEC-5-07: a Kynetic admin can waive one failing check on one published surface of one business, with a
-- written reason and an end date at most 90 days out. There is no global or tenant-wide waiver and no
-- switch that turns a check off. Waivers are never edited or deleted; they end by expiring.
CREATE TABLE page_check_waivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  surface_kind text NOT NULL CHECK (surface_kind IN ('form','page','survey')),
  surface_id uuid NOT NULL,
  "check" text NOT NULL CHECK (length("check") BETWEEN 1 AND 40),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 20 AND 500),
  expires_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '90 days')
);
--> statement-breakpoint
CREATE INDEX page_check_waivers_idx ON page_check_waivers (tenant_id, surface_kind, surface_id, "check", expires_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls('page_check_waivers'::regclass);
--> statement-breakpoint
REVOKE UPDATE, DELETE ON page_check_waivers FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
-- Only a Kynetic admin working inside the business may add one; owners and staff can only read them.
CREATE POLICY page_check_waivers_admin_insert ON page_check_waivers AS RESTRICTIVE FOR INSERT
  WITH CHECK (app_role() = 'admin' AND tenant_id = app_tenant_id());
--> statement-breakpoint
-- Client deletion (SPEC-7-08, migration 1401) removes every tenant table's rows as kynetic_rollup, so it
-- needs SELECT and DELETE here like every other tenant table. The app and worker still cannot delete.
GRANT SELECT, DELETE ON page_check_waivers TO kynetic_rollup;
