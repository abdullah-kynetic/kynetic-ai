-- SPEC-2-11: a "close" link lets one prospect book one non-public service (the scope and close call).
ALTER TABLE booking_links DROP CONSTRAINT booking_links_purpose_check;
--> statement-breakpoint
ALTER TABLE booking_links ADD CONSTRAINT booking_links_purpose_check CHECK (purpose IN ('manage','rebook','close'));
--> statement-breakpoint
ALTER TABLE booking_links ADD COLUMN service_id uuid;
--> statement-breakpoint
ALTER TABLE booking_links ADD CONSTRAINT booking_links_close_needs_service CHECK (purpose <> 'close' OR service_id IS NOT NULL);
