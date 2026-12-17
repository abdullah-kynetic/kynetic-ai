-- SPEC-3-05: invoices, payments, refunds, deliveries, views and links. Amounts are integer cents, USD only.
-- `connection_id` has no foreign key yet: the payment connections table belongs to a later T3-B step.
CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  number text,
  quote_id uuid,
  contact_id uuid,
  deal_id uuid,
  schedule_milestone_id uuid,
  kind text NOT NULL DEFAULT 'invoice' CHECK (kind IN ('invoice','deposit','milestone')),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','sent','viewed','partially_paid','paid','void')),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  tax_rate_bps integer NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 2500),
  subtotal_minor bigint NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_minor bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  amount_paid_minor bigint NOT NULL DEFAULT 0 CHECK (amount_paid_minor >= 0),
  overpaid_minor bigint NOT NULL DEFAULT 0 CHECK (overpaid_minor >= 0),
  amount_refunded_minor bigint NOT NULL DEFAULT 0 CHECK (amount_refunded_minor >= 0),
  due_on date,
  issued_at timestamptz,
  paid_at timestamptz,
  voided_at timestamptz,
  connection_id uuid,
  provider_external_id text,
  payment_url text,
  terms_text text CHECK (terms_text IS NULL OR length(terms_text) <= 20000),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT invoices_total_sum CHECK (total_minor = subtotal_minor + tax_minor),
  CONSTRAINT invoices_paid_cap CHECK (amount_paid_minor <= total_minor),
  CONSTRAINT invoices_number_when_issued CHECK (status = 'draft' OR number IS NOT NULL),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, quote_id) REFERENCES quotes (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE UNIQUE INDEX invoices_number_key ON invoices (tenant_id, number) WHERE number IS NOT NULL;
--> statement-breakpoint
CREATE INDEX invoices_tenant_status_idx ON invoices (tenant_id, status, created_at DESC);
--> statement-breakpoint
CREATE TABLE invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  line_total_minor bigint NOT NULL CHECK (line_total_minor >= 0),
  taxable boolean NOT NULL DEFAULT false,
  quote_line_id uuid,
  UNIQUE (invoice_id, position),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  connection_id uuid,
  provider_external_id text,
  idempotency_key text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  method text NOT NULL CHECK (method IN ('card','bank','cash','check','other')),
  verified boolean NOT NULL,
  reference text CHECK (reference IS NULL OR length(reference) <= 200),
  proof_file_key text,
  status text NOT NULL DEFAULT 'succeeded' CHECK (status IN ('succeeded','failed','disputed')),
  received_at timestamptz NOT NULL,
  recorded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE UNIQUE INDEX payments_provider_key ON payments (connection_id, provider_external_id)
  WHERE provider_external_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  provider_external_id text,
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed')),
  requested_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE invoice_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email','sms')),
  purpose text NOT NULL DEFAULT 'invoice' CHECK (purpose IN ('invoice','receipt','reminder')),
  gate_decision jsonb NOT NULL DEFAULT '{}',
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE invoice_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  ip_hash text,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE invoice_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY[
  'invoices','invoice_lines','payments','refunds','invoice_deliveries','invoice_views','invoice_links'
]::regclass[]) AS t;
--> statement-breakpoint
-- Payments and refunds are insert-only for the runtime roles; only status moves, through a column grant.
REVOKE UPDATE, DELETE ON payments, refunds FROM kynetic_app, kynetic_worker, PUBLIC;
--> statement-breakpoint
GRANT UPDATE (status) ON payments TO kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT UPDATE (status, provider_external_id) ON refunds TO kynetic_app, kynetic_worker;
--> statement-breakpoint
-- Totals, lines and the customer are frozen once an invoice leaves draft (SPEC-3-05-A7 numbers stay unique).
CREATE FUNCTION invoices_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
       (NEW.number, NEW.quote_id, NEW.contact_id, NEW.kind, NEW.currency, NEW.tax_rate_bps,
        NEW.subtotal_minor, NEW.tax_minor, NEW.total_minor, NEW.issued_at, NEW.terms_text)
       IS DISTINCT FROM
       (OLD.number, OLD.quote_id, OLD.contact_id, OLD.kind, OLD.currency, OLD.tax_rate_bps,
        OLD.subtotal_minor, OLD.tax_minor, OLD.total_minor, OLD.issued_at, OLD.terms_text)) THEN
    RAISE EXCEPTION 'an issued invoice cannot be edited' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'draft' AND NEW.status <> 'draft' AND NEW.status <> 'void' THEN
    IF NEW.subtotal_minor <> (SELECT coalesce(sum(line_total_minor), 0) FROM invoice_lines
                               WHERE tenant_id = NEW.tenant_id AND invoice_id = NEW.id) THEN
      RAISE EXCEPTION 'invoice totals do not equal the sum of its lines' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_freeze BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_freeze();
--> statement-breakpoint
CREATE FUNCTION invoice_lines_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  SELECT status INTO s FROM invoices
   WHERE tenant_id = coalesce(NEW.tenant_id, OLD.tenant_id) AND id = coalesce(NEW.invoice_id, OLD.invoice_id);
  IF s IS NOT NULL AND s <> 'draft' THEN
    RAISE EXCEPTION 'an issued invoice cannot be edited' USING ERRCODE = '55000';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_freeze BEFORE INSERT OR UPDATE OR DELETE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION invoice_lines_freeze();
--> statement-breakpoint
GRANT SELECT ON invoice_links TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION public_resolve_invoice_link(p_token_hash text, p_now timestamptz DEFAULT now())
RETURNS TABLE (tenant_id uuid, invoice_id uuid, link_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.tenant_id, l.invoice_id, l.id FROM invoice_links l
   WHERE l.token_hash = p_token_hash AND l.revoked_at IS NULL AND l.expires_at > p_now
     AND app_role() = 'system' $$;
--> statement-breakpoint
ALTER FUNCTION public_resolve_invoice_link(text, timestamptz) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_resolve_invoice_link(text, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_resolve_invoice_link(text, timestamptz) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
