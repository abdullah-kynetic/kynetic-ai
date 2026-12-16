-- SPEC-2-01: services, resources, weekly rules and exceptions. One "Main calendar" resource per tenant.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
CREATE TABLE resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  kind text NOT NULL DEFAULT 'calendar' CHECK (kind IN ('staff','room','crew','calendar')),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  timezone text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);
--> statement-breakpoint
CREATE TABLE services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  description text CHECK (description IS NULL OR length(description) <= 2000),
  duration_minutes int NOT NULL CHECK (duration_minutes BETWEEN 5 AND 1440),
  buffer_before_minutes int NOT NULL DEFAULT 0 CHECK (buffer_before_minutes BETWEEN 0 AND 240),
  buffer_after_minutes int NOT NULL DEFAULT 0 CHECK (buffer_after_minutes BETWEEN 0 AND 240),
  slot_step_minutes int NOT NULL DEFAULT 15 CHECK (slot_step_minutes BETWEEN 5 AND 240),
  min_notice_minutes int NOT NULL DEFAULT 120 CHECK (min_notice_minutes >= 0),
  max_horizon_days int NOT NULL DEFAULT 60 CHECK (max_horizon_days BETWEEN 1 AND 365),
  public boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  intake_questions jsonb NOT NULL DEFAULT '[]',
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, slug)
);
--> statement-breakpoint
CREATE TABLE service_resources (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  service_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  PRIMARY KEY (service_id, resource_id),
  FOREIGN KEY (tenant_id, service_id) REFERENCES services (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, resource_id) REFERENCES resources (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE availability_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  resource_id uuid NOT NULL,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time time NOT NULL,
  end_time time NOT NULL CHECK (end_time > start_time),
  effective_from date,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from),
  FOREIGN KEY (tenant_id, resource_id) REFERENCES resources (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT availability_rules_no_overlap EXCLUDE USING gist (
    resource_id WITH =,
    weekday WITH =,
    int4range((extract(epoch FROM start_time) / 60)::int, (extract(epoch FROM end_time) / 60)::int) WITH &&,
    daterange(coalesce(effective_from, '-infinity'::date), coalesce(effective_to, 'infinity'::date), '[]') WITH &&
  ) DEFERRABLE INITIALLY IMMEDIATE
);
--> statement-breakpoint
CREATE INDEX availability_rules_idx ON availability_rules (tenant_id, resource_id, weekday);
--> statement-breakpoint
CREATE TABLE availability_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  resource_id uuid,
  on_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('closed','custom')),
  start_time time,
  end_time time,
  reason text,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','holiday_seed')),
  CHECK (
    (kind = 'closed' AND start_time IS NULL AND end_time IS NULL) OR
    (kind = 'custom' AND start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time)
  ),
  FOREIGN KEY (tenant_id, resource_id) REFERENCES resources (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX availability_exceptions_idx ON availability_exceptions (tenant_id, on_date);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY[
  'resources','services','service_resources','availability_rules','availability_exceptions'
]::regclass[]) AS t;
--> statement-breakpoint
ALTER TABLE resources DISABLE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO resources (tenant_id, kind, name) SELECT id, 'calendar', 'Main calendar' FROM tenants;
--> statement-breakpoint
ALTER TABLE resources ENABLE ROW LEVEL SECURITY;
