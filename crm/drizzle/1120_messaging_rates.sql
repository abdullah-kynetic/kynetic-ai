-- SPEC-1-11: platform-level price table for text estimates.
CREATE TABLE messaging_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('outbound','inbound')),
  segment_micros bigint NOT NULL CHECK (segment_micros >= 0),
  carrier_fee_micros bigint NOT NULL DEFAULT 0 CHECK (carrier_fee_micros >= 0),
  effective_from date NOT NULL,
  UNIQUE (country, direction, effective_from)
);
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON messaging_rates FROM kynetic_app, kynetic_worker;
--> statement-breakpoint
INSERT INTO messaging_rates (country, direction, segment_micros, carrier_fee_micros, effective_from)
  VALUES ('US','outbound',8300,3000,'2026-01-01'), ('US','inbound',8300,0,'2026-01-01');
--> statement-breakpoint
ALTER TABLE messaging_rates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE messaging_rates FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY rates_select ON messaging_rates FOR SELECT TO kynetic_app, kynetic_worker USING (true);
