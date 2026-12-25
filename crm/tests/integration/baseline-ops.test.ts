import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

// Tables created by the gap-check additions and seed reference tables; not rows of the Entities table.
const EXTRA_TABLES = [
  // Demo generator (platform-level, no tenant id), migration 1630.
  'demo_clients',
  'demo_views',
  'demo_build_jobs',
  'demo_notifications',
  // Problem scan (platform-level, no tenant id), migration 1640.
  'problem_scans',
  'thread_assignments',
  'message_templates',
  'data_viewer_views',
  // Phase 2 booking (SPEC-2-01, 2-03, 2-06, 2-10), migrations 1140 to 1143.
  'resources',
  'services',
  'service_resources',
  'availability_rules',
  'availability_exceptions',
  'booking_reminder_settings',
  'appointment_reminders',
  'booking_links',
  'booking_followup_settings',
  'tenant_hosts',
  // SPEC-2-02, migration 1145.
  'booking_page_settings',
  'booking_submissions',
  // SPEC-2-05 staff calendar busy time, migration 1310 (T2-D).
  'external_calendar_connections',
  'external_busy_blocks',
  // T5-A (migrations 1220-1222)
  'forms',
  'form_versions',
  'consent_wordings',
  'form_submissions',
  // SPEC-5-06 form uploads, migration 1390 (T5-C)
  'form_files',
  // SPEC-S4-A5 quote calculator, migration 1600
  'quote_calculators',
  'quote_calculator_leads',
  // T5-B (migrations 1230-1232)
  'survey_templates',
  'survey_template_versions',
  'survey_invitations',
  'survey_responses',
  'survey_answers',
  'landing_pages',
  'landing_page_versions',
  'page_assets',
  'page_check_results',
  // Leftovers thread (migration 1411)
  'page_check_waivers',
  // SPEC-1-21 A2P tracking (migration 1460)
  'a2p_brand_tracking',
  // SPEC-ER-01 estimate reminders (migration 1580)
  'estimate_reminder_settings',
  'estimate_reminders',
  // SPEC-3-03 payment connections (migration 1550)
  'payment_connections',
  // SPEC-S4-A2 AI receptionist (migration 1570)
  'receptionist_settings',
  'receptionist_calls',
  'receptionist_transcript_lines',
  // SPEC-SEO full SEO (migration 1560)
  'seo_checklist_items',
  'seo_keywords',
  'seo_rank_snapshots',
  'seo_citations',
  'seo_reports',
  'runs',
  'run_steps',
  'run_links',
  // T1-D (migrations 1130-1133)
  'tenant_autonomy_settings',
  'tenant_quiet_hours',
  'held_sends',
  'tenant_missed_call_settings',
  'missed_call_textbacks',
  'tenant_recording_policy',
  'tenant_recording_policy_history',
  'automation_templates',
  'terms_acceptances',
  // T3-C quotes, invoices, payments and schedules (SPEC-3-04, 3-05, 3-06), migrations 1175 to 1177.
  'doc_counters',
  'quotes',
  'quote_lines',
  'quote_links',
  'quote_acceptances',
  'quote_views',
  'invoices',
  'invoice_lines',
  'payments',
  'refunds',
  'invoice_deliveries',
  'invoice_views',
  'invoice_links',
  'payment_schedules',
  'schedule_milestones',
  'tenant_billing',
  'tenant_billing_modules',
  'onboarding_steps',
  'tenant_documents',
  // Better-Auth tables (M0-10); global, no tenant_id.
  'sessions',
  'accounts',
  'verifications',
  // Staff TOTP (M0-12); global, auth role only.
  'two_factors',
  // Rate limiter counters (M0-21); global, no tenant_id.
  'rate_limits',
  // Platform email budget (SPEC-6-02); global, no tenant_id.
  'email_platform_usage',
  // Worker heartbeat (P0-S4); global, no tenant_id, read by /api/health.
  'worker_heartbeats',
  'automation_versions',
  'llm_usage',
  'llm_audit',
  'call_ai_summaries',
  'ai_message_drafts',
  'lead_briefs',
  'lead_brief_facts',
  // M11 OPM tables are additive feature-owned tables.
  'presence_items',
  'review_snapshots',
  // M7 table for tenant-scoped reactivation launches.
  'reactivation_batches',
  // Service API idempotency records (migration 1091).
  'service_idempotency',
  // Phase 3 money (migrations 1160, 1162, 1163).
  'webhook_replays',
  'ledger_transactions',
  'ledger_entries',
  'processor_balance_txns',
  'reconciliation_runs',
  'reconciliation_lines',
  'billing_plans',
  'billing_subscriptions',
  'billing_invoices',
  'billing_actions',
  // M12 contact-decision ledger and call-result receipts.
  'contact_decisions',
  'call_result_receipts',
  // M16/M17 agency workspace tables (synthetic Kynetic tenant only).
  'agency_workspaces',
  'agency_campaigns',
  'agency_campaign_leads',
  'agency_call_attempts',
  'agency_proposals',
  'agency_alerts',
  'agency_prospects',
  'agency_audit_inputs',
  'agency_dm_logs',
  'agency_message_drafts',
  'agency_campaign_progress',
  'agency_campaign_history',
  'agency_ops_settings',
  'agency_deal_terms',
  'agency_invoice_drafts',
  'agency_billing_events',
  'agency_dunning_drafts',
  'agency_contracts',
  'agency_expenses',
  'agency_revenue_entries',
  'agency_referrals',
  'agency_case_studies',
  'pricing_settings',
  'pricing_catalog_items',
  'founder_clients',
  'pricing_value_assumptions',
  // M20-06 client support requests.
  'support_requests',
  'support_request_messages',
  // Client requests for a system that is off.
  'system_requests',
  // Systems being built for a client (Building, Testing, Live stages).
  'client_build_systems',
  'client_phase_map',
  // Per-client tool connections (migration 1205, SPEC-COMP).
  'client_tool_connections',
  'client_allowed_tools',
  'tool_catalog_snapshot',
  'tool_call_usage',
  // Phase 6 field mode (migration 1260, SPEC-6-08).
  'field_notes',
  'field_photos',
  'field_signoffs',
  // Batch 3 admin operations. platform_settings and staff_notifications are global.
  'platform_settings',
  'usage_daily',
  'tenant_exports',
  'staff_notifications',
  'review_requests',
  'review_settings',
  'review_profiles',
  // SPEC-2-08 Part B, migration 1330 (T2-E).
  'review_items',
  'approvals',
  // T4-C2 agent runtime and evaluation, migration 1340.
  'agent_runs',
  'agent_steps',
  'eval_reports',
  'recipe_approvals',
  'event_hook_deliveries',
  'client_referrals',
  // Phase 2 staff-only archive of the Twenty planning records.
  'archive_notes',
  'archive_tasks',
  'archive_attachments',
  'archive_records',
  // Phase 1 messaging core. messaging_rates is global (no tenant_id).
  'tenant_sms_accounts',
  'a2p_registrations',
  'tenant_messaging_settings',
  'messaging_rates',
  // Phase 3 T3-E: usage rebilling, collections, tax settings (migrations 1370 to 1372).
  'rebill_rules',
  'rebill_runs',
  'rebill_lines',
  'collection_policies',
  'collection_cases',
  'collection_actions',
  'tenant_tax_settings',
  // S4-A4 referral requests (migration 1590).
  'referral_request_settings',
  'referral_audience',
  'referral_requests',
  // Phase 7 T7-B: platform admin size snapshots and the deletion log (migration 1400).
  'tenant_size_snapshots',
  'tenant_deletion_requests',
  // Phase 7 T7-B part 3: load-test run log (migration 1402).
  'scale_test_runs',
  // S1-17 territory (migration 1445).
  'territories',
  'territory_settings'
];

function entitiesFromDoc(): string[] {
  const doc = readFileSync(
    fileURLToPath(new URL('../../../docs/DATABASE.md', import.meta.url)),
    'utf8'
  );
  const start = doc.indexOf('## Entities');
  const end = doc.indexOf('Module-specific tables not yet defined', start);
  const names: string[] = [];
  for (const line of doc.slice(start, end).split('\n')) {
    const m = /^\| ([a-z_, ]+) \|/.exec(line);
    if (!m || m[1].startsWith('Entity')) continue;
    names.push(
      ...m[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }
  return names;
}

let db: TestDatabase;
let contactA: string;

beforeAll(async () => {
  db = await createTestDatabase();
  await db.admin`insert into tenants (id, slug, name, plan, timezone) values
    (${A}, 'tenant-a', 'Tenant A', 'founding', 'America/Los_Angeles'),
    (${B}, 'tenant-b', 'Tenant B', 'value', 'America/Chicago')`;
  [{ id: contactA }] =
    await db.admin`insert into contacts (tenant_id, primary_phone_e164) values (${A}, '+15555550101') returning id`;
});
afterAll(async () => {
  await db?.drop();
});

async function asApp(
  role: 'app' | 'worker',
  ctx: { tenant?: string; role?: string },
  fn: (tx: any) => Promise<unknown>
) {
  return db[role].begin(async (tx) => {
    await tx`select set_config('app.tenant_id', ${ctx.tenant ?? ''}, true), set_config('app.role', ${ctx.role ?? ''}, true)`;
    return fn(tx);
  });
}

describe('M0-07 schema', () => {
  it('the table list equals the DATABASE.md Entities table (plus the documented extras)', async () => {
    const rows = await db.admin`select tablename from pg_tables where schemaname = 'public'`;
    const actual = rows.map((r) => r.tablename).sort();
    const expected = [...new Set([...entitiesFromDoc(), ...EXTRA_TABLES])].sort();
    // `users` is shared with the auth library and is in both lists;.
    expect(actual).toEqual(expected);
  });

  it('every table with tenant_id has RLS enabled and forced, owned by kynetic_owner', async () => {
    const rows = await db.admin`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) as owner
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)`;
    expect(rows.length).toBeGreaterThan(30);
    for (const r of rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
      expect(r.owner, r.relname).toBe('kynetic_owner');
    }
  });

  it('every table has RLS enabled (global tables included)', async () => {
    const rows =
      await db.admin`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`;
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it('F-92: imported records carry source, batch and external id columns', async () => {
    const cols = await db.admin`select table_name, column_name from information_schema.columns
      where table_schema = 'public' and column_name in ('imported_source','import_batch_id','external_id')`;
    for (const t of ['contacts', 'companies', 'deals', 'notes']) {
      expect(
        cols
          .filter((c) => c.table_name === t)
          .map((c) => c.column_name)
          .sort()
      ).toEqual(['external_id', 'import_batch_id', 'imported_source']);
    }
  });
});

describe('M0-07 constraints', () => {
  it('provider call ids are unique per tenant and provider (webhook idempotency backstop)', async () => {
    await db.admin`insert into calls (tenant_id, provider, provider_call_id, direction, started_at) values (${A}, 'elevenlabs', 'c1', 'outbound', now())`;
    await expect(
      db.admin`insert into calls (tenant_id, provider, provider_call_id, direction, started_at) values (${A}, 'elevenlabs', 'c1', 'outbound', now())`
    ).rejects.toThrow(/duplicate|unique/i);
    await db.admin`insert into calls (tenant_id, provider, provider_call_id, direction, started_at) values (${B}, 'elevenlabs', 'c1', 'outbound', now())`;
  });

  it("calls cannot link to another tenant's contact", async () => {
    const [cb] =
      await db.admin`insert into contacts (tenant_id, primary_phone_e164) values (${B}, '+15555550102') returning id`;
    await expect(
      db.admin`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at) values (${A}, ${cb.id}, 'p', 'x', 'inbound', now())`
    ).rejects.toThrow(/foreign key/i);
  });

  it('webhook events are idempotent by (source, external_id)', async () => {
    await db.admin`insert into webhook_events (source, external_id, payload) values ('twilio', 'm1', '{}')`;
    await expect(
      db.admin`insert into webhook_events (source, external_id, payload) values ('twilio', 'm1', '{}')`
    ).rejects.toThrow(/duplicate|unique/i);
  });

  it('an inbound number maps to one tenant', async () => {
    await db.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose) values (${A}, '+15555550100', 'twilio', 'PN1', 'sms')`;
    await expect(
      db.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose) values (${B}, '+15555550100', 'twilio', 'PN2', 'sms')`
    ).rejects.toThrow(/duplicate|unique/i);
  });

  it('an active automation run needs next_run_at; a template automation needs a template key', async () => {
    const [auto] =
      await db.admin`insert into automations (tenant_id, kind, template_key, name) values (${A}, 'template', 'speed_to_lead', 'S') returning id`;
    await expect(
      db.admin`insert into automation_runs (tenant_id, automation_id, contact_id) values (${A}, ${auto.id}, ${contactA})`
    ).rejects.toThrow(/check/i);
    await expect(
      db.admin`insert into automations (tenant_id, kind, name) values (${A}, 'template', 'bad')`
    ).rejects.toThrow(/check/i);
  });

  it('only one active prompt per tenant', async () => {
    await db.admin`insert into alex_prompts (tenant_id, version, body, is_active) values (${A}, 1, 'p1', true)`;
    await expect(
      db.admin`insert into alex_prompts (tenant_id, version, body, is_active) values (${A}, 2, 'p2', true)`
    ).rejects.toThrow(/duplicate|unique/i);
  });
});

describe('M0-07 privileges and isolation', () => {
  it('consents are append only for the runtime roles', async () => {
    await asApp(
      'app',
      { tenant: A },
      (tx) =>
        tx`insert into consents (tenant_id, contact_id, channel, kind, source) values (${A}, ${contactA}, 'sms', 'express_written', 'form')`
    );
    await expect(
      asApp('app', { tenant: A }, (tx) => tx`update consents set revoked_at = now()`)
    ).rejects.toThrow(/permission denied/);
    await expect(asApp('worker', { tenant: A }, (tx) => tx`delete from consents`)).rejects.toThrow(
      /permission denied/
    );
  });

  it('alex_prompts are visible to the admin role only, in tenant context', async () => {
    const asAdmin = (await asApp(
      'app',
      { tenant: A, role: 'admin' },
      (tx) => tx`select version from alex_prompts`
    )) as unknown[];
    expect(asAdmin).toHaveLength(1);
    expect(
      (await asApp(
        'app',
        { tenant: A, role: 'owner' },
        (tx) => tx`select version from alex_prompts`
      )) as unknown[]
    ).toHaveLength(0);
    expect(
      (await asApp(
        'app',
        { tenant: B, role: 'admin' },
        (tx) => tx`select version from alex_prompts`
      )) as unknown[]
    ).toHaveLength(0);
  });

  it('webhook_events: the web role can insert but not read; the worker can read all', async () => {
    await asApp(
      'app',
      {},
      (tx) =>
        tx`insert into webhook_events (source, external_id, payload) values ('cal', 'e1', '{}')`
    );
    await expect(asApp('app', {}, (tx) => tx`select * from webhook_events`)).rejects.toThrow(
      /permission denied/
    );
    expect(
      (await asApp('worker', {}, (tx) => tx`select * from webhook_events`)) as unknown[]
    ).toHaveLength(2);
  });

  it("the worker's due-run scan is cross-tenant; the web role is tenant scoped", async () => {
    const [auto] = await db.admin`select id from automations where tenant_id = ${A}`;
    await db.admin`insert into automation_runs (tenant_id, automation_id, contact_id, next_run_at) values (${A}, ${auto.id}, ${contactA}, now())`;
    expect(
      (await asApp(
        'worker',
        {},
        (tx) => tx`select id from automation_runs where status = 'active'`
      )) as unknown[]
    ).toHaveLength(1);
    expect(
      (await asApp('app', { tenant: B }, (tx) => tx`select id from automation_runs`)) as unknown[]
    ).toHaveLength(0);
  });

  it('tenant A cannot read tenant B calls or service tokens, with or without context', async () => {
    await db.admin`insert into service_tokens (tenant_id, prefix, key_hash, label) values (${B}, 'pfx_b', 'hash', 'n8n')`;
    for (const t of ['calls', 'service_tokens']) {
      const own = (await asApp('app', { tenant: A }, (tx) =>
        tx.unsafe(`select tenant_id from ${t}`)
      )) as { tenant_id: string }[];
      expect(
        own.every((r) => r.tenant_id === A),
        t
      ).toBe(true);
      expect(await db.app.unsafe(`select 1 from ${t}`), t).toHaveLength(0);
    }
  });
});
