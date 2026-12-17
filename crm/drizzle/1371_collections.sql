-- SPEC-3-09: collections. Adds the `collections` module (default off), the per-tenant policy, cases and
-- actions. Only the first reminder may go out on its own, and only when the owner turns that on; every
-- later reminder is a draft held for the owner's approval. Every send passes the outbound gate at send time.
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE keys text;
BEGIN
  -- keep every key another phase has already added, and add ours
  SELECT string_agg(quote_literal(k), ',') INTO keys
  FROM (SELECT module_key AS k FROM module_catalog UNION SELECT 'collections') s;
  ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
  EXECUTE 'ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (' || keys || '))';
END $$;
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('collections', 'Collections', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE collection_policies (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  first_reminder_auto boolean NOT NULL DEFAULT false,
  first_reminder_after_days integer NOT NULL DEFAULT 1 CHECK (first_reminder_after_days BETWEEN 0 AND 60),
  cadence_days integer[] NOT NULL DEFAULT '{7,14,30}',
  channels text[] NOT NULL DEFAULT '{email}',
  -- caps (SPEC-3-09 section 7): an owner may lower volume, never raise it past 1 per 5 days and 5 in all
  min_days_between integer NOT NULL DEFAULT 5 CHECK (min_days_between BETWEEN 5 AND 90),
  max_reminders integer NOT NULL DEFAULT 5 CHECK (max_reminders BETWEEN 1 AND 5),
  template_ids jsonb,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT collection_policies_cadence CHECK (
    cardinality(cadence_days) BETWEEN 1 AND 4 AND 0 < ALL (cadence_days) AND 366 > ALL (cadence_days)
  ),
  CONSTRAINT collection_policies_channels CHECK (
    cardinality(channels) BETWEEN 1 AND 2 AND channels <@ ARRAY['email','sms']::text[]
  )
);
--> statement-breakpoint
CREATE TABLE collection_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL UNIQUE,
  contact_id uuid,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paused','disputed','closed','written_off')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  next_draft_on date,
  reminders_sent integer NOT NULL DEFAULT 0 CHECK (reminders_sent >= 0),
  last_sent_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX collection_cases_status_idx ON collection_cases (tenant_id, status, opened_at DESC);
--> statement-breakpoint
CREATE TABLE collection_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  case_id uuid NOT NULL,
  step integer NOT NULL CHECK (step BETWEEN 1 AND 5),
  channel text NOT NULL CHECK (channel IN ('email','sms')),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1600),
  status text NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('pending_approval','approved','sending','sent','skipped','blocked','failed','cancelled')),
  warning text,
  drafted_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  gate_decision jsonb,
  retry_at timestamptz,
  sent_at timestamptz,
  provider_message_id text,
  UNIQUE (case_id, step),
  FOREIGN KEY (tenant_id, case_id) REFERENCES collection_cases (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY[
  'collection_policies','collection_cases','collection_actions'
]::regclass[]) AS t;
