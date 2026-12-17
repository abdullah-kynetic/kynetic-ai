-- SPEC-3-08: usage rebilling. Rules, month runs and their explained lines. No seed rows and no default
-- price, markup or allowance anywhere: every number is typed by an admin per client, a rule starts
-- inactive, and nothing is charged unless USAGE_REBILL_ENABLED is on and an admin approves the month.
CREATE TABLE rebill_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  meter text NOT NULL CHECK (meter IN ('voice_minutes','sms','email','llm')),
  mode text NOT NULL CHECK (mode IN ('pass_through','markup_pct','per_unit','included_then_overage')),
  markup_bps integer CHECK (markup_bps IS NULL OR markup_bps >= 0),
  unit_price_micros bigint CHECK (unit_price_micros IS NULL OR unit_price_micros >= 0),
  included_units bigint CHECK (included_units IS NULL OR included_units >= 0),
  minimum_charge_minor bigint CHECK (minimum_charge_minor IS NULL OR minimum_charge_minor >= 0),
  effective_from date NOT NULL,
  effective_to date,
  active boolean NOT NULL DEFAULT false,
  created_by uuid,
  note text CHECK (note IS NULL OR length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  activated_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT rebill_rules_dates CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT rebill_rules_mode_fields CHECK (
    mode = 'pass_through'
    OR (mode = 'markup_pct' AND markup_bps IS NOT NULL)
    OR (mode = 'per_unit' AND unit_price_micros IS NOT NULL)
    OR (mode = 'included_then_overage' AND unit_price_micros IS NOT NULL AND included_units IS NOT NULL)
  ),
  CONSTRAINT rebill_rules_no_overlap EXCLUDE USING gist (
    tenant_id WITH =, meter WITH =, daterange(effective_from, effective_to, '[)') WITH &&
  ) WHERE (active)
);
--> statement-breakpoint
CREATE TABLE rebill_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  status text NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','approved','invoiced','skipped','void')),
  total_minor bigint NOT NULL DEFAULT 0,
  cost_total_minor bigint NOT NULL DEFAULT 0,
  has_unknown_cost boolean NOT NULL DEFAULT false,
  unknown_cost_days date[] NOT NULL DEFAULT '{}',
  acknowledged_unknown boolean NOT NULL DEFAULT false,
  approved_by uuid,
  approved_at timestamptz,
  stripe_invoice_item_ids jsonb,
  invoiced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, period)
);
--> statement-breakpoint
CREATE TABLE rebill_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  run_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'usage' CHECK (kind IN ('usage','adjustment')),
  meter text NOT NULL CHECK (meter IN ('voice_minutes','sms','email','llm')),
  adjusts_period text CHECK (adjusts_period IS NULL OR adjusts_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  units bigint NOT NULL CHECK (units >= 0),
  cost_micros bigint NOT NULL,
  billed_minor bigint NOT NULL,
  rule_id uuid,
  explanation text NOT NULL CHECK (length(explanation) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rebill_lines_usage_nonnegative CHECK (kind = 'adjustment' OR (billed_minor >= 0 AND cost_micros >= 0)),
  CONSTRAINT rebill_lines_adjustment_period CHECK ((kind = 'adjustment') = (adjusts_period IS NOT NULL)),
  FOREIGN KEY (tenant_id, run_id) REFERENCES rebill_runs (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX rebill_lines_run_idx ON rebill_lines (run_id);
--> statement-breakpoint
-- An approved run is frozen: its lines cannot change and only its Stripe fields and status move forward.
CREATE FUNCTION rebill_lines_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status text;
BEGIN
  SELECT status INTO v_status FROM rebill_runs WHERE id = COALESCE(NEW.run_id, OLD.run_id);
  IF v_status IS NOT NULL AND v_status <> 'preview' THEN
    RAISE EXCEPTION 'rebill run is frozen' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER rebill_lines_frozen BEFORE INSERT OR UPDATE OR DELETE ON rebill_lines
  FOR EACH ROW EXECUTE FUNCTION rebill_lines_frozen();
--> statement-breakpoint
CREATE FUNCTION rebill_runs_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status NOT IN ('preview','skipped') THEN
      RAISE EXCEPTION 'rebill run is frozen' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status IN ('approved','invoiced','void') THEN
    IF NEW.total_minor <> OLD.total_minor OR NEW.cost_total_minor <> OLD.cost_total_minor
       OR NEW.period <> OLD.period OR NEW.tenant_id <> OLD.tenant_id
       OR NEW.has_unknown_cost <> OLD.has_unknown_cost
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR (OLD.status = 'approved' AND NEW.status NOT IN ('approved','invoiced','void'))
       OR (OLD.status = 'invoiced' AND NEW.status NOT IN ('invoiced','void'))
       OR (OLD.status = 'void' AND NEW.status <> 'void') THEN
      RAISE EXCEPTION 'rebill run is frozen' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER rebill_runs_frozen BEFORE UPDATE OR DELETE ON rebill_runs
  FOR EACH ROW EXECUTE FUNCTION rebill_runs_frozen();
--> statement-breakpoint
-- Admin only (SECURITY F-99), like Kynetic billing: owner, staff and VA roles see nothing. An admin
-- reaches a client's rows through the client's tenant context; the worker (role system) runs the close.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rebill_rules','rebill_runs','rebill_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY rebill_admin ON %I FOR ALL TO kynetic_app
      USING (tenant_id = app_tenant_id() AND app_role() = 'admin' AND NOT app_read_only())
      WITH CHECK (tenant_id = app_tenant_id() AND app_role() = 'admin' AND NOT app_read_only())$p$, t);
    EXECUTE format($p$CREATE POLICY rebill_worker ON %I FOR ALL TO kynetic_worker
      USING (tenant_id = app_tenant_id() AND app_role() = 'system')
      WITH CHECK (tenant_id = app_tenant_id() AND app_role() = 'system')$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO kynetic_app, kynetic_worker', t);
  END LOOP;
END $$;
