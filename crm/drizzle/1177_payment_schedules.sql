-- SPEC-3-06: payment schedules and milestones. A schedule is typed per job by the owner; nothing here
-- sends a message. A stage trigger is stored as the pipeline stage id (stages have no separate key).
ALTER TABLE pipeline_stages ADD CONSTRAINT pipeline_stages_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
CREATE TABLE payment_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  quote_id uuid,
  deal_id uuid,
  contact_id uuid,
  total_minor bigint NOT NULL CHECK (total_minor > 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','completed','canceled')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES quotes (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE schedule_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  schedule_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  trigger_kind text NOT NULL CHECK (trigger_kind IN ('on_accept','on_stage','on_date','manual')),
  trigger_stage_id uuid,
  due_on date,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','due','invoiced','paid','canceled')),
  invoice_id uuid,
  became_due_at timestamptz,
  UNIQUE (schedule_id, position),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, schedule_id) REFERENCES payment_schedules (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, trigger_stage_id) REFERENCES pipeline_stages (tenant_id, id) ON DELETE SET NULL (trigger_stage_id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
ALTER TABLE invoices ADD CONSTRAINT invoices_milestone_fkey
  FOREIGN KEY (tenant_id, schedule_milestone_id) REFERENCES schedule_milestones (tenant_id, id)
  ON DELETE RESTRICT;
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['payment_schedules','schedule_milestones']::regclass[]) AS t;
--> statement-breakpoint
-- Milestones must add up to the contract total once a schedule leaves draft.
CREATE FUNCTION schedule_sum_ok() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s bigint;
BEGIN
  IF OLD.status = 'draft' AND NEW.status = 'active' THEN
    SELECT coalesce(sum(amount_minor), 0) INTO s FROM schedule_milestones
     WHERE tenant_id = NEW.tenant_id AND schedule_id = NEW.id AND status <> 'canceled';
    IF s <> NEW.total_minor THEN
      RAISE EXCEPTION 'milestones total % but the contract total is %', s, NEW.total_minor
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF OLD.status <> 'draft' AND NEW.total_minor <> OLD.total_minor THEN
    RAISE EXCEPTION 'the contract total of an active schedule cannot change' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payment_schedules_sum BEFORE UPDATE ON payment_schedules
  FOR EACH ROW EXECUTE FUNCTION schedule_sum_ok();
--> statement-breakpoint
-- A milestone that already has an invoice cannot be edited (amount, trigger, label).
CREATE FUNCTION milestones_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('invoiced','paid') AND (
       (NEW.label, NEW.amount_minor, NEW.trigger_kind, NEW.due_on, NEW.position)
       IS DISTINCT FROM
       (OLD.label, OLD.amount_minor, OLD.trigger_kind, OLD.due_on, OLD.position)) THEN
    RAISE EXCEPTION 'a milestone with an issued invoice cannot be edited' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER schedule_milestones_freeze BEFORE UPDATE ON schedule_milestones
  FOR EACH ROW EXECUTE FUNCTION milestones_freeze();
