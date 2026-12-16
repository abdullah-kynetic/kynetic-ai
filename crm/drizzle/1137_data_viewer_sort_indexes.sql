-- T1-E / SPEC-O3: keyset paging indexes (tenant, default sort column, id) for the big viewer tables.
CREATE INDEX IF NOT EXISTS activities_tenant_occurred_id_idx ON activities (tenant_id, occurred_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS calls_tenant_started_id_idx ON calls (tenant_id, started_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS contacts_tenant_created_id_idx ON contacts (tenant_id, created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS runs_tenant_started_id_idx ON runs (tenant_id, started_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS webhook_events_tenant_received_id_idx ON webhook_events (tenant_id, received_at DESC, id DESC);
