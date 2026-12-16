-- SPEC-1-04, SPEC-1-05 (and 1-11 columns): additive fields on messages.
ALTER TABLE messages
  ADD COLUMN num_media integer NOT NULL DEFAULT 0,
  ADD COLUMN media jsonb,
  ADD COLUMN match_state text CHECK (match_state IN ('matched','unknown_sender','ambiguous')),
  ADD COLUMN read_at timestamptz,
  ADD COLUMN segments integer,
  ADD COLUMN price_micros bigint,
  ADD COLUMN price_unit text,
  ADD COLUMN error_class text CHECK (error_class IN
    ('carrier_filtered','unreachable','landline','invalid_number','opted_out','unregistered','provider','unknown')),
  ADD COLUMN est_cost_micros bigint,
  ADD COLUMN price_estimated boolean NOT NULL DEFAULT false;
--> statement-breakpoint
UPDATE messages SET match_state = CASE WHEN contact_id IS NULL THEN 'unknown_sender' ELSE 'matched' END
  WHERE direction = 'inbound';
