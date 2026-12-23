-- SPEC-3-03 (S3-14): one payment connection per client per processor. Manual (record only) exists for every
-- client from day one. No provider call is made here; PROVIDER_MODE stays stub. Secrets never live in this
-- table: they go in tenant_secrets under provider 'payments' and name '<connection id>.<name>'.
-- KI-045: invoices.connection_id, payments.connection_id and processor_balance_txns.connection_id get no
-- foreign key in this migration because existing tests and fixtures write placeholder connection ids.
CREATE TABLE payment_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider text NOT NULL CHECK (provider IN ('manual','stripe','square','quickbooks','paypal')),
  mode text NOT NULL DEFAULT 'test' CHECK (mode IN ('test','live')),
  external_account_id text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','degraded','disconnected','revoked')),
  health text NOT NULL DEFAULT 'unknown'
    CHECK (health IN ('unknown','ok','auth_failed','rate_limited','down')),
  last_health_at timestamptz,
  capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  webhook_key text,
  is_default boolean NOT NULL DEFAULT false,
  connect_nonce_hash text,
  connect_nonce_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((connect_nonce_hash IS NULL) = (connect_nonce_expires_at IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX payment_connections_account_key ON payment_connections (tenant_id, provider, external_account_id)
  WHERE external_account_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX payment_connections_one_default ON payment_connections (tenant_id)
  WHERE is_default AND status IN ('active','degraded');
--> statement-breakpoint
CREATE UNIQUE INDEX payment_connections_one_manual ON payment_connections (tenant_id) WHERE provider = 'manual';
--> statement-breakpoint
CREATE INDEX payment_connections_route_idx ON payment_connections (provider, external_account_id);
--> statement-breakpoint
SELECT app_enable_tenant_rls('payment_connections'::regclass);
--> statement-breakpoint
-- Writes: the owner, a Kynetic admin working inside the business, and the worker (health checks). Never delete.
CREATE POLICY payment_connections_writers_insert ON payment_connections AS RESTRICTIVE FOR INSERT
  WITH CHECK (app_role() IN ('owner','admin') OR current_user = 'kynetic_worker');
--> statement-breakpoint
CREATE POLICY payment_connections_writers_update ON payment_connections AS RESTRICTIVE FOR UPDATE
  USING (app_role() IN ('owner','admin') OR current_user = 'kynetic_worker')
  WITH CHECK (app_role() IN ('owner','admin') OR current_user = 'kynetic_worker');
--> statement-breakpoint
REVOKE DELETE ON payment_connections FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT, DELETE ON payment_connections TO kynetic_rollup;
--> statement-breakpoint
-- The seeding function and the backfill run as the migration owner, which forced RLS also binds.
CREATE POLICY payment_connections_seed_manual ON payment_connections FOR INSERT TO CURRENT_USER
  WITH CHECK (provider = 'manual' AND tenant_id = app_tenant_id());
--> statement-breakpoint
-- Every client has a Manual connection: backfill now, and add one whenever a tenant is created.
CREATE FUNCTION payment_connections_seed_manual() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  prev_tenant text := current_setting('app.tenant_id', true);
  prev_role text := current_setting('app.role', true);
BEGIN
  -- The table forces row-level security even for its owner, so act as the new tenant's system for one
  -- statement and put the caller's context back afterwards.
  PERFORM set_config('app.tenant_id', NEW.id::text, true);
  PERFORM set_config('app.role', 'admin', true);
  INSERT INTO payment_connections (tenant_id, provider, mode, status, health, capabilities, is_default)
  VALUES (NEW.id, 'manual', 'live', 'active', 'ok',
    '{"paymentLink":false,"invoice":false,"refund":true,"webhook":false,"statusRead":false,"partialPayment":true}'::jsonb,
    true)
  ON CONFLICT DO NOTHING;
  PERFORM set_config('app.tenant_id', coalesce(prev_tenant, ''), true);
  PERFORM set_config('app.role', coalesce(prev_role, ''), true);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payment_connections_seed_manual AFTER INSERT ON tenants
  FOR EACH ROW EXECUTE FUNCTION payment_connections_seed_manual();
--> statement-breakpoint
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    PERFORM set_config('app.role', 'admin', true);
    INSERT INTO payment_connections (tenant_id, provider, mode, status, health, capabilities, is_default)
    VALUES (t.id, 'manual', 'live', 'active', 'ok',
      '{"paymentLink":false,"invoice":false,"refund":true,"webhook":false,"statusRead":false,"partialPayment":true}'::jsonb,
      true)
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  PERFORM set_config('app.role', '', true);
END $$;
