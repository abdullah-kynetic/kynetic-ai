-- SPEC-4-S1-03: recipe settings are versioned. One place holds a recipe's on/off and settings.
ALTER TABLE automations ADD COLUMN config_version integer NOT NULL DEFAULT 1 CHECK (config_version >= 1);
--> statement-breakpoint
ALTER TABLE automations ADD COLUMN config_hash text;
