-- SPEC-6-02: platform-wide email use per UTC day, for the Resend Free tier budget (100/day, 3,000/month).
-- Global table, no tenant_id; the runtime roles read and write it, the app checks staff before showing it.
CREATE TABLE email_platform_usage (
  day date PRIMARY KEY,
  system_sent integer NOT NULL DEFAULT 0 CHECK (system_sent >= 0),
  marketing_sent integer NOT NULL DEFAULT 0 CHECK (marketing_sent >= 0)
);
--> statement-breakpoint
REVOKE ALL ON email_platform_usage FROM kynetic_auth;
--> statement-breakpoint
ALTER TABLE email_platform_usage ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE email_platform_usage FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY runtime_all ON email_platform_usage FOR ALL TO kynetic_app, kynetic_worker USING (true) WITH CHECK (true);
--> statement-breakpoint
REVOKE DELETE ON email_platform_usage FROM kynetic_app, kynetic_worker;
