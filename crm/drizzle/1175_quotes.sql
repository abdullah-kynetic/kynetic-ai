-- SPEC-3-04: quotes and estimates, plus the shared per-tenant document counter and the two new module
-- keys (`quotes`, `invoices`). Additive. No tenant is switched on by this migration.
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
--> statement-breakpoint
ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (
  'platform','alex_core','quote_followup','after_hours','missed_call_textback',
  'reactivation','opm','followup_bundle','crm','shop_ops','forms','surveys','sites','field_mode','quotes','invoices'));
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('quotes', 'Quotes', false),
  ('invoices', 'Invoices and payments', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Gapless numbering per tenant and kind (`quote`, `invoice`). The row is locked by the UPDATE that takes
-- the next value, so concurrent issues queue; a rolled back transaction gives the number back.
CREATE TABLE doc_counters (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('quote','invoice')),
  last_value integer NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  PRIMARY KEY (tenant_id, kind)
);
--> statement-breakpoint
CREATE TABLE quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  number text NOT NULL,
  contact_id uuid,
  deal_id uuid,
  parent_quote_id uuid,
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','sent','viewed','accepted','declined','expired','void')),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  tax_rate_bps integer NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 2500),
  subtotal_minor bigint NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_minor bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  tax_label text CHECK (tax_label IS NULL OR length(tax_label) <= 60),
  valid_until date,
  terms_text text CHECK (terms_text IS NULL OR length(terms_text) <= 20000),
  terms_hash text,
  sent_at timestamptz,
  accepted_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, number),
  UNIQUE (tenant_id, id),
  CONSTRAINT quotes_total_sum CHECK (total_minor = subtotal_minor + tax_minor),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, parent_quote_id) REFERENCES quotes (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX quotes_tenant_status_idx ON quotes (tenant_id, status, created_at DESC);
--> statement-breakpoint
CREATE TABLE quote_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  quote_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  line_total_minor bigint NOT NULL CHECK (line_total_minor >= 0),
  taxable boolean NOT NULL DEFAULT false,
  optional boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, id),
  UNIQUE (quote_id, position),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES quotes (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE quote_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  quote_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES quotes (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE quote_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  quote_id uuid NOT NULL,
  accepted_name text NOT NULL CHECK (length(accepted_name) BETWEEN 1 AND 200),
  accepted_email text CHECK (accepted_email IS NULL OR length(accepted_email) <= 254),
  ip inet,
  user_agent text CHECK (user_agent IS NULL OR length(user_agent) <= 400),
  terms_hash text NOT NULL,
  total_minor_at_accept bigint NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (quote_id),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES quotes (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE quote_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  quote_id uuid NOT NULL,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  ip_hash text,
  FOREIGN KEY (tenant_id, quote_id) REFERENCES quotes (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX quote_views_quote_idx ON quote_views (quote_id, viewed_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY[
  'doc_counters','quotes','quote_lines','quote_links','quote_acceptances','quote_views'
]::regclass[]) AS t;
--> statement-breakpoint
-- An acceptance is evidence: insert only, for every runtime role. The trigger also stops the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON quote_acceptances FROM kynetic_app, kynetic_worker, PUBLIC;
--> statement-breakpoint
CREATE FUNCTION money_block_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are append-only', TG_TABLE_NAME USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
CREATE TRIGGER quote_acceptances_append_only BEFORE UPDATE OR DELETE ON quote_acceptances
  FOR EACH ROW EXECUTE FUNCTION money_block_change();
--> statement-breakpoint
-- A sent quote is immutable: the lines, the amounts and the wording cannot change (SPEC-3-04-A7). Only
-- the status, the timestamps and `valid_until` (an owner may extend it) move after the send.
CREATE FUNCTION quotes_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
       (NEW.number, NEW.contact_id, NEW.deal_id, NEW.parent_quote_id, NEW.revision, NEW.title,
        NEW.currency, NEW.tax_rate_bps, NEW.subtotal_minor, NEW.tax_minor, NEW.total_minor,
        NEW.tax_label, NEW.terms_text, NEW.terms_hash)
       IS DISTINCT FROM
       (OLD.number, OLD.contact_id, OLD.deal_id, OLD.parent_quote_id, OLD.revision, OLD.title,
        OLD.currency, OLD.tax_rate_bps, OLD.subtotal_minor, OLD.tax_minor, OLD.total_minor,
        OLD.tax_label, OLD.terms_text, OLD.terms_hash)) THEN
    RAISE EXCEPTION 'a sent quote cannot be edited; void and reissue it' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'draft' AND NEW.status NOT IN ('draft','void') THEN
    IF NEW.total_minor <> (SELECT coalesce(sum(line_total_minor), 0) FROM quote_lines
                            WHERE tenant_id = NEW.tenant_id AND quote_id = NEW.id AND NOT optional)
                          + NEW.tax_minor
       OR NEW.subtotal_minor <> (SELECT coalesce(sum(line_total_minor), 0) FROM quote_lines
                                  WHERE tenant_id = NEW.tenant_id AND quote_id = NEW.id AND NOT optional) THEN
      RAISE EXCEPTION 'quote totals do not equal the sum of its lines' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER quotes_freeze BEFORE UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION quotes_freeze();
--> statement-breakpoint
CREATE FUNCTION quote_lines_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  SELECT status INTO s FROM quotes
   WHERE tenant_id = coalesce(NEW.tenant_id, OLD.tenant_id) AND id = coalesce(NEW.quote_id, OLD.quote_id);
  IF s IS NOT NULL AND s <> 'draft' THEN
    RAISE EXCEPTION 'a sent quote cannot be edited; void and reissue it' USING ERRCODE = '55000';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER quote_lines_freeze BEFORE INSERT OR UPDATE OR DELETE ON quote_lines
  FOR EACH ROW EXECUTE FUNCTION quote_lines_freeze();
--> statement-breakpoint
-- Public link lookup for quotes and invoices. Returns ids only; the caller then works under a tenant
-- context. Runs as kynetic_rollup (BYPASSRLS). Unknown, expired and revoked tokens return no row.
GRANT SELECT ON quote_links TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION public_resolve_quote_link(p_token_hash text, p_now timestamptz DEFAULT now())
RETURNS TABLE (tenant_id uuid, quote_id uuid, link_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.tenant_id, l.quote_id, l.id FROM quote_links l
   WHERE l.token_hash = p_token_hash AND l.revoked_at IS NULL AND l.expires_at > p_now
     AND app_role() = 'system' $$;
--> statement-breakpoint
ALTER FUNCTION public_resolve_quote_link(text, timestamptz) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_resolve_quote_link(text, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_resolve_quote_link(text, timestamptz) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
