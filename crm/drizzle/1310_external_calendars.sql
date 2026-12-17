-- SPEC-2-05 (busy-time half): staff calendar connections and the busy time read from them.
-- Busy blocks are extra blocked intervals for the connection's resource; they never become
-- appointments, so the 1141 exclusion constraint stays about portal bookings only.
-- Tokens are not stored here: they live in tenant_secrets (provider 'google_calendar', name 'conn:<id>').
-- The push half (external_event_links, calendar_conflicts) is not built yet.
CREATE TABLE external_calendar_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  resource_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('google', 'calcom')),
  account_email text CHECK (account_email IS NULL OR length(account_email) <= 320),
  calendar_id text NOT NULL CHECK (length(btrim(calendar_id)) BETWEEN 1 AND 300),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'needs_reauth', 'error', 'paused')),
  sync_token text,
  channel_id text,
  channel_expires_at timestamptz,
  last_synced_at timestamptz,
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, user_id, provider, calendar_id),
  FOREIGN KEY (tenant_id, resource_id) REFERENCES resources (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('external_calendar_connections'::regclass);
--> statement-breakpoint
CREATE TABLE external_busy_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  connection_id uuid NOT NULL,
  external_event_id text NOT NULL CHECK (length(external_event_id) BETWEEN 1 AND 1024),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  transparency text NOT NULL DEFAULT 'opaque' CHECK (transparency = 'opaque'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  UNIQUE (connection_id, external_event_id),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES external_calendar_connections (tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX external_busy_blocks_window_idx ON external_busy_blocks (tenant_id, connection_id, starts_at, ends_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls('external_busy_blocks'::regclass);
