// Client-safe types for the referral requests screen (no server imports).
export type ReferralSettings = {
  minDaysSinceJob: number;
  windowDays: number;
  channelPreference: 'sms_then_email' | 'email_then_sms' | 'sms' | 'email';
  messageTemplate: string | null;
};
