-- SPEC-5-04: post-job surveys. Templates and versions (frozen once published), single-use invitations
-- addressed by a hashed token, and responses written only through record_survey_response().
ALTER TABLE module_catalog NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE module_catalog DROP CONSTRAINT IF EXISTS module_catalog_module_key_check;
--> statement-breakpoint
ALTER TABLE module_catalog ADD CONSTRAINT module_catalog_module_key_check CHECK (module_key IN (
  'platform','alex_core','quote_followup','after_hours','missed_call_textback',
  'reactivation','opm','followup_bundle','crm','shop_ops','forms','surveys','sites'));
--> statement-breakpoint
INSERT INTO module_catalog (module_key, label, always_on) VALUES
  ('surveys', 'Surveys', false),
  ('sites', 'Landing pages', false)
ON CONFLICT (module_key) DO NOTHING;
--> statement-breakpoint
ALTER TABLE module_catalog FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE survey_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  published_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX survey_templates_name_uq ON survey_templates (tenant_id, lower(name)) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE TABLE survey_template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  template_id uuid NOT NULL,
  version int NOT NULL CHECK (version >= 1),
  questions jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) BETWEEN 1 AND 5),
  thank_you_text text NOT NULL DEFAULT 'Thank you. We read every answer.' CHECK (length(thank_you_text) <= 500),
  review_url text CHECK (review_url IS NULL OR review_url ~ '^https://'),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, version),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (template_id, tenant_id) REFERENCES survey_templates (id, tenant_id) ON DELETE RESTRICT
);
--> statement-breakpoint
ALTER TABLE survey_templates ADD CONSTRAINT survey_templates_published_version_fk
  FOREIGN KEY (published_version_id, tenant_id) REFERENCES survey_template_versions (id, tenant_id);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION survey_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'survey_template_versions: published version % is immutable', OLD.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER survey_versions_immutable BEFORE UPDATE OR DELETE ON survey_template_versions
  FOR EACH ROW EXECUTE FUNCTION survey_versions_immutable();
--> statement-breakpoint
CREATE TABLE survey_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  template_version_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  deal_id uuid,
  job_ref text CHECK (job_ref IS NULL OR length(job_ref) <= 120),
  token_hash text NOT NULL CHECK (length(token_hash) = 64),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days',
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, token_hash),
  FOREIGN KEY (template_version_id, tenant_id) REFERENCES survey_template_versions (id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (contact_id, tenant_id) REFERENCES contacts (id, tenant_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX survey_invitations_token_idx ON survey_invitations (token_hash);
--> statement-breakpoint
CREATE UNIQUE INDEX survey_invitations_open_uq ON survey_invitations
  (tenant_id, contact_id, template_version_id, coalesce(job_ref, '')) WHERE used_at IS NULL;
--> statement-breakpoint
CREATE TABLE survey_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  invitation_id uuid NOT NULL UNIQUE,
  contact_id uuid NOT NULL,
  deal_id uuid,
  template_version_id uuid NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  ip inet,
  score_summary smallint,
  UNIQUE (id, tenant_id),
  FOREIGN KEY (invitation_id, tenant_id) REFERENCES survey_invitations (id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (contact_id, tenant_id) REFERENCES contacts (id, tenant_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX survey_responses_tenant_idx ON survey_responses (tenant_id, completed_at DESC);
--> statement-breakpoint
CREATE TABLE survey_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  response_id uuid NOT NULL,
  question_key text NOT NULL,
  value_int int,
  value_text text CHECK (value_text IS NULL OR length(value_text) <= 1000),
  UNIQUE (response_id, question_key),
  FOREIGN KEY (response_id, tenant_id) REFERENCES survey_responses (id, tenant_id) ON DELETE CASCADE
);
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['survey_templates','survey_template_versions','survey_invitations','survey_responses','survey_answers']::regclass[]) AS t;
--> statement-breakpoint
-- Responses are append only for the app roles; they arrive only through record_survey_response().
REVOKE INSERT, UPDATE, DELETE ON survey_responses, survey_answers FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE DELETE ON survey_templates, survey_template_versions, survey_invitations FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON survey_templates, survey_template_versions, survey_invitations, survey_responses, survey_answers TO kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON tenants, tenant_modules, contacts TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
-- Public read: the invitation, its frozen questions and the review link, by token hash. Neutral for
-- unknown, used, expired, suspended or module-off, so the page cannot tell them apart.
CREATE OR REPLACE FUNCTION public_survey(p_token_hash text)
RETURNS TABLE (invitation_id uuid, tenant_id uuid, template_version_id uuid, questions jsonb, thank_you_text text, review_url text, business_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT i.id, i.tenant_id, v.id, v.questions, v.thank_you_text, v.review_url, t.name
    FROM survey_invitations i
    JOIN survey_template_versions v ON v.id = i.template_version_id AND v.tenant_id = i.tenant_id
    JOIN tenants t ON t.id = i.tenant_id
   WHERE i.token_hash = p_token_hash AND i.used_at IS NULL AND i.expires_at > now()
     AND t.status NOT IN ('suspended', 'offboarded')
     AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id = i.tenant_id AND m.module_key = 'surveys' AND m.enabled)
     AND app_role() IN ('system', 'public_booking') $$;
--> statement-breakpoint
-- One response per invitation. Tenant, contact, deal and template version all come from the invitation,
-- never from the caller. A repeat call returns 'duplicate' and writes nothing.
CREATE OR REPLACE FUNCTION record_survey_response(p_token_hash text, p_answers jsonb, p_ip inet)
RETURNS TABLE (outcome text, response_id uuid, tenant_id uuid, contact_id uuid, deal_id uuid, score_summary smallint, thank_you_text text, review_url text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  inv survey_invitations%ROWTYPE;
  v survey_template_versions%ROWTYPE;
  q jsonb; a jsonb; rid uuid; score smallint := NULL; vi int; vt text;
BEGIN
  IF app_role() NOT IN ('system', 'public_booking') THEN RAISE EXCEPTION 'not allowed'; END IF;
  SELECT * INTO inv FROM survey_invitations WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found', NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::smallint, NULL::text, NULL::text; RETURN; END IF;
  SELECT * INTO v FROM survey_template_versions WHERE id = inv.template_version_id;
  IF inv.used_at IS NOT NULL THEN
    SELECT r.id, r.score_summary INTO rid, score FROM survey_responses r WHERE r.invitation_id = inv.id;
    RETURN QUERY SELECT 'duplicate', rid, inv.tenant_id, inv.contact_id, inv.deal_id, score, v.thank_you_text, v.review_url; RETURN;
  END IF;
  IF inv.expires_at <= now() THEN RETURN QUERY SELECT 'expired', NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::smallint, NULL::text, NULL::text; RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants t WHERE t.id = inv.tenant_id AND t.status NOT IN ('suspended','offboarded'))
     OR NOT EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id = inv.tenant_id AND m.module_key = 'surveys' AND m.enabled) THEN
    RETURN QUERY SELECT 'not_found', NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::smallint, NULL::text, NULL::text; RETURN;
  END IF;
  -- Unknown question keys are refused; a required question must be present.
  FOR a IN SELECT * FROM jsonb_array_elements(p_answers) LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v.questions) x WHERE x->>'key' = a->>'key') THEN
      RAISE EXCEPTION 'unknown question key' USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END LOOP;
  FOR q IN SELECT * FROM jsonb_array_elements(v.questions) LOOP
    IF (q->>'required')::boolean AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(p_answers) x WHERE x->>'key' = q->>'key' AND coalesce(x->>'value','') <> '') THEN
      RAISE EXCEPTION 'required question missing: %', q->>'key' USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END LOOP;
  INSERT INTO survey_responses (tenant_id, invitation_id, contact_id, deal_id, template_version_id, ip)
    VALUES (inv.tenant_id, inv.id, inv.contact_id, inv.deal_id, inv.template_version_id, p_ip) RETURNING id INTO rid;
  FOR a IN SELECT * FROM jsonb_array_elements(p_answers) LOOP
    SELECT * INTO q FROM jsonb_array_elements(v.questions) x WHERE x->>'key' = a->>'key';
    IF coalesce(a->>'value','') = '' THEN CONTINUE; END IF;
    IF q->>'type' IN ('rating_5','nps_10','yes_no') THEN
      vi := (a->>'value')::int; vt := NULL;
      IF (q->>'type' = 'rating_5' AND vi NOT BETWEEN 1 AND 5) OR (q->>'type' = 'nps_10' AND vi NOT BETWEEN 0 AND 10)
         OR (q->>'type' = 'yes_no' AND vi NOT IN (0,1)) THEN
        RAISE EXCEPTION 'answer out of range' USING ERRCODE = 'invalid_parameter_value';
      END IF;
      IF score IS NULL AND q->>'type' IN ('rating_5','nps_10') THEN score := vi; END IF;
    ELSE
      vi := NULL; vt := left(a->>'value', 1000);
      IF q->>'type' = 'single_select' AND NOT (q->'options') ? vt THEN
        RAISE EXCEPTION 'answer not an option' USING ERRCODE = 'invalid_parameter_value';
      END IF;
    END IF;
    INSERT INTO survey_answers (tenant_id, response_id, question_key, value_int, value_text)
      VALUES (inv.tenant_id, rid, a->>'key', vi, vt);
  END LOOP;
  UPDATE survey_responses SET score_summary = score WHERE id = rid;
  UPDATE survey_invitations SET used_at = now() WHERE id = inv.id;
  RETURN QUERY SELECT 'recorded', rid, inv.tenant_id, inv.contact_id, inv.deal_id, score, v.thank_you_text, v.review_url;
END $$;
--> statement-breakpoint
ALTER FUNCTION public_survey(text) OWNER TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION record_survey_response(text, jsonb, inet) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_survey(text), record_survey_response(text, jsonb, inet) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_survey(text), record_survey_response(text, jsonb, inet) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
