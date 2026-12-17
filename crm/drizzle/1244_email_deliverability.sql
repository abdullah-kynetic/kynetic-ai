-- SPEC-6-06: per-tenant, per-stream send and bounce counts by UTC day, and the pause state.
CREATE TABLE email_stream_stats (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  stream text NOT NULL CHECK (stream IN ('system','marketing')),
  day date NOT NULL,
  sent integer NOT NULL DEFAULT 0,
  delivered integer NOT NULL DEFAULT 0,
  hard_bounced integer NOT NULL DEFAULT 0,
  soft_bounced integer NOT NULL DEFAULT 0,
  complained integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, stream, day)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('email_stream_stats'::regclass);
--> statement-breakpoint
REVOKE DELETE ON email_stream_stats FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE TABLE email_stream_state (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  stream text NOT NULL CHECK (stream IN ('system','marketing')),
  state text NOT NULL DEFAULT 'ok' CHECK (state IN ('ok','warning','paused')),
  reason text,
  since timestamptz NOT NULL DEFAULT now(),
  resumed_by uuid,
  resumed_at timestamptz,
  note text,
  PRIMARY KEY (tenant_id, stream)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('email_stream_state'::regclass);
--> statement-breakpoint
REVOKE DELETE ON email_stream_state FROM kynetic_app, kynetic_worker;
