-- SPEC-3-10: tax settings. Sales tax is the client's responsibility: the portal adds the rate the owner
-- types and shows the tax line. There is no default rate, no rate table and nothing is filed or paid.
CREATE TABLE tenant_tax_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  tax_label text CHECK (tax_label IS NULL OR length(btrim(tax_label)) BETWEEN 1 AND 60),
  default_rate_bps integer CHECK (default_rate_bps IS NULL OR default_rate_bps BETWEEN 0 AND 3000),
  tax_registration_text text CHECK (tax_registration_text IS NULL OR length(tax_registration_text) <= 200),
  show_tax_line boolean NOT NULL DEFAULT true,
  disclaimer_version integer,
  disclaimer_acknowledged_at timestamptz,
  disclaimer_acknowledged_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('tenant_tax_settings'::regclass);
