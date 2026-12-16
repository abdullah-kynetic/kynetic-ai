-- SPEC-5-01 and OQ-5-09: public routes reach form data only through these functions. They return the
-- published definition and the pinned wordings, never drafts and never another business's rows.
GRANT SELECT ON forms, form_versions, consent_wordings, tenants, tenant_modules TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public_form(p_form_id uuid, p_tenant_slug text, p_form_slug text)
RETURNS TABLE (
  tenant_id uuid, form_id uuid, slug text, name text, success_message text, redirect_url text,
  allowed_embed_origins text[], version_id uuid, version int, definition jsonb, wordings jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT f.tenant_id, f.id, f.slug, f.name, f.success_message, f.redirect_url, f.allowed_embed_origins,
         v.id, v.version, v.definition,
         (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                   'id', w.id, 'key', w.key, 'version', w.version, 'channel', w.channel,
                   'text', w.text, 'textSha256', w.text_sha256) ORDER BY w.key), '[]'::jsonb)
            FROM consent_wordings w WHERE w.id = ANY(v.consent_wording_ids) AND w.tenant_id = f.tenant_id)
    FROM forms f
    JOIN tenants t ON t.id = f.tenant_id
    JOIN form_versions v ON v.id = f.published_version_id AND v.tenant_id = f.tenant_id
   WHERE f.status = 'published' AND f.archived_at IS NULL AND v.published_at IS NOT NULL
     AND t.status NOT IN ('suspended', 'offboarded')
     AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id = f.tenant_id AND m.module_key = 'forms' AND m.enabled)
     AND ((p_form_id IS NOT NULL AND f.id = p_form_id)
       OR (p_form_id IS NULL AND t.slug = lower(p_tenant_slug) AND f.slug = lower(p_form_slug)))
     AND app_role() IN ('system', 'public_booking') $$;
--> statement-breakpoint
ALTER FUNCTION public_form(uuid, text, text) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_form(uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_form(uuid, text, text) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
