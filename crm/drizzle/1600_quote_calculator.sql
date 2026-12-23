-- SPEC-S4-A5: instant quote calculator. Config per business, one row per captured lead.
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE keys text;
BEGIN
  -- keep every key another phase has already added, and add ours
  SELECT string_agg(quote_literal(k), ',') INTO keys
  FROM (SELECT module_key AS k FROM module_catalog UNION SELECT 'quote_calculator') s;
  ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
  EXECUTE 'ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (' || keys || '))';
END $$;
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('quote_calculator', 'Instant quote calculator', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE quote_calculators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object' AND pg_column_size(config) <= 32768),
  disclaimer text NOT NULL CHECK (length(disclaimer) BETWEEN 20 AND 500 AND disclaimer ~* 'not a guarantee'),
  success_message text NOT NULL DEFAULT 'Thanks. We will be in touch.' CHECK (length(success_message) <= 500),
  allowed_embed_origins text[] NOT NULL DEFAULT '{}',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX quote_calculators_slug_uq ON quote_calculators (tenant_id, slug) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE TABLE quote_calculator_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  calculator_id uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 128),
  inputs jsonb NOT NULL CHECK (pg_column_size(inputs) <= 4096),
  estimate_low integer NOT NULL CHECK (estimate_low >= 0),
  estimate_high integer NOT NULL CHECK (estimate_high >= estimate_low),
  ip inet,
  user_agent text CHECK (user_agent IS NULL OR length(user_agent) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, calculator_id, idempotency_key),
  FOREIGN KEY (calculator_id, tenant_id) REFERENCES quote_calculators (id, tenant_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX quote_calculator_leads_idx ON quote_calculator_leads (tenant_id, calculator_id, created_at DESC);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['quote_calculators','quote_calculator_leads']::regclass[]) AS t;
--> statement-breakpoint
REVOKE DELETE ON quote_calculators, quote_calculator_leads FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT, DELETE ON quote_calculators, quote_calculator_leads TO kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON tenants, tenant_modules TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public_quote_calculator(p_tenant_slug text, p_slug text)
RETURNS TABLE (tenant_id uuid, tenant_name text, brand_color text, calculator_id uuid, slug text, name text,
               config jsonb, disclaimer text, success_message text, allowed_embed_origins text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.tenant_id, t.name, t.primary_color, c.id, c.slug, c.name, c.config, c.disclaimer, c.success_message,
         c.allowed_embed_origins
    FROM quote_calculators c
    JOIN tenants t ON t.id = c.tenant_id
   WHERE t.slug = lower(p_tenant_slug) AND c.slug = lower(p_slug)
     AND c.status = 'published' AND c.archived_at IS NULL
     AND t.status NOT IN ('suspended', 'offboarded')
     AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id = c.tenant_id AND m.module_key = 'quote_calculator' AND m.enabled)
     AND app_role() IN ('system', 'public_booking') $$;
--> statement-breakpoint
ALTER FUNCTION public_quote_calculator(text, text) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_quote_calculator(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_quote_calculator(text, text) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
