-- SPEC-5-07 step 3: the weekly public.audit job works across tenants, so it first asks which published
-- pages are live. Same rules as public_page_by_slug (1231): published, not archived, the business not
-- suspended or offboarded, Landing pages turned on. System role only, owned by kynetic_rollup.
CREATE FUNCTION public_audit_pages()
RETURNS TABLE (tenant_id uuid, tenant_slug text, page_id uuid, page_slug text, version_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.tenant_id, t.slug, p.id, p.slug, p.published_version_id
      FROM landing_pages p
      JOIN tenants t ON t.id = p.tenant_id
      JOIN landing_page_versions v ON v.id = p.published_version_id AND v.tenant_id = p.tenant_id
     WHERE p.status = 'published' AND p.archived_at IS NULL AND v.published_at IS NOT NULL
       AND t.status NOT IN ('suspended', 'offboarded')
       AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id = p.tenant_id AND m.module_key = 'sites' AND m.enabled)
     ORDER BY p.tenant_id, p.id;
END $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION public_audit_pages() OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_audit_pages() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_audit_pages() TO kynetic_worker;
