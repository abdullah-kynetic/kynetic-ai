-- Outreach tracker (agency workspace only). Tracks Kynetic's own hand outreach to remodeler owners by metro.
-- Nothing here sends anything: touches are done by a person and marked done by hand. Feature flag
-- OUTREACH_TRACKER_ENABLED defaults to off. Apply to local or test databases only until Abdullah says deploy.
CREATE TABLE outreach_metros (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  state text CHECK (state IS NULL OR state ~ '^[A-Z]{2}$'),
  rank_order integer NOT NULL DEFAULT 1 CHECK (rank_order >= 1),
  batch_size integer NOT NULL DEFAULT 5 CHECK (batch_size BETWEEN 1 AND 50),
  active_batches integer NOT NULL DEFAULT 1 CHECK (active_batches >= 0),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);
--> statement-breakpoint
CREATE TABLE outreach_owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
  metro_id uuid,
  business_name text NOT NULL CHECK (length(btrim(business_name)) BETWEEN 1 AND 200),
  owner_name text CHECK (owner_name IS NULL OR length(owner_name) <= 200),
  website text CHECK (website IS NULL OR length(website) <= 300),
  city text CHECK (city IS NULL OR length(city) <= 120),
  state text CHECK (state IS NULL OR state ~ '^[A-Z]{2}$' AND state NOT IN ('FL','OK')),
  rank_in_metro integer CHECK (rank_in_metro IS NULL OR rank_in_metro >= 1),
  main_problem text NOT NULL DEFAULT '' CHECK (length(main_problem) <= 400),
  second_problem text NOT NULL DEFAULT '' CHECK (length(second_problem) <= 400),
  custom_project_url text CHECK (custom_project_url IS NULL OR length(custom_project_url) <= 500),
  loom_url text CHECK (loom_url IS NULL OR length(loom_url) <= 500),
  source text NOT NULL DEFAULT 'manual' CHECK (length(source) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new','in_sequence','replied','booked','declined','do_not_contact')),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  import_batch text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, metro_id) REFERENCES outreach_metros (tenant_id, id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX outreach_owners_metro_rank_idx ON outreach_owners (tenant_id, metro_id, rank_in_metro);
--> statement-breakpoint
CREATE UNIQUE INDEX outreach_owners_dedupe_idx
  ON outreach_owners (tenant_id, lower(btrim(business_name)), coalesce(upper(state), ''), coalesce(lower(city), ''));
--> statement-breakpoint
CREATE TABLE outreach_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('owner_cell','business_phone','email','linkedin','instagram','other')),
  value text NOT NULL CHECK (length(btrim(value)) BETWEEN 1 AND 300),
  source text NOT NULL DEFAULT '' CHECK (length(source) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, owner_id, kind, value),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES outreach_owners (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE outreach_touches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES agency_workspaces(tenant_id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  contact_id uuid,
  seq integer NOT NULL CHECK (seq >= 1),
  channel text NOT NULL CHECK (channel IN ('call','linkedin','instagram','other')),
  due_on date NOT NULL,
  message_template text NOT NULL DEFAULT '' CHECK (length(message_template) <= 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','skipped')),
  done_at timestamptz,
  done_by uuid REFERENCES users(id) ON DELETE SET NULL,
  outcome text NOT NULL DEFAULT '' CHECK (length(outcome) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, owner_id, seq),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES outreach_owners (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, contact_id) REFERENCES outreach_contacts (tenant_id, id) ON DELETE SET NULL (contact_id),
  CHECK ((status = 'pending') = (done_at IS NULL))
);
--> statement-breakpoint
CREATE INDEX outreach_touches_due_idx ON outreach_touches (tenant_id, status, due_on);
--> statement-breakpoint
SELECT app_enable_tenant_rls('outreach_metros'::regclass);
--> statement-breakpoint
SELECT app_enable_tenant_rls('outreach_owners'::regclass);
--> statement-breakpoint
SELECT app_enable_tenant_rls('outreach_contacts'::regclass);
--> statement-breakpoint
SELECT app_enable_tenant_rls('outreach_touches'::regclass);
--> statement-breakpoint
GRANT SELECT, DELETE ON outreach_metros, outreach_owners, outreach_contacts, outreach_touches TO kynetic_rollup;
