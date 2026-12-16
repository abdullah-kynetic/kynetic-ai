-- SPEC-2-02: public booking page settings, submissions log, and the page resolver.
CREATE TABLE booking_page_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  headline text CHECK (headline IS NULL OR length(headline) <= 120),
  intro text CHECK (intro IS NULL OR length(intro) <= 600),
  confirmation_text text CHECK (confirmation_text IS NULL OR length(confirmation_text) <= 600),
  show_phone boolean NOT NULL DEFAULT true,
  require_phone boolean NOT NULL DEFAULT false,
  sms_consent_text text NOT NULL DEFAULT 'Text me about this appointment. Message and data rates may apply. Reply STOP to opt out.',
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE booking_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 64),
  contact_id uuid,
  appointment_id uuid,
  ip_hash text,
  user_agent_hash text,
  outcome text NOT NULL CHECK (outcome IN ('booked','conflict','rejected_spam','rate_limited','invalid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);
--> statement-breakpoint
CREATE INDEX booking_submissions_created_idx ON booking_submissions (tenant_id, created_at);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['booking_page_settings','booking_submissions']::regclass[]) AS t;
--> statement-breakpoint
GRANT SELECT ON tenants, booking_page_settings, services TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
-- Resolves the public page for one business by slug (or tenant id found through a mapped host).
-- Returns public-safe columns and only services that are active and public. An unknown business, a
-- suspended one and a business with no public service all return no row, so the page cannot tell them apart.
CREATE OR REPLACE FUNCTION public_resolve_page(p_slug text, p_tenant_id uuid DEFAULT NULL)
RETURNS TABLE (
  tenant_id uuid, name text, logo_url text, primary_color text, timezone text, transfer_number_e164 text,
  headline text, intro text, confirmation_text text, show_phone boolean, require_phone boolean,
  sms_consent_text text, services jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT t.id, t.name, t.logo_url, t.primary_color, t.timezone, t.transfer_number_e164,
         s.headline, s.intro, s.confirmation_text,
         COALESCE(s.show_phone, true), COALESCE(s.require_phone, false),
         COALESCE(s.sms_consent_text, 'Text me about this appointment. Message and data rates may apply. Reply STOP to opt out.'),
         (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'id', v.id, 'slug', v.slug, 'name', v.name, 'description', v.description,
                    'durationMinutes', v.duration_minutes, 'intakeQuestions', v.intake_questions) ORDER BY v.sort, v.name), '[]'::jsonb)
            FROM services v WHERE v.tenant_id = t.id AND v.active AND v.public)
    FROM tenants t LEFT JOIN booking_page_settings s ON s.tenant_id = t.id
   WHERE ((p_tenant_id IS NOT NULL AND t.id = p_tenant_id) OR (p_tenant_id IS NULL AND t.slug = lower(p_slug)))
     AND t.status NOT IN ('suspended', 'offboarded')
     AND EXISTS (SELECT 1 FROM services v WHERE v.tenant_id = t.id AND v.active AND v.public)
     AND app_role() IN ('system', 'public_booking') $$;
--> statement-breakpoint
ALTER FUNCTION public_resolve_page(text, uuid) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_resolve_page(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_resolve_page(text, uuid) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
