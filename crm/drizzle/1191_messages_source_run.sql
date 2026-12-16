-- SPEC-4-S1-01: which run and recipe caused an automated send.
ALTER TABLE messages ADD COLUMN source_run_id uuid;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN source_recipe text CHECK (source_recipe IS NULL OR char_length(source_recipe) <= 64);
--> statement-breakpoint
CREATE INDEX messages_source_run_idx ON messages (tenant_id, source_run_id) WHERE source_run_id IS NOT NULL;
