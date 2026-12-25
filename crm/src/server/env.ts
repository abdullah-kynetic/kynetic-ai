import { z } from 'zod';

// Parsed once at boot. No other file reads process.env (CODE_STYLE).
// Provider keys are added by the task that first uses them.
const booleanString = z.enum(['true', 'false']).transform((v) => v === 'true');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DEV_PERSONA_SWITCHING: booleanString.default(false),
  // Dev-only validation happens at the dev boundary; unrelated production paths do not use it.
  TEST_PHONE: z.string().optional(),
  APP_BASE_URL: z.url(),
  // The commit this build came from; shown by /api/health. Set by CI or the Docker build.
  BUILD_COMMIT_SHA: z.string().optional(),
  DATABASE_URL: z.string().startsWith('postgres'),
  DATABASE_URL_AUTH: z.string().startsWith('postgres'),
  DATABASE_URL_WORKER: z.string().startsWith('postgres').optional(),
  BETTER_AUTH_SECRET: z.string().min(32),
  APP_ENCRYPTION_KEY: z.string().min(32),
  BACKUP_ENCRYPTION_KEY: z.string().min(32).optional(),
  DATABASE_URL_BACKUP: z.string().startsWith('postgres').optional(),
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  // Key rotation (SECURITY 4.2): bump the version with a new key and list old ones as "v:key,...".
  APP_ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  APP_ENCRYPTION_KEYS_RETIRED: z.string().optional(),
  // M13-02: real ElevenLabs selection requires an explicit opt-in, even when keys exist.
  ELEVENLABS_LIVE_ENABLED: booleanString.default(false),
  ELEVENLABS_API_KEY: z.string().min(1).optional(),
  ELEVENLABS_WEBHOOK_SECRET: z.string().min(1).optional(),
  ELEVENLABS_AGENT_PHONE_NUMBER_ID: z.string().min(1).optional(),
  RETELL_API_KEY: z.string().min(1).optional(),
  RETELL_FROM_NUMBER: z.string().min(1).optional(),
  OUTBOUND_ENABLED: booleanString.default(false),
  // SPEC-6-04. Signs unsubscribe links. Unset: marketing email refuses to send; the links still need it to verify.
  EMAIL_UNSUB_SECRET: z.string().min(32).optional(),
  // SPEC-6-05 (Q-15). Signs click-tracking links. Unset: links in templated email stay direct (no tracking).
  EMAIL_LINK_SECRET: z.string().min(32).optional(),
  // SPEC-1-09. A text blocked only by quiet hours is held and sent at the next open time. Off = blocked and dropped.
  HELD_SENDS_ENABLED: booleanString.default(false),
  // SPEC-1-10. Call recording needs counsel sign-off (KI-002) before any production value of true.
  RECORDING_ENABLED: booleanString.default(false),
  // SPEC-1-AUTO. Blocks goLiveAutonomy until counsel has answered on AI outreach (DN-09).
  COUNSEL_CLEARED_AI_OUTREACH: booleanString.default(false),
  // SPEC-1-01. Per-tenant Twilio subaccounts. Off: provisioning refuses and nothing calls Twilio.
  TWILIO_SUBACCOUNTS_ENABLED: booleanString.default(false),
  // Staff failure alerts and the daily admin digest. In-app notices still appear when this is off.
  ADMIN_ALERT_EMAIL_ENABLED: booleanString.default(false),
  // Weekly client email and the monthly report link. Both also need the per-client toggle.
  CLIENT_EMAIL_ENABLED: booleanString.default(false),
  // SPEC-6-02. Platform send budget (Resend Free tier: 100 a day, 3,000 a month). Raise after an upgrade.
  EMAIL_PLATFORM_DAILY_LIMIT: z.coerce.number().int().positive().default(100),
  EMAIL_PLATFORM_MONTHLY_LIMIT: z.coerce.number().int().positive().default(3000),
  EMAIL_SYSTEM_RESERVE_DAILY: z.coerce.number().int().nonnegative().default(40),
  // SPEC-6-06. A safety switch, not a send flag, so it is 'on'/'off' and defaults on: a stream over the
  // bounce or complaint line is paused. 'off' warns only.
  EMAIL_DELIVERABILITY_AUTOPAUSE: z.enum(['on', 'off']).default('on'),
  // SPEC-6-01. Sending-domain management. Off: createSendingDomain refuses and nothing calls Resend.
  EMAIL_DOMAINS_ENABLED: booleanString.default(false),
  /** SPEC-6-02: broadcasts send nothing, and the batch job no-ops, unless this is on (and the gate allows). */
  EMAIL_BROADCASTS_ENABLED: booleanString.default(false),
  // SPEC-6-01. Resend Free tier allows 3 domains across every tenant and stream.
  EMAIL_PLATFORM_DOMAIN_LIMIT: z.coerce.number().int().positive().default(3),
  // Phase 6 (KI-027). Calendar sync with Cal.com. Off unless this is true and both Cal.com values are
  // set; nothing in the portal calls Cal.com otherwise. Turning it on is a live change.
  CALCOM_SYNC_ENABLED: booleanString.default(false),
  CAL_API_KEY: z.string().min(1).optional(),
  CAL_EVENT_TYPE_ID: z.coerce.number().int().positive().optional(),
  // SPEC-2-05. Staff Google Calendar busy time blocks booking slots. Off: no pull job is scheduled and
  // nothing calls Google. Stub mode never calls Google either. Turning it on is a live change.
  GOOGLE_CALENDAR_SYNC_ENABLED: booleanString.default(false),
  // SPEC-2-08 Part B. Reads each connected client's Google reviews daily. Off: no pull job is
  // scheduled and nothing calls Google; stub mode never calls Google either. Turning it on is live.
  GBP_FEED_ENABLED: booleanString.default(false),
  // SPEC-S4-A2. Inbound AI receptionist. Off: no call is answered or logged. Stub provider only; the
  // module has no way to place a call. Turning it on for a real provider is a later, separate yes.
  AI_RECEPTIONIST_ENABLED: booleanString.default(false),
  // Phase 3. Review requests a client queued are sent only when this is on (and OUTBOUND_ENABLED).
  REVIEW_REQUESTS_ENABLED: booleanString.default(false),
  // SPEC-RR-01. Referral requests are sent only when this is on (and OUTBOUND_ENABLED and the module).
  REFERRAL_REQUESTS_ENABLED: booleanString.default(false),
  // Phase 3. Emails a client when Kynetic replies to a support request. Also needs the person's own
  // email setting for that notice, which is off by default.
  SUPPORT_ALERT_EMAIL_ENABLED: booleanString.default(false),
  // The one account allowed to issue, list and revoke service tokens (the API and MCP keys). Unset or
  // blank means nobody can: the gate fails closed. Compared with the signed-in staff email, which must be verified.
  SERVICE_API_OWNER_EMAIL: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (v === '' ? undefined : v))
    .pipe(z.email().optional())
    .optional(),
  // SPEC-2-10. Caddy asks the portal before requesting a certificate for a client's own domain. Off
  // answers 404 for every name. The secret is set by Abdullah; unset means the ask endpoint refuses all.
  CUSTOM_DOMAINS_ENABLED: booleanString.default(false),
  // SPEC-7-08. The nightly per-client DB size snapshot (03:15 UTC). Off: the job no-ops and the storage
  // report says snapshots are off. Turned on by Abdullah.
  PLATFORM_SIZE_SNAPSHOT_ENABLED: booleanString.default(false),
  /** SPEC-7-08 section 5: guarded client deletion. Off by default; turned on per deletion, then off again. */
  TENANT_DELETE_ENABLED: booleanString.default(false),
  HOST_ASK_SECRET: z.string().min(16).optional(),
  // SPEC-7-05. The name a client's CNAME must point at, and our public addresses for an apex A/AAAA
  // record (comma separated). Both are set by Abdullah with the Caddy change (OQ-7-03); not secrets.
  CUSTOM_DOMAIN_TARGET: z.string().trim().toLowerCase().default('hosts.kyneticai.com'),
  CUSTOM_DOMAIN_PUBLIC_IPS: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    ),
  // Demo generator. Off: the admin pages, queue and worker endpoints answer 404 and nothing is built.
  DEMO_GENERATOR_ENABLED: booleanString.default(false),
  // Demo share links (/demo/<slug>-<token>). Off: every share link answers 404. Turned on only on a
  // preview or staging environment until Abdullah says otherwise.
  DEMO_SHARE_LINKS_ENABLED: booleanString.default(false),
  // Bearer token for the T3 build worker. Read from the environment only; unset: worker endpoints refuse.
  DEMO_WORKER_TOKEN: z.string().min(32).optional(),
  // Problem scan (problem-signal-map section 6). Off: the admin pages and actions answer 404 and nothing is read.
  // On: free passive GET reads of public pages only. It never submits a form and never calls, texts or emails anyone.
  PROBLEM_SCAN_ENABLED: booleanString.default(false),
  // Free PageSpeed Insights key for the problem scan. Unset: the PageSpeed check is skipped (keyless API is never called).
  GOOGLE_PAGESPEED_API_KEY: z.string().min(10).optional(),
  // Whole-site Lighthouse scan (Unlighthouse, run locally with npx). Off by default; also needs Chrome. When it
  // is off or Chrome is missing the scan reports "skipped" and carries on.
  PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED: booleanString.default(false),
  // Page cap for the whole-site scan (1 to 25).
  PROBLEM_SCAN_UNLIGHTHOUSE_MAX_PAGES: z.coerce.number().int().min(1).max(25).default(10),
  // Optional path to Chrome or Chromium for the whole-site scan.
  PROBLEM_SCAN_CHROME_PATH: z.string().optional(),
  // SPEC-2-03. Appointment confirmations and reminders. Off writes skipped rows and calls no provider.
  BOOKING_REMINDERS_ENABLED: booleanString.default(false),
  // SPEC-ER-01. Reminders for booked estimate visits. Off: nothing is sent; a tenant also needs its own
  // setting on. Sends only through the outbound gate.
  ESTIMATE_REMINDERS_ENABLED: booleanString.default(false),
  // SPEC-2-02. Public booking pages and their API. Off answers 404 on every public booking route.
  BOOKING_PUBLIC_ENABLED: booleanString.default(false),
  // SPEC-6-07. Installable app: manifest and service worker. Off answers 404 for the manifest and serves a
  // self-unregistering worker, so a bad worker can be removed from every phone.
  PWA_ENABLED: booleanString.default(false),
  // SPEC-6-08. Field screens and APIs. Off answers "Field mode is not on for your account." Voice has its
  // own flag because it needs a transcription provider (Q-20).
  FIELD_MODE_ENABLED: booleanString.default(false),
  FIELD_VOICE_ENABLED: booleanString.default(false),
  // SPEC-5-01. Public hosted forms and their submit API. Off answers 503 with a static message.
  FORMS_PUBLIC_ENABLED: booleanString.default(false),
  // SPEC-5-03. Per-business daily submission cap (OQ-5-08) and how long a submission keeps its IP.
  FORM_TENANT_DAILY_CAP: z.coerce.number().int().positive().default(500),
  FORM_SUBMISSION_IP_RETENTION_DAYS: z.coerce.number().int().positive().default(395),
  // SPEC-5-06. File fields on hosted forms. Off refuses file parts and keeps forms without files working.
  // FORM_SCANNER=off accepts only images and PDFs, marked `skipped`; `clamav` scans each file (the stub
  // scanner in PROVIDER_MODE=stub; a real daemon is a server change, OQ-5-11).
  FORM_UPLOADS_ENABLED: booleanString.default(false),
  FORM_SCANNER: z.enum(['off', 'clamav']).default('off'),
  FORM_FILE_RETENTION_DAYS: z.coerce.number().int().min(30).max(365).default(90),
  FORM_TENANT_STORAGE_CAP_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(5 * 1024 ** 3),
  // SPEC-COMP section 5 (T4-B2). The public Composio connect callback. Off answers 404 and the provider is
  // sent back to the settings page with no state. The secret signs that state; Abdullah sets its value.
  COMPOSIO_CALLBACK_ENABLED: booleanString.default(false),
  COMPOSIO_CALLBACK_SECRET: z.string().min(32).optional(),
  // SPEC-SEO: lets an admin run the SEO rank and citation checks. Off by default; stub provider only.
  SEO_ENABLED: booleanString.default(false),
  SURVEYS_PUBLIC_ENABLED: booleanString.default(false),
  PAGES_PUBLIC_ENABLED: booleanString.default(false),
  // SPEC-S4-A5. Public instant quote calculator and its API. Off answers 503. Sends nothing.
  QUOTE_CALCULATOR_PUBLIC_ENABLED: booleanString.default(false),
  // SPEC-5-07: weekly re-check of live landing pages. Off by default like every flag (P0-11); the spec says on.
  PUBLIC_AUDIT_ENABLED: booleanString.default(false),
  // SPEC-S3-07: stub viewer for MMS media in the inbox. Off by default.
  MMS_VIEW_ENABLED: booleanString.default(false),
  // AU-28. Off until counsel approves the Terms and Privacy wording.
  TERMS_GATE_ENABLED: booleanString.default(false),
  // `stub` is an explicit deployment/test setting; default live mode keeps production fail-closed.
  PROVIDER_MODE: z.enum(['live', 'stub']).default('live'),
  RESEND_API_KEY: z.string().min(1).optional(),
  RESEND_WEBHOOK_SECRET: z.string().min(1).optional(),
  // Phase 3 money (SPEC-3-01, 3-02). All off; Stripe is test mode only until a named live approval.
  PAYMENTS_ENABLED: booleanString.default(false),
  PAYMENTS_WEBHOOKS_ENABLED: booleanString.default(false),
  PAYMENTS_LIVE_ALLOWED: booleanString.default(false),
  STRIPE_MODE: z.enum(['test']).default('test'),
  // SPEC-3-04, 3-05. A human send of a quote or an invoice, and a human refund. Each default off.
  QUOTES_SEND_ENABLED: booleanString.default(false),
  INVOICES_SEND_ENABLED: booleanString.default(false),
  REFUNDS_ENABLED: booleanString.default(false),
  // SPEC-3-08, 3-09. Usage rebilling month previews and collections reminder sends. Each default off.
  USAGE_REBILL_ENABLED: booleanString.default(false),
  COLLECTIONS_SEND_ENABLED: booleanString.default(false),
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  // SPEC-3-02. Kynetic's own Stripe test key, set by Abdullah by script. A live key is refused at use.
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  // Verified sending address for app email (ARCHITECTURE: Domain, DNS and email domain).
  EMAIL_FROM_ADDRESS: z.string().min(3).default('notifications@mail.kyneticai.com'),
  // Phase 5. All model calls go through OpenRouter. Off until Abdullah says so; the key is added
  // separately. Model ids per task are in LLM_MODELS (JSON) or config/llm-models.ts.
  LLM_ENABLED: booleanString.default(false),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  // Applied to every request. `no_retention` asks OpenRouter to route only to endpoints that do not
  // store or train on prompts.
  LLM_DATA_HANDLING: z.enum(['no_retention', 'standard']).default('no_retention'),
  LLM_MODELS: z.string().optional(),
  // SPEC-4-07 (T4-C2). The agent runtime. Off: every agent run is refused before anything is stored.
  AGENTS_ENABLED: booleanString.default(false),
  // Per client per month, in cents, when the client has no cap of its own. Low on purpose.
  LLM_DEFAULT_MONTHLY_CAP_CENTS: z.coerce.number().int().min(0).default(500),
  // Object storage (R2). All four are set together; see refinedEnvSchema.
  STORAGE_ENDPOINT: z.url().optional(),
  STORAGE_ACCESS_KEY_ID: z.string().min(1).optional(),
  STORAGE_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  STORAGE_BUCKET: z.string().min(1).optional(),
  STORAGE_REGION: z.string().min(1).optional(),
  // Twilio (M4-08). Optional so preview and tests run on the fake; the real provider needs both.
  TWILIO_ACCOUNT_SID: z.string().min(1).optional(),
  TWILIO_AUTH_TOKEN: z.string().min(1).optional()
});

const STORAGE_KEYS = [
  'STORAGE_ENDPOINT',
  'STORAGE_ACCESS_KEY_ID',
  'STORAGE_SECRET_ACCESS_KEY',
  'STORAGE_BUCKET'
] as const;

export const refinedEnvSchema = envSchema
  .refine((e) => Boolean(e.GOOGLE_CLIENT_ID) === Boolean(e.GOOGLE_CLIENT_SECRET), {
    message: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together',
    path: ['GOOGLE_CLIENT_ID']
  })
  .refine((e) => Boolean(e.TWILIO_ACCOUNT_SID) === Boolean(e.TWILIO_AUTH_TOKEN), {
    message: 'TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN must be set together',
    path: ['TWILIO_ACCOUNT_SID']
  })
  .refine((e) => STORAGE_KEYS.every((k) => Boolean(e[k])) || STORAGE_KEYS.every((k) => !e[k]), {
    message:
      'STORAGE_ENDPOINT, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY and STORAGE_BUCKET must be set together',
    path: ['STORAGE_ENDPOINT']
  })
  .refine((e) => e.PROVIDER_MODE !== 'stub' || !e.OUTBOUND_ENABLED, {
    message: 'PROVIDER_MODE=stub requires OUTBOUND_ENABLED=false',
    path: ['PROVIDER_MODE']
  })
  .refine(
    (e) => !e.CALCOM_SYNC_ENABLED || (Boolean(e.CAL_API_KEY) && Boolean(e.CAL_EVENT_TYPE_ID)),
    {
      message: 'CALCOM_SYNC_ENABLED=true needs CAL_API_KEY and CAL_EVENT_TYPE_ID',
      path: ['CALCOM_SYNC_ENABLED']
    }
  )
  .refine((e) => !e.LLM_ENABLED || e.PROVIDER_MODE === 'stub' || Boolean(e.OPENROUTER_API_KEY), {
    message: 'LLM_ENABLED=true needs OPENROUTER_API_KEY (or PROVIDER_MODE=stub)',
    path: ['LLM_ENABLED']
  })
  .refine((e) => !e.COMPOSIO_CALLBACK_ENABLED || Boolean(e.COMPOSIO_CALLBACK_SECRET), {
    message: 'COMPOSIO_CALLBACK_ENABLED=true needs COMPOSIO_CALLBACK_SECRET',
    path: ['COMPOSIO_CALLBACK_ENABLED']
  })
  .transform((value) => ({
    ...value,
    DEV_PERSONA_SWITCHING: value.NODE_ENV !== 'production' && value.DEV_PERSONA_SWITCHING
  }));

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = refinedEnvSchema.safeParse(source);
  if (!result.success) {
    // Names and reasons only; never echo values.
    const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration: ${problems.join('; ')}`);
  }
  return result.data;
}

/**
 * SPEC-5-03 section 3. The retention job reads only this one setting, so it does not need the whole
 * environment to be valid (scripts and tests run the purge without the web settings).
 */
export function readFormIpRetentionDays(
  source: Record<string, string | undefined> = process.env
): number {
  const result = envSchema.shape.FORM_SUBMISSION_IP_RETENTION_DAYS.safeParse(
    source.FORM_SUBMISSION_IP_RETENTION_DAYS
  );
  if (!result.success)
    throw new Error('Invalid environment configuration: FORM_SUBMISSION_IP_RETENTION_DAYS');
  return result.data;
}

export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Tests that flip PROVIDER_MODE need a fresh parse. Production calls never use this. */
export function resetEnvCacheForTests(): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('resetEnvCacheForTests is test-only');
  cached = undefined;
}
