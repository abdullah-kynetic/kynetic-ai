-- SPEC-5-05: template based landing pages. Versions freeze when published; a trigger refuses any block
-- that points at another business's form or image. Public render goes through public_page_by_slug().
CREATE TABLE landing_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9-]{3,60}$' AND slug NOT IN ('admin','api','sitemap')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  template_key text NOT NULL CHECK (template_key IN ('remodeler-lead','remodeler-booking','simple-contact')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','unpublished','archived')),
  published_version_id uuid,
  seo_title text CHECK (seo_title IS NULL OR length(seo_title) <= 70),
  seo_description text CHECK (seo_description IS NULL OR length(seo_description) <= 160),
  noindex boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX landing_pages_slug_uq ON landing_pages (tenant_id, slug) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE TABLE landing_page_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  page_id uuid NOT NULL,
  version int NOT NULL CHECK (version >= 1),
  blocks jsonb NOT NULL CHECK (jsonb_typeof(blocks) = 'array' AND pg_column_size(blocks) <= 131072),
  blocks_sha256 text,
  published_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (page_id, version),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (page_id, tenant_id) REFERENCES landing_pages (id, tenant_id) ON DELETE RESTRICT
);
--> statement-breakpoint
ALTER TABLE landing_pages ADD CONSTRAINT landing_pages_published_version_fk
  FOREIGN KEY (published_version_id, tenant_id) REFERENCES landing_page_versions (id, tenant_id);
--> statement-breakpoint
CREATE TABLE page_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  page_id uuid NOT NULL,
  storage_key text NOT NULL,
  detected_type text NOT NULL CHECK (detected_type IN ('jpeg','png','webp')),
  width int NOT NULL CHECK (width BETWEEN 1 AND 1600),
  height int NOT NULL CHECK (height > 0),
  size_bytes int NOT NULL CHECK (size_bytes BETWEEN 1 AND 3145728),
  alt_text text NOT NULL CHECK (length(btrim(alt_text)) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  CHECK (storage_key LIKE tenant_id::text || '/pages/' || page_id::text || '/%'),
  FOREIGN KEY (page_id, tenant_id) REFERENCES landing_pages (id, tenant_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION landing_versions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b jsonb; ref text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'landing_page_versions: published version % is immutable', OLD.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  FOR b IN SELECT * FROM jsonb_array_elements(NEW.blocks) LOOP
    ref := b->>'formId';
    IF ref IS NOT NULL AND NOT EXISTS (SELECT 1 FROM forms f WHERE f.id = ref::uuid AND f.tenant_id = NEW.tenant_id) THEN
      RAISE EXCEPTION 'landing page block references a form that is not in this business' USING ERRCODE = 'foreign_key_violation';
    END IF;
    ref := b->>'imageAssetId';
    IF ref IS NOT NULL AND NOT EXISTS (SELECT 1 FROM page_assets a WHERE a.id = ref::uuid AND a.tenant_id = NEW.tenant_id) THEN
      RAISE EXCEPTION 'landing page block references an image that is not in this business' USING ERRCODE = 'foreign_key_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER landing_versions_guard BEFORE INSERT OR UPDATE ON landing_page_versions
  FOR EACH ROW EXECUTE FUNCTION landing_versions_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION landing_versions_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'landing_page_versions: published version % cannot be deleted', OLD.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER landing_versions_no_delete BEFORE DELETE ON landing_page_versions
  FOR EACH ROW EXECUTE FUNCTION landing_versions_no_delete();
--> statement-breakpoint
SELECT app_enable_tenant_rls(t) FROM unnest(ARRAY['landing_pages','landing_page_versions','page_assets']::regclass[]) AS t;
--> statement-breakpoint
REVOKE DELETE ON landing_pages, page_assets FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
GRANT SELECT ON landing_pages, landing_page_versions, page_assets TO kynetic_rollup;
--> statement-breakpoint
GRANT SELECT ON tenants, tenant_modules TO kynetic_rollup;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public_page_by_slug(p_tenant_slug text, p_page_slug text)
RETURNS TABLE (tenant_id uuid, tenant_slug text, tenant_name text, brand_color text, page_id uuid, version_id uuid,
               seo_title text, seo_description text, noindex boolean, blocks jsonb, assets jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.tenant_id, t.slug, t.name, t.primary_color, p.id, v.id, p.seo_title, p.seo_description, p.noindex, v.blocks,
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', a.id, 'storageKey', a.storage_key, 'width', a.width,
                   'height', a.height, 'alt', a.alt_text, 'sizeBytes', a.size_bytes)), '[]'::jsonb)
            FROM page_assets a WHERE a.page_id = p.id AND a.tenant_id = p.tenant_id)
    FROM landing_pages p
    JOIN tenants t ON t.id = p.tenant_id
    JOIN landing_page_versions v ON v.id = p.published_version_id AND v.tenant_id = p.tenant_id
   WHERE t.slug = lower(p_tenant_slug) AND p.slug = lower(p_page_slug)
     AND p.status = 'published' AND p.archived_at IS NULL AND v.published_at IS NOT NULL
     AND t.status NOT IN ('suspended', 'offboarded')
     AND EXISTS (SELECT 1 FROM tenant_modules m WHERE m.tenant_id = p.tenant_id AND m.module_key = 'sites' AND m.enabled)
     AND app_role() IN ('system', 'public_booking') $$;
--> statement-breakpoint
ALTER FUNCTION public_page_by_slug(text, text) OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public_page_by_slug(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_page_by_slug(text, text) TO kynetic_app, kynetic_worker;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
