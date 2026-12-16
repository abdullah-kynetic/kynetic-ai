-- SPEC-3-07: append-only double-entry ledger and reconciliation records. No role may UPDATE, DELETE or
-- TRUNCATE a ledger row; a trigger also stops the owner. Corrections are reversing transactions.
CREATE TABLE ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  counterparty_tenant_id uuid REFERENCES tenants(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('payment','refund','fee','dispute','invoice','void','writeoff','adjustment','rebill')),
  source_type text NOT NULL,
  source_id uuid,
  idempotency_key text NOT NULL,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  reverses_transaction_id uuid REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
  verified boolean NOT NULL,
  memo text,
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, id)
);
--> statement-breakpoint
CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  transaction_id uuid NOT NULL,
  account text NOT NULL CHECK (account IN ('receivable','revenue','processor_cash','manual_cash','customer_deposits','processing_fees','refunds','disputes','write_offs','tax_collected','usage_rebill_revenue')),
  side text NOT NULL CHECK (side IN ('debit','credit')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, transaction_id) REFERENCES ledger_transactions (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX ledger_entries_account_idx ON ledger_entries (tenant_id, account, recorded_at);
--> statement-breakpoint
CREATE INDEX ledger_entries_txn_idx ON ledger_entries (transaction_id);
--> statement-breakpoint
CREATE TABLE processor_balance_txns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  connection_id uuid NOT NULL,
  external_id text NOT NULL,
  type text NOT NULL,
  amount_minor bigint NOT NULL,
  fee_minor bigint NOT NULL DEFAULT 0,
  net_minor bigint NOT NULL,
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  available_on date,
  occurred_at timestamptz NOT NULL,
  UNIQUE (connection_id, external_id)
);
--> statement-breakpoint
CREATE TABLE reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  connection_id uuid,
  period_start date NOT NULL,
  period_end date NOT NULL,
  ledger_total_minor bigint NOT NULL,
  processor_total_minor bigint NOT NULL,
  difference_minor bigint NOT NULL,
  status text NOT NULL CHECK (status IN ('match','mismatch','unverified_only')),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE reconciliation_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  run_id uuid NOT NULL REFERENCES reconciliation_runs(id) ON DELETE RESTRICT,
  processor_external_id text,
  ledger_transaction_id uuid REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
  state text NOT NULL CHECK (state IN ('matched','missing_in_ledger','missing_at_processor','amount_differs'))
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('ledger_transactions'::regclass);
--> statement-breakpoint
SELECT app_enable_tenant_rls('ledger_entries'::regclass);
--> statement-breakpoint
SELECT app_enable_tenant_rls('processor_balance_txns'::regclass);
--> statement-breakpoint
SELECT app_enable_tenant_rls('reconciliation_runs'::regclass);
--> statement-breakpoint
SELECT app_enable_tenant_rls('reconciliation_lines'::regclass);
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON ledger_transactions, ledger_entries FROM kynetic_app, kynetic_worker, PUBLIC;
--> statement-breakpoint
-- The owner keeps its privileges (foreign key checks run as the owner and need them); the triggers below
-- refuse every UPDATE, DELETE and TRUNCATE for every role, the owner included.
--> statement-breakpoint
CREATE FUNCTION ledger_block_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger rows are append-only' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
CREATE TRIGGER ledger_transactions_append_only BEFORE UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION ledger_block_change();
--> statement-breakpoint
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_block_change();
--> statement-breakpoint
CREATE TRIGGER ledger_transactions_no_truncate BEFORE TRUNCATE ON ledger_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();
--> statement-breakpoint
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_change();
--> statement-breakpoint
-- Debits must equal credits per transaction at commit.
CREATE FUNCTION ledger_check_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d bigint; c bigint;
BEGIN
  SELECT coalesce(sum(amount_minor) FILTER (WHERE side = 'debit'), 0),
         coalesce(sum(amount_minor) FILTER (WHERE side = 'credit'), 0)
    INTO d, c FROM ledger_entries WHERE transaction_id = NEW.transaction_id;
  IF d <> c THEN
    RAISE EXCEPTION 'ledger transaction % is unbalanced (debit %, credit %)', NEW.transaction_id, d, c
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_entries_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_balanced();
