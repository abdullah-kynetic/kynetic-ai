-- SPEC-2-01: appointments get a resource, a source, buffer-aware block columns and an exclusion
-- constraint, so two bookings can never overlap on one resource whatever code writes them.
ALTER TABLE appointments
  ADD COLUMN resource_id uuid,
  ADD COLUMN service_id uuid,
  ADD COLUMN blocks_from timestamptz,
  ADD COLUMN blocks_until timestamptz,
  ADD COLUMN source text NOT NULL DEFAULT 'staff'
    CHECK (source IN ('staff','alex','api','public_page','calendar_sync','agency_page'));
--> statement-breakpoint
-- Backfill (runs as owner, bypassing nothing but not needed: owner is not covered by the app policies).
ALTER TABLE appointments DISABLE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE appointments a SET
  resource_id = (SELECT r.id FROM resources r WHERE r.tenant_id = a.tenant_id ORDER BY r.created_at LIMIT 1),
  blocks_from = a.starts_at,
  blocks_until = a.ends_at,
  source = CASE a.booked_by WHEN 'alex' THEN 'alex' WHEN 'automation' THEN 'api' ELSE 'staff' END;
--> statement-breakpoint
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Refuse to add the constraint while legacy overlaps exist. Nothing is deleted automatically.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM appointments x JOIN appointments y
    ON x.tenant_id = y.tenant_id AND x.resource_id = y.resource_id AND x.id < y.id
   AND x.status <> 'cancelled' AND y.status <> 'cancelled'
   AND tstzrange(x.blocks_from, x.blocks_until, '[)') && tstzrange(y.blocks_from, y.blocks_until, '[)');
  IF n > 0 THEN
    RAISE EXCEPTION 'SPEC-2-01: % overlapping appointment pairs exist; resolve them before adding the constraint', n;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE appointments
  ALTER COLUMN resource_id SET NOT NULL,
  ALTER COLUMN blocks_from SET NOT NULL,
  ALTER COLUMN blocks_until SET NOT NULL,
  ADD CONSTRAINT appointments_blocks_check CHECK (blocks_from <= starts_at AND blocks_until >= ends_at),
  ADD FOREIGN KEY (tenant_id, resource_id) REFERENCES resources (tenant_id, id) ON DELETE RESTRICT,
  ADD FOREIGN KEY (tenant_id, service_id) REFERENCES services (tenant_id, id) ON DELETE SET NULL (service_id);
--> statement-breakpoint
ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap EXCLUDE USING gist (
  tenant_id WITH =, resource_id WITH =, tstzrange(blocks_from, blocks_until, '[)') WITH &&
) WHERE (status <> 'cancelled');
--> statement-breakpoint
-- Legacy writers (calendar sync, seeds, shop) know nothing of resources or buffers. This trigger
-- fills the defaults, and keeps blocks in step when only the times change (old buffers are kept).
CREATE OR REPLACE FUNCTION appointments_fill_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pre interval; post interval;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.resource_id IS NULL THEN
      SELECT id INTO NEW.resource_id FROM resources
        WHERE tenant_id = NEW.tenant_id AND active ORDER BY created_at LIMIT 1;
      IF NEW.resource_id IS NULL THEN
        INSERT INTO resources (tenant_id, kind, name) VALUES (NEW.tenant_id, 'calendar', 'Main calendar')
          ON CONFLICT (tenant_id, name) DO UPDATE SET active = true
          RETURNING id INTO NEW.resource_id;
      END IF;
    END IF;
    NEW.blocks_from := coalesce(NEW.blocks_from, NEW.starts_at);
    NEW.blocks_until := coalesce(NEW.blocks_until, NEW.ends_at);
  ELSIF (NEW.starts_at <> OLD.starts_at OR NEW.ends_at <> OLD.ends_at)
        AND NEW.blocks_from = OLD.blocks_from AND NEW.blocks_until = OLD.blocks_until THEN
    pre := OLD.starts_at - OLD.blocks_from;
    post := OLD.blocks_until - OLD.ends_at;
    NEW.blocks_from := NEW.starts_at - pre;
    NEW.blocks_until := NEW.ends_at + post;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER appointments_fill_defaults BEFORE INSERT OR UPDATE ON appointments
  FOR EACH ROW EXECUTE FUNCTION appointments_fill_defaults();
