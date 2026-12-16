-- SPEC-6-04: suppression scope and source, soft-bounce counter. Additive; existing rows backfill to scope 'all', source 'provider'.
ALTER TABLE email_suppressions ADD COLUMN scope text NOT NULL DEFAULT 'all' CHECK (scope IN ('all','marketing'));
--> statement-breakpoint
ALTER TABLE email_suppressions ADD COLUMN source text NOT NULL DEFAULT 'provider'
  CHECK (source IN ('provider','unsubscribe_link','one_click','manual','import','reply_stop'));
--> statement-breakpoint
ALTER TABLE email_suppressions ADD COLUMN broadcast_id uuid;
--> statement-breakpoint
ALTER TABLE email_suppressions DROP CONSTRAINT email_suppressions_reason_check;
--> statement-breakpoint
ALTER TABLE email_suppressions ADD CONSTRAINT email_suppressions_reason_check
  CHECK (reason IN ('bounced','complained','unsubscribed','manual','invalid'));
--> statement-breakpoint
CREATE TABLE email_soft_bounces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  address text NOT NULL CHECK (address = lower(address)),
  provider_message_id text,
  code text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX email_soft_bounces_lookup_idx ON email_soft_bounces (tenant_id, address, occurred_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls('email_soft_bounces'::regclass);
--> statement-breakpoint
REVOKE DELETE ON email_soft_bounces FROM kynetic_app, kynetic_worker;
