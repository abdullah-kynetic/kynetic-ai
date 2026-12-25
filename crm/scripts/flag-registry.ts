// P0-11. Generates docs/saas/FLAG-REGISTRY.md from env.ts and the outbound module keys.
//   bun scripts/flag-registry.ts          write the file
//   bun scripts/flag-registry.ts --check  exit 1 when the file differs (also tested in tests/unit)
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { envSchema } from '../src/server/env';

/** Owner and what turns each flag on. A new flag in env.ts fails the test until it is described here. */
export const FLAG_META: Record<string, { owner: string; turnsOn: string }> = {
  OUTBOUND_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true in the production environment file. Live change: needs a named yes.'
  },
  TWILIO_SUBACCOUNTS_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to let staff create per-client Twilio subaccounts (SPEC-1-01). Live change.'
  },
  DEMO_GENERATOR_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to show the demo generator admin pages and the worker API (Kynetic Remodel demos). Sends nothing.'
  },
  PROBLEM_SCAN_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to show the problem scan admin pages (free passive public reads, scores, problem card). Contacts no business.'
  },
  PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true, with the problem scan, to run Unlighthouse on up to 10 pages of each scanned site (needs Chrome and npx). Reads public pages only.'
  },
  DEMO_SHARE_LINKS_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true, with the demo generator, to serve public /demo/<slug>-<token> share links. Sample data only.'
  },
  ADMIN_ALERT_EMAIL_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to email staff failure alerts and the daily admin digest.'
  },
  CLIENT_EMAIL_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true, and the per-client toggle, to send the weekly client email and report link.'
  },
  EMAIL_DOMAINS_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to let staff add and verify client sending domains with Resend (SPEC-6-01). Live change.'
  },
  EMAIL_BROADCASTS_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true, with the email_marketing module on for a client and OUTBOUND_ENABLED, to let that client send email broadcasts (SPEC-6-02). Live change.'
  },
  CALCOM_SYNC_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true with CAL_API_KEY and CAL_EVENT_TYPE_ID. Live change.'
  },
  GBP_FEED_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true after Google Business Profile API access is granted (OQ-4) so Google reviews are read daily into the Reviews page (SPEC-2-08). Live change.'
  },
  GOOGLE_CALENDAR_SYNC_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true after the Google OAuth app exists (OQ-3) so Google busy time blocks booking slots (SPEC-2-05). Live change.'
  },
  HELD_SENDS_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to hold a text blocked only by quiet hours and send it at the next open time.'
  },
  RECORDING_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to allow call recording storage. Needs counsel sign-off in KI-002 first.'
  },
  COUNSEL_CLEARED_AI_OUTREACH: {
    owner: 'Abdullah',
    turnsOn: 'Set true only after counsel answers on AI texting and calling (DN-09). Unlocks go-live of AI contact per client.'
  },
  PAYMENTS_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to allow Kynetic billing actions (SPEC-3-02). Stripe test mode only; needs a named yes.'
  },
  PAYMENTS_WEBHOOKS_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true after STRIPE_WEBHOOK_SECRET is set, to open /api/webhooks/pay/stripe-platform (SPEC-3-01). Live change.'
  },
  PAYMENTS_LIVE_ALLOWED: {
    owner: 'Abdullah',
    turnsOn: 'Leave false. Live-mode money events and keys are refused until a named live approval.'
  },
  QUOTES_SEND_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true (and OUTBOUND_ENABLED) to let a person send a quote link to a customer (SPEC-3-04).'
  },
  INVOICES_SEND_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true (and OUTBOUND_ENABLED) to send invoice links, receipts and the first reminder (SPEC-3-05).'
  },
  USAGE_REBILL_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to build monthly usage previews for clients with an active usage rule. An admin still approves each month (SPEC-3-08).'
  },
  COLLECTIONS_SEND_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true (and OUTBOUND_ENABLED, and the collections module per client) to send approved overdue reminders (SPEC-3-09).'
  },
  REFUNDS_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to let an owner issue a refund. Needs PAYMENTS_ENABLED for online refunds (SPEC-3-05).'
  },
  AI_RECEPTIONIST_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true, with the ai_receptionist module and the client setting on, to let the stub receptionist answer inbound calls (SPEC-S4-A2). A real voice provider is a later live change.'
  },
  REFERRAL_REQUESTS_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true (and OUTBOUND_ENABLED, and the referral_requests module per client) to send queued referral requests to chosen happy past clients (SPEC-RR-01).'
  },
  REVIEW_REQUESTS_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true (and OUTBOUND_ENABLED) to send queued review requests.'
  },
  SUPPORT_ALERT_EMAIL_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true so a client is emailed when Kynetic replies to a support request.'
  },
  CUSTOM_DOMAINS_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true after the Caddy on-demand TLS block and HOST_ASK_SECRET are in place (SPEC-2-10). Live change: needs a named yes.'
  },
  TENANT_DELETE_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true only while one approved client deletion runs, then set it back to false (SPEC-7-08). Turning it off stops a running deletion before its next step. Server env change: needs a named yes.'
  },
  PLATFORM_SIZE_SNAPSHOT_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to run the nightly per-client DB size snapshot at 03:15 UTC (SPEC-7-08). Server env change: needs a named yes.'
  },
  PWA_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to serve the app manifest and service worker (SPEC-6-07). Off serves a worker that removes itself from phones. Real-device test needs a named yes.'
  },
  FIELD_MODE_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to open the /field screens and APIs (SPEC-6-08). Each business also needs the field_mode module. Sends nothing.'
  },
  FIELD_VOICE_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true for voice notes. Needs a transcription provider (Q-20); stub mode returns canned text.'
  },
  AGENTS_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to let approved agent recipes run (SPEC-4-07). Also needs LLM_ENABLED, a chosen model, a passing eval and a recipe approval. Agents never send; drafts wait for a person.'
  },
  COMPOSIO_CALLBACK_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true after COMPOSIO_CALLBACK_SECRET is set (32+ characters), to open /api/tools/connections/callback (SPEC-COMP section 5). Only the stub tool provider exists until the Composio key is approved.'
  },
  FORMS_PUBLIC_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to serve hosted lead forms and the public submit API (SPEC-5-01). Each business also needs the forms module and a published form.'
  },
  FORM_UPLOADS_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to let visitors attach photos to hosted forms (SPEC-5-06). Real tenants only after his yes; PDFs stay off per form until a scanner is chosen (OQ-5-11).'
  },
  SEO_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to let a Kynetic admin run the SEO rank and listing checks (SPEC-SEO). Each business also needs the seo module. Only a stub provider exists, so nothing leaves the portal; sends nothing.'
  },
  SURVEYS_PUBLIC_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to serve survey links and the survey response API (SPEC-5-04). Each business also needs the surveys module. Sends nothing by itself.'
  },
  QUOTE_CALCULATOR_PUBLIC_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to serve the instant quote calculator page and its API (SPEC-S4-A5). Each business also needs the quote_calculator module and a published calculator. Sends nothing.'
  },
  PAGES_PUBLIC_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to serve landing pages under /p (SPEC-5-05). Each business also needs the sites module and a published page. Pages default to noindex.'
  },
  PUBLIC_AUDIT_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to schedule the weekly re-check of live landing pages (SPEC-5-07 `public.audit`). Reads our own pages only; writes check results. The spec says default on; kept off by the flags rule (P0-11).'
  },
  MMS_VIEW_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to show message pictures as stub tiles in the inbox (SPEC-S3-07). The portal never loads the provider media address; real storage and scanning wait for OQ-1-07-1.'
  },
  BOOKING_PUBLIC_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true to serve public booking pages and the booking API (SPEC-2-02, 2-11). Each business also needs a public service.'
  },
  BOOKING_REMINDERS_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true (and OUTBOUND_ENABLED) to send appointment confirmations, reminders and no-show follow-ups (SPEC-2-03).'
  },
  ESTIMATE_REMINDERS_ENABLED: {
    owner: 'Abdullah',
    turnsOn:
      'Set true (and OUTBOUND_ENABLED, and the per-client setting) to send reminders for booked estimate visits (SPEC-ER-01).'
  },
  TERMS_GATE_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true after counsel approves the Terms and Privacy wording.'
  },
  DEV_PERSONA_SWITCHING: {
    owner: 'Abdullah',
    turnsOn: 'Development only. Forced off in production whatever the value.'
  },
  ELEVENLABS_LIVE_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true to select the real ElevenLabs provider even when keys exist. Live change.'
  },
  LLM_ENABLED: {
    owner: 'Abdullah',
    turnsOn: 'Set true with OPENROUTER_API_KEY (or PROVIDER_MODE=stub) to allow model calls.'
  },
  PROVIDER_MODE: {
    owner: 'Abdullah',
    turnsOn: '`live` is the default. `stub` is for tests and staging and forces OUTBOUND_ENABLED=false.'
  }
};

type Schema = { safeParse: (v: unknown) => { success: boolean; data?: unknown } };

export function envFlags(): { key: string; default: string }[] {
  const out: { key: string; default: string }[] = [];
  for (const [key, schema] of Object.entries(envSchema.shape)) {
    const s = schema as Schema;
    const isBool = s.safeParse('true').data === true && s.safeParse('false').data === false;
    if (isBool || key === 'PROVIDER_MODE') out.push({ key, default: String(s.safeParse(undefined).data) });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export function moduleKeys(root = resolve(__dirname, '..')): string[] {
  const text = readFileSync(resolve(root, 'src/server/outbound/types.ts'), 'utf8');
  const block = text.match(/export type OutboundModule =([^;]+);/)?.[1] ?? '';
  return [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

export function renderRegistry(): string {
  const rows = envFlags().map((f) => {
    const m = FLAG_META[f.key];
    return `| \`${f.key}\` | \`${f.default}\` | ${m?.owner ?? 'UNDESCRIBED'} | ${m?.turnsOn ?? 'UNDESCRIBED'} |`;
  });
  const mods = moduleKeys().map((k) => `| \`${k}\` | tenant_modules row, default off per client | Abdullah, per client | Enable the module for that client in the portal. Sends still pass the gate. |`);
  return [
    '# Flag registry',
    '',
    'Generated by `crm/scripts/flag-registry.ts` from `crm/src/server/env.ts` and `outbound/types.ts`. Do not edit by hand: run `bun scripts/flag-registry.ts` in `crm/`. A test fails when this file and the code differ.',
    '',
    '## Environment flags',
    '',
    '| Flag | Default | Owner | What turns it on |',
    '|---|---|---|---|',
    ...rows,
    '',
    '## Outbound modules (per client)',
    '',
    '| Module key | Default | Owner | What turns it on |',
    '|---|---|---|---|',
    ...mods,
    ''
  ].join('\n');
}

export const REGISTRY_PATH = resolve(__dirname, '../../docs/saas/FLAG-REGISTRY.md');

if (import.meta.main) {
  const text = renderRegistry();
  if (process.argv.includes('--check')) {
    const same = readFileSync(REGISTRY_PATH, 'utf8') === text;
    if (!same) console.error('FLAG-REGISTRY.md differs from env.ts. Run: bun scripts/flag-registry.ts');
    process.exit(same ? 0 : 1);
  }
  writeFileSync(REGISTRY_PATH, text);
}
