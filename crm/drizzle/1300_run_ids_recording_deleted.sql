-- SPEC-O1 section 3: the run that created each message and call row. NULL for rows written outside a
-- run (or with the recorder off). No foreign key: run headers are pruned after 13 months.
ALTER TABLE messages ADD COLUMN run_id uuid;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN run_id uuid;
--> statement-breakpoint
CREATE INDEX messages_run_idx ON messages (tenant_id, run_id) WHERE run_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX calls_run_idx ON calls (tenant_id, run_id) WHERE run_id IS NOT NULL;
--> statement-breakpoint
-- SPEC-1-10-A6 and A7: when a stored recording was removed (retention or a delete on request), so the
-- call screen can say "deleted" instead of "not recorded".
ALTER TABLE calls ADD COLUMN recording_deleted_at timestamptz;
