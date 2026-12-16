-- SPEC-4-S1-04: an n8n run knows which recipe and which settings version it used.
ALTER TABLE runs ADD COLUMN recipe_key text CHECK (recipe_key IS NULL OR char_length(recipe_key) <= 64);
--> statement-breakpoint
ALTER TABLE runs ADD COLUMN settings_version integer;
