-- Message rules for Speed to Lead (with Missed Call Text Back). Nothing here sends anything.
-- 1. Stored phone line type, so a landline or an unknown line is never planned for a text.
ALTER TABLE contacts
  ADD COLUMN phone_line_type text CHECK (phone_line_type IS NULL OR phone_line_type IN ('mobile','voip','landline','unknown'));
--> statement-breakpoint
-- 2. The first missed-call text waits 5 to 30 seconds. Existing rows are moved inside the range first.
UPDATE tenant_missed_call_settings SET delay_seconds = LEAST(GREATEST(delay_seconds, 5), 30);
--> statement-breakpoint
ALTER TABLE tenant_missed_call_settings DROP CONSTRAINT tenant_missed_call_settings_delay_seconds_check;
--> statement-breakpoint
ALTER TABLE tenant_missed_call_settings
  ADD CONSTRAINT tenant_missed_call_settings_delay_seconds_check CHECK (delay_seconds BETWEEN 5 AND 30);
--> statement-breakpoint
ALTER TABLE tenant_missed_call_settings ALTER COLUMN delay_seconds SET DEFAULT 5;
--> statement-breakpoint
-- 3. Per missed call: why a text was held, the caller's choice, a flag for a person, and the owner summary.
ALTER TABLE missed_call_textbacks
  ADD COLUMN hold_reason text,
  ADD COLUMN caller_choice text CHECK (caller_choice IS NULL OR caller_choice IN ('text','voicemail','team')),
  ADD COLUMN flagged_for_person boolean NOT NULL DEFAULT false,
  ADD COLUMN owner_summary text CHECK (owner_summary IS NULL OR length(owner_summary) <= 600),
  ADD COLUMN owner_summary_at timestamptz;
--> statement-breakpoint
-- 4. Referral asks go at completion: the default wait after a job is 0 days (it was 14). Saved settings are kept.
ALTER TABLE referral_request_settings ALTER COLUMN min_days_since_job SET DEFAULT 0;
