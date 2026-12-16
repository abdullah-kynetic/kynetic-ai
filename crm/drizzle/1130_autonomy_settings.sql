-- SPEC-1-AUTO (T1-D): per-client autonomy limits for AI texting and calling, enforced in the outbound gate.
-- Row absent = every default below = everything off. Real sending also needs OUTBOUND_ENABLED and a go-live yes.
CREATE TABLE tenant_autonomy_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  ai_text_enabled boolean NOT NULL DEFAULT false,
  ai_call_enabled boolean NOT NULL DEFAULT false,
  eligible_origins text[] NOT NULL DEFAULT ARRAY['inbound_inquiry','consented_contact']::text[]
    CHECK (eligible_origins <@ ARRAY['inbound_inquiry','consented_contact','existing_customer','referral','manual']::text[]),
  max_ai_texts_per_lead_day int NOT NULL DEFAULT 2 CHECK (max_ai_texts_per_lead_day BETWEEN 0 AND 10),
  max_ai_texts_per_lead_week int NOT NULL DEFAULT 4 CHECK (max_ai_texts_per_lead_week BETWEEN 0 AND 30),
  max_ai_calls_per_lead_day int NOT NULL DEFAULT 1 CHECK (max_ai_calls_per_lead_day BETWEEN 0 AND 3),
  max_ai_calls_per_lead_week int NOT NULL DEFAULT 3 CHECK (max_ai_calls_per_lead_week BETWEEN 0 AND 6),
  max_ai_contacts_per_day int NOT NULL DEFAULT 25 CHECK (max_ai_contacts_per_day BETWEEN 0 AND 500),
  clear_refusal_ends_ai_contact boolean NOT NULL DEFAULT true,
  disclose_ai boolean NOT NULL DEFAULT true CHECK (disclose_ai),
  handoff_topics text[] NOT NULL DEFAULT ARRAY['emergency','safety','complaint','legal','medical']::text[],
  human_line_e164 text CHECK (human_line_e164 IS NULL OR human_line_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  allowed_claims jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(allowed_claims) = 'object'),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT ai_call_enabled OR human_line_e164 IS NOT NULL)
);
--> statement-breakpoint
SELECT app_enable_tenant_rls('tenant_autonomy_settings'::regclass);
--> statement-breakpoint
ALTER TABLE contacts
  ADD COLUMN lead_origin text CHECK (lead_origin IS NULL OR lead_origin IN
    ('inbound_inquiry','consented_contact','existing_customer','referral','manual','imported','purchased','scraped')),
  ADD COLUMN ai_paused_at timestamptz,
  ADD COLUMN ai_contact_stopped_at timestamptz;
