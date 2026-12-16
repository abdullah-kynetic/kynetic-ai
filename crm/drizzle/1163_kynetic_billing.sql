-- SPEC-3-02: Kynetic billing its clients through Stripe (test mode only). Admin-only tables.
-- No default amounts and no seed rows anywhere (DN-19: pricing is not set).
CREATE TABLE billing_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  deal_id uuid,
  name text NOT NULL,
  setup_minor bigint NOT NULL CHECK (setup_minor >= 0),
  setup_schedule jsonb NOT NULL DEFAULT '[]'::jsonb,
  monthly_minor bigint NOT NULL CHECK (monthly_minor >= 0),
  billing_start_date date,
  grace_days integer NOT NULL CHECK (grace_days >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','ended')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
--> statement-breakpoint
CREATE TABLE billing_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  plan_id uuid NOT NULL,
  stripe_customer_id text,
  stripe_subscription_id text UNIQUE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','active','past_due','grace','suspension_proposed','suspended','canceled')),
  current_period_end timestamptz,
  past_due_since timestamptz,
  last_event_provider_created timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES billing_plans (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE billing_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  subscription_id uuid,
  stripe_invoice_id text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('setup','monthly','other')),
  amount_due_minor bigint NOT NULL CHECK (amount_due_minor >= 0),
  amount_paid_minor bigint NOT NULL DEFAULT 0 CHECK (amount_paid_minor >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  status text NOT NULL CHECK (status IN ('open','paid','void','uncollectible')),
  hosted_invoice_url text,
  due_on date,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, subscription_id) REFERENCES billing_subscriptions (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE billing_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('start','suspend','resume','cancel','change_amount')),
  proposed_by text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected','expired')),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- Admin only (SECURITY F-99): owner, staff and VA roles see nothing; an admin reaches a client's rows
-- through the client's tenant context (view-as), like every other tenant table. The worker role handles webhooks.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['billing_plans','billing_subscriptions','billing_invoices','billing_actions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY billing_admin ON %I FOR ALL TO kynetic_app
      USING (tenant_id = app_tenant_id() AND app_role() = 'admin' AND NOT app_read_only())
      WITH CHECK (tenant_id = app_tenant_id() AND app_role() = 'admin' AND NOT app_read_only())$p$, t);
    EXECUTE format($p$CREATE POLICY billing_worker ON %I FOR ALL TO kynetic_worker
      USING (tenant_id = app_tenant_id() AND app_role() = 'system')
      WITH CHECK (tenant_id = app_tenant_id() AND app_role() = 'system')$p$, t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Webhook routing: which client tenant owns a Stripe customer id. Cross-tenant by nature, so it is one
-- narrow SECURITY DEFINER function for the worker (role system) instead of a wide policy.
GRANT SELECT ON billing_subscriptions TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION billing_route_customer(p_customer text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_tenant uuid;
BEGIN
  IF app_role() <> 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  SELECT tenant_id INTO v_tenant FROM billing_subscriptions WHERE stripe_customer_id = p_customer LIMIT 1;
  RETURN v_tenant;
END $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION billing_route_customer(text) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION billing_route_customer(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION billing_route_customer(text) TO kynetic_worker;
