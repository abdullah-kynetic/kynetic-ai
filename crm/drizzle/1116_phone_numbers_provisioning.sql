-- SPEC-1-02: extend phone_numbers (additive).
ALTER TABLE phone_numbers
  ADD COLUMN subaccount_id uuid REFERENCES tenant_sms_accounts(id) ON DELETE RESTRICT,
  ADD COLUMN capabilities jsonb NOT NULL DEFAULT '{"sms":true,"mms":false,"voice":false}',
  ADD COLUMN status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('reserved','active','releasing','released','failed')),
  ADD COLUMN purchased_at timestamptz,
  ADD COLUMN monthly_cost_cents integer,
  ADD COLUMN purchase_cost_cents integer,
  ADD COLUMN last_error text;
--> statement-breakpoint
UPDATE phone_numbers SET status = 'released' WHERE released_at IS NOT NULL;
-- One sending number per tenant (OQ-1-02-1) is enforced in code (buyTenantNumber is idempotent), not by
-- a unique index: existing fixtures and production data may hold more than one.
