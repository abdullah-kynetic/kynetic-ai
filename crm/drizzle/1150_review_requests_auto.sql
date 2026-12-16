-- SPEC-2-07: automatic review requests. Every customer is asked. No rating, sentiment or score column
-- exists on these tables and none may be added to decide whether a request goes out.
ALTER TABLE review_requests
  ADD COLUMN source text NOT NULL DEFAULT 'manual'
    CONSTRAINT review_requests_source_check CHECK (source IN ('manual','appointment','job','api')),
  ADD COLUMN source_ref uuid,
  ADD COLUMN send_after timestamptz,
  ADD COLUMN sent_at timestamptz,
  ADD COLUMN clicked_at timestamptz,
  ADD COLUMN cancel_reason text,
  ADD COLUMN link_token_hash text;
--> statement-breakpoint
-- The same completion never queues twice.
CREATE UNIQUE INDEX review_requests_source_ref_key
  ON review_requests (tenant_id, source, source_ref) WHERE source_ref IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX review_requests_link_token_key
  ON review_requests (link_token_hash) WHERE link_token_hash IS NOT NULL;
--> statement-breakpoint
GRANT UPDATE (source_ref, send_after, sent_at, clicked_at, cancel_reason, link_token_hash)
  ON review_requests TO kynetic_app, kynetic_worker;
--> statement-breakpoint
CREATE TABLE review_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  auto_request_enabled boolean NOT NULL DEFAULT false,
  delay_minutes integer NOT NULL DEFAULT 1440 CHECK (delay_minutes BETWEEN 0 AND 20160),
  window_days integer NOT NULL DEFAULT 90 CHECK (window_days BETWEEN 7 AND 730),
  channel_preference text NOT NULL DEFAULT 'sms_then_email'
    CHECK (channel_preference IN ('sms_then_email','email_then_sms','sms','email')),
  message_template text CHECK (message_template IS NULL OR length(message_template) <= 400),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('review_settings'::regclass);
--> statement-breakpoint
-- Public click redirect: resolves a hashed token to the review link and records the first click.
-- Pre-tenant, so a SECURITY DEFINER function owned by the roll-up role, like service_token_lookup.
GRANT SELECT ON review_requests, tenants TO kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON tenant_modules TO kynetic_rollup;
--> statement-breakpoint
GRANT UPDATE (clicked_at) ON review_requests TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE FUNCTION review_redirect_target(p_hash text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_url text;
BEGIN
  SELECT m.config ->> 'review_url' INTO v_url
  FROM review_requests r
  JOIN tenant_modules m ON m.tenant_id = r.tenant_id AND m.module_key = 'opm'
  WHERE r.link_token_hash = p_hash AND r.status IN ('sent','completed');
  IF v_url IS NULL OR v_url NOT LIKE 'https://%' THEN RETURN NULL; END IF;
  UPDATE review_requests SET clicked_at = now()
    WHERE link_token_hash = p_hash AND clicked_at IS NULL;
  RETURN v_url;
END $$;
--> statement-breakpoint
ALTER FUNCTION review_redirect_target(text) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION review_redirect_target(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION review_redirect_target(text) TO kynetic_app, kynetic_worker;
