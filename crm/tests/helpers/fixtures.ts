import type postgres from 'postgres';

/** Fixed ids so tests read clearly. Two synthetic tenants, a Kynetic admin and a VA. */
export const IDS = {
  tenantA: '11111111-1111-4111-8111-111111111111',
  tenantB: '22222222-2222-4222-8222-222222222222',
  ownerA: 'aaaaaaa1-0000-4000-8000-000000000001',
  staffA: 'aaaaaaa2-0000-4000-8000-000000000002',
  ownerB: 'bbbbbbb1-0000-4000-8000-000000000001',
  admin: 'cccccccc-0000-4000-8000-000000000001',
  va: 'cccccccc-0000-4000-8000-000000000002'
} as const;

export type SeededTenant = {
  tenantId: string;
  contactId: string;
  dealId: string;
  pipelineId: string;
  stageId: string;
  automationId: string;
};

type Sql = postgres.Sql;

/** Context builders for the roles in the permission matrix. */
export const ctx = {
  ownerA: () => ({
    tenantId: IDS.tenantA,
    userId: IDS.ownerA,
    role: 'owner' as const
  }),
  staffA: () => ({
    tenantId: IDS.tenantA,
    userId: IDS.staffA,
    role: 'staff' as const
  }),
  ownerB: () => ({
    tenantId: IDS.tenantB,
    userId: IDS.ownerB,
    role: 'owner' as const
  }),
  /** A Kynetic admin viewing a client (view-as). */
  adminViewingA: () => ({
    tenantId: IDS.tenantA,
    userId: IDS.ownerA,
    role: 'admin' as const,
    impersonatorId: IDS.admin
  })
};

/**
 * Inserts the shared reference rows and both tenants, with one row in every tenant table, through
 * the superuser connection. Everything is synthetic: 555-01xx numbers and reserved test domains.
 */
export async function seedTwoTenants(admin: Sql): Promise<{ a: SeededTenant; b: SeededTenant }> {
  await admin`insert into module_catalog (module_key, label, always_on) values
    ('platform','Platform',true), ('alex_core','Alex',false), ('quote_followup','Quote follow-up',false),
    ('after_hours','After hours',false), ('missed_call_textback','Missed-call text-back',false),
    ('reactivation','Reactivation',false), ('opm','OPM',false), ('followup_bundle','Follow-up bundle',false),
    ('crm','CRM',false)
    on conflict do nothing`;
  await admin`insert into automation_templates (key, module_key, label) values
    ('speed_to_lead','alex_core','Speed to lead') on conflict do nothing`;
  await admin`insert into users (id, email, kynetic_role) values
    (${IDS.ownerA}, 'owner-a@example.test', null), (${IDS.staffA}, 'staff-a@example.test', null),
    (${IDS.ownerB}, 'owner-b@example.test', null), (${IDS.admin}, 'admin@example.test', 'admin'),
    (${IDS.va}, 'va@example.test', 'va')`;
  const a = await seedTenant(admin, 'a', IDS.tenantA, IDS.ownerA, IDS.staffA);
  const b = await seedTenant(admin, 'b', IDS.tenantB, IDS.ownerB, null);
  return { a, b };
}

async function seedTenant(
  admin: Sql,
  key: 'a' | 'b',
  t: string,
  owner: string,
  staff: string | null
): Promise<SeededTenant> {
  const n = key === 'a' ? 1 : 2;
  await admin`insert into tenants (id, slug, name, plan, timezone) values
    (${t}, ${'tenant-' + key}, ${'Tenant ' + key.toUpperCase()}, 'founding', 'America/Los_Angeles')`;
  await admin`insert into client_lifecycle (tenant_id, stage, updated_by)
    values (${t}, 'building', ${owner})`;
  await admin`insert into client_engagement_terms (tenant_id, target_go_live, term_months, monthly_cents)
    values (${t}, '2027-01-01', 6, 100000)`;
  await admin`insert into memberships (tenant_id, user_id, role) values (${t}, ${owner}, 'owner')`;
  if (staff)
    await admin`insert into memberships (tenant_id, user_id, role) values (${t}, ${staff}, 'staff')`;
  await admin`insert into invitations (tenant_id, email, role, token_hash, expires_at)
    values (${t}, ${`invitee-${key}@example.test`}, 'staff', ${`hash-${key}`}, now() + interval '7 days')`;
  await admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${t}, 'platform', true), (${t}, 'alex_core', true)`;
  await admin`insert into tenant_secrets (tenant_id, provider, name, ciphertext, nonce) values (${t}, 'twilio', 'token', '\\x01', '\\x02')`;
  await admin`insert into impersonation_sessions (tenant_id, impersonator_user_id, reason) values (${t}, ${IDS.admin}, 'fixture session')`;
  await admin`insert into tenant_billing (tenant_id) values (${t})`;
  await admin`insert into tenant_billing_modules (tenant_id, module_key, setup_cents, monthly_cents) values (${t}, 'alex_core', 650000, 150000)`;
  await admin`insert into tenant_sms_accounts (tenant_id, friendly_name) values (${t}, ${'seed-' + t.slice(0, 8)})`;
  await admin`insert into a2p_registrations (tenant_id, subaccount_id, status) select ${t}, id, 'rejected' from tenant_sms_accounts where tenant_id = ${t}`;
  await admin`insert into tenant_messaging_settings (tenant_id) values (${t})`;
  await admin`insert into a2p_brand_tracking (tenant_id) values (${t})`;
  await admin`insert into receptionist_settings (tenant_id) values (${t})`;
  const [fixtureCall] =
    await admin`insert into receptionist_calls (tenant_id, provider_call_id, started_at, outcome)
    values (${t}, ${'fixture-' + t.slice(0, 8)}, now(), 'answered') returning id`;
  await admin`insert into receptionist_transcript_lines (tenant_id, call_id, seq, speaker, body)
    values (${t}, ${fixtureCall!.id}, 0, 'assistant', 'Fixture line')`;
  await admin`insert into onboarding_steps (tenant_id, step_key, title) values (${t}, 'kickoff', 'Kickoff')`;
  await admin`insert into tenant_documents (tenant_id, kind, title, file_key) values (${t}, 'agreement', 'Agreement', ${`${t}/agreement.pdf`})`;
  await admin`insert into audit_log (tenant_id, action, entity) values (${t}, 'fixture.seed', 'tenant')`;
  const [fixtureRun] =
    await admin`insert into runs (tenant_id, kind, source, correlation_id, status)
    values (${t}, 'runs.test', 'user', gen_random_uuid(), 'ok') returning id`;
  await admin`insert into run_steps (run_id, tenant_id, seq, name, status) values (${fixtureRun!.id}, ${t}, 1, 'fixture', 'ok')`;
  await admin`insert into run_links (run_id, tenant_id, entity_type, entity_id, relation)
    values (${fixtureRun!.id}, ${t}, 'tenant', ${t}, 'caused')`;

  await admin`insert into thread_assignments (tenant_id, counterpart_e164) values (${t}, '+15555550199')`;
  await admin`insert into message_templates (tenant_id, name, body) values (${t}, 'Fixture template', 'Hello')`;
  await admin`insert into data_viewer_views (tenant_id, user_id, table_name, name, config)
    values (${t}, ${owner}, 'contacts', 'Fixture view', '{}'::jsonb)`;

  const [company] =
    await admin`insert into companies (tenant_id, name) values (${t}, ${`Company ${key}`}) returning id`;
  await admin`insert into custom_field_defs (tenant_id, entity, key, label, type) values (${t}, 'contact', 'roof_age', 'Roof age', 'number')`;
  const [contact] =
    await admin`insert into contacts (tenant_id, first_name, phones, emails, primary_phone_e164, primary_email, company_id, owner_id)
    values (${t}, ${`Contact ${key}`}, ${[`+1555555010${n}`]}, ${[`lead-${key}@example.test`]}, ${`+1555555010${n}`}, ${`lead-${key}@example.test`}, ${company.id}, ${owner}) returning id`;
  const [pipeline] =
    await admin`insert into pipelines (tenant_id, name, is_default) values (${t}, 'Sales', true) returning id`;
  const [stage] =
    await admin`insert into pipeline_stages (tenant_id, pipeline_id, name, position) values (${t}, ${pipeline.id}, 'New', 0) returning id`;
  const [deal] = await admin`insert into deals (tenant_id, pipeline_id, stage_id, title, position)
    values (${t}, ${pipeline.id}, ${stage.id}, 'Roof replacement', 'a0') returning id`;
  await admin`insert into deal_contacts (tenant_id, deal_id, contact_id, role) values (${t}, ${deal.id}, ${contact.id}, 'homeowner')`;
  await admin`insert into activities (tenant_id, contact_id, deal_id, type, summary, actor_type) values (${t}, ${contact.id}, ${deal.id}, 'system', 'Seeded', 'system')`;
  await admin`insert into tasks (tenant_id, title, contact_id) values (${t}, 'Call back', ${contact.id})`;
  const [note] =
    await admin`insert into notes (tenant_id, body_text, contact_id) values (${t}, 'Fixture note', ${contact.id}) returning id`;
  await admin`insert into note_mentions (tenant_id, note_id, user_id) values (${t}, ${note.id}, ${owner})`;

  const [call] =
    await admin`insert into calls (tenant_id, contact_id, deal_id, provider, provider_call_id, direction, started_at)
    values (${t}, ${contact.id}, ${deal.id}, 'fake', ${`call-${key}`}, 'outbound', now()) returning id`;
  await admin`insert into call_result_receipts (tenant_id, event_id, call_id, provider, provider_call_id, payload_hash)
    values (${t}, gen_random_uuid(), ${call.id}, 'elevenlabs', ${`call-${key}`}, ${'0'.repeat(64)})`;
  await admin`insert into contact_decisions (tenant_id, event_id, contact_id, payload, payload_hash)
    values (${t}, gen_random_uuid(), ${contact.id}, '{}', ${'0'.repeat(64)})`;
  await admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, from_address, to_address, status)
    values (${t}, ${contact.id}, 'sms', 'outbound', 'alex', '+15555550100', ${`+1555555010${n}`}, 'sent')`;
  await admin`insert into email_suppressions (tenant_id, address, reason) values (${t}, ${`bounced-${key}@example.test`}, 'bounced')`;
  await admin`insert into email_soft_bounces (tenant_id, address, code) values (${t}, ${`soft-${key}@example.test`}, 'Temporary')`;
  await admin`insert into email_stream_stats (tenant_id, stream, day, sent) values (${t}, 'system', '2026-12-01', 1)`;
  await admin`insert into email_stream_state (tenant_id, stream) values (${t}, 'system')`;
  const [sendDomain] =
    await admin`insert into email_sending_domains (tenant_id, stream, domain, status) values (${t}, 'system', ${`mail-${key}.example.test`}, 'verified') returning id`;
  await admin`insert into email_senders (tenant_id, stream, domain_id, from_name, local_part) values (${t}, 'system', ${sendDomain.id}, 'Seed sender', 'hello')`;
  // SPEC-6-02 (migration 1245): a marketing sender with a business address, one broadcast and one recipient row.
  const [mktDomain] =
    await admin`insert into email_sending_domains (tenant_id, stream, domain, status) values (${t}, 'marketing', ${`news-${key}.example.test`}, 'verified') returning id`;
  const [mktSender] =
    await admin`insert into email_senders (tenant_id, stream, domain_id, from_name, local_part, business_address) values (${t}, 'marketing', ${mktDomain.id}, 'Seed marketing', 'news', '1 Test St, Austin, TX 78701') returning id`;
  const [bcast] =
    await admin`insert into email_broadcasts (tenant_id, name, subject, sender_id) values (${t}, 'Seed broadcast', 'Seed subject', ${mktSender.id}) returning id`;
  await admin`insert into email_broadcast_recipients (tenant_id, broadcast_id, contact_id, address) values (${t}, ${bcast.id}, ${contact.id}, ${`recipient-${key}@example.test`})`;
  // SPEC-6-05 (migration 1390): one template and one click row so the isolation tests cover them.
  await admin`insert into email_templates (tenant_id, name, kind, subject, blocks) values (${t}, 'Seed template', 'marketing', 'Seed subject', '[{"type":"footer"}]'::jsonb)`;
  await admin`insert into email_clicks (tenant_id, message_id, contact_id, url, user_agent_class) values (${t}, gen_random_uuid(), ${contact.id}, 'https://www.example.com', 'human')`;
  await admin`insert into consents (tenant_id, contact_id, channel, kind, source) values (${t}, ${contact.id}, 'sms', 'express_written', 'form')`;
  await admin`insert into dnc_entries (tenant_id, e164, source) values (${t}, ${`+1555555019${n}`}, 'staff')`;
  await admin`insert into webhook_events (source, external_id, tenant_id, payload) values ('fake', ${`evt-${key}`}, ${t}, '{}')`;
  await admin`insert into integrations (tenant_id, kind) values (${t}, 'voice')`;
  await admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose) values (${t}, ${`+1555555000${n}`}, 'twilio', ${`PN${n}`}, 'sms')`;
  await admin`insert into alex_configs (tenant_id, provider) values (${t}, 'fake')`;
  await admin`insert into alex_prompts (tenant_id, version, body, is_active) values (${t}, 1, 'prompt', true)`;
  const [svcToken] =
    await admin`insert into service_tokens (tenant_id, prefix, key_hash, label) values (${t}, ${`pfx_${key}`}, 'hash', 'n8n') returning id`;
  await admin`insert into service_idempotency (tenant_id, token_id, key, method, path, request_hash, status, response)
    values (${t}, ${svcToken.id}, ${`fixture-key-${key}`}, 'POST', '/api/service/fixture', ${'0'.repeat(64)}, 201, '{}')`;
  await admin`insert into appointments (tenant_id, contact_id, deal_id, starts_at, ends_at, booked_by)
    values (${t}, ${contact.id}, ${deal.id}, now() + interval '1 day', now() + interval '1 day 1 hour', 'alex')`;
  // Phase 3 money tables (migrations 1160, 1162, 1163).
  const [whEvent] = await admin`select id from webhook_events where tenant_id = ${t} limit 1`;
  await admin`insert into webhook_replays (webhook_event_id, tenant_id, requested_by, reason) values (${whEvent.id}, ${t}, ${IDS.admin}, 'fixture')`;
  await admin`with tx as (insert into ledger_transactions (tenant_id, kind, source_type, idempotency_key, occurred_at, verified)
      values (${t}, 'adjustment', 'fixture', ${`fixture-${key}`}, now(), true) returning id)
    insert into ledger_entries (tenant_id, transaction_id, account, side, amount_minor)
      select ${t}::uuid, id, 'revenue', 'credit', 100 from tx union all select ${t}::uuid, id, 'receivable', 'debit', 100 from tx`;
  await admin`insert into processor_balance_txns (tenant_id, connection_id, external_id, type, amount_minor, net_minor, occurred_at)
    values (${t}, gen_random_uuid(), ${`fixture-${key}`}, 'charge', 100, 100, now())`;
  const [recon] =
    await admin`insert into reconciliation_runs (tenant_id, period_start, period_end, ledger_total_minor, processor_total_minor, difference_minor, status)
    values (${t}, date '2026-01-01', date '2026-02-01', 0, 0, 0, 'match') returning id`;
  await admin`insert into reconciliation_lines (tenant_id, run_id, state) values (${t}, ${recon.id}, 'matched')`;
  const [billPlan] =
    await admin`insert into billing_plans (tenant_id, name, setup_minor, monthly_minor, grace_days) values (${t}, 'fixture', 0, 0, 1) returning id`;
  const [billSub] =
    await admin`insert into billing_subscriptions (tenant_id, plan_id) values (${t}, ${billPlan.id}) returning id`;
  await admin`insert into billing_invoices (tenant_id, subscription_id, stripe_invoice_id, kind, amount_due_minor, status)
    values (${t}, ${billSub.id}, ${`in_fixture_${key}`}, 'other', 0, 'open')`;
  await admin`insert into billing_actions (tenant_id, kind, proposed_by) values (${t}, 'start', 'system')`;
  // Booking tables (SPEC-2-01, 2-03, 2-06, 2-10). The appointment trigger created the default resource.
  const [fxAppt] =
    await admin`select id, resource_id from appointments where tenant_id = ${t} limit 1`;
  const [fxSvc] =
    await admin`insert into services (tenant_id, slug, name, duration_minutes) values (${t}, 'estimate', 'Estimate visit', 60) returning id`;
  await admin`insert into service_resources (tenant_id, service_id, resource_id) values (${t}, ${fxSvc.id}, ${fxAppt.resource_id})`;
  await admin`insert into availability_rules (tenant_id, resource_id, weekday, start_time, end_time)
    values (${t}, ${fxAppt.resource_id}, 1, '09:00', '17:00')`;
  await admin`insert into availability_exceptions (tenant_id, resource_id, on_date, kind) values (${t}, null, date '2030-12-25', 'closed')`;
  await admin`insert into booking_reminder_settings (tenant_id) values (${t})`;
  await admin`insert into appointment_reminders (tenant_id, appointment_id, kind, due_at)
    values (${t}, ${fxAppt.id}, 'reminder', now() + interval '12 hours')`;
  await admin`insert into booking_links (tenant_id, appointment_id, token_hash, expires_at)
    values (${t}, ${fxAppt.id}, ${`hash-${key}`}, now() + interval '1 day')`;
  await admin`insert into booking_followup_settings (tenant_id) values (${t})`;
  await admin`insert into estimate_reminder_settings (tenant_id) values (${t})`;
  await admin`insert into estimate_reminders (tenant_id, appointment_id, due_at)
    values (${t}, ${fxAppt.id}, now() + interval '12 hours')`;
  await admin`insert into booking_page_settings (tenant_id) values (${t})`;
  await admin`insert into booking_submissions (tenant_id, idempotency_key, outcome) values (${t}, ${`seed-key-${key}`}, 'booked')`;
  await admin`insert into tenant_hosts (tenant_id, hostname) values (${t}, ${`book-${key.toLowerCase()}.example.com`})`;
  // SPEC-2-05 busy time (migration 1310). Paused and dated 2001, so it never blocks a test's slots.
  const [fxCal] = await admin`insert into external_calendar_connections
      (tenant_id, user_id, resource_id, provider, account_email, calendar_id, status)
    values (${t}, ${owner}, ${fxAppt.resource_id}, 'google', ${`cal-${key}@example.test`}, ${`cal-${key}@example.test`}, 'paused')
    returning id`;
  await admin`insert into external_busy_blocks (tenant_id, connection_id, external_event_id, starts_at, ends_at)
    values (${t}, ${fxCal.id}, 'fixture-busy', '2001-01-01T10:00:00Z', '2001-01-01T11:00:00Z')`;
  const [fxForm] =
    await admin`insert into forms (tenant_id, slug, name) values (${t}, 'fixture-form', 'Fixture form') returning id`;
  const [fxVer] =
    await admin`insert into form_versions (tenant_id, form_id, version, definition) values (${t}, ${fxForm!.id}, 1, '{}'::jsonb) returning id`;
  await admin`insert into consent_wordings (tenant_id, key, version, channel, text) values (${t}, 'fixture_sms', 1, 'sms', 'Fixture wording that is long enough to pass the check.')`;
  const [fxSub] =
    await admin`insert into form_submissions (tenant_id, form_id, form_version_id, idempotency_key, "values") values (${t}, ${fxForm!.id}, ${fxVer!.id}, ${`seed-sub-${key}`}, '{}'::jsonb) returning id`;
  // SPEC-5-06 (migration 1390): one stored form file, its key under the tenant's own prefix.
  await admin`insert into form_files (tenant_id, form_id, submission_id, field_key, storage_key, original_name,
      detected_type, size_bytes, sha256, scan_status, purge_after)
    values (${t}, ${fxForm!.id}, ${fxSub!.id}, 'photos', ${`${t}/forms/${fxForm!.id}/fixture.png`}, 'fixture.png',
      'image/png', 1, ${'0'.repeat(64)}, 'skipped', '2101-01-01T00:00:00Z')`;
  // T5-B: one row in every survey, landing page and check table (fixed ids so versions can be published).
  const [fxSt] =
    await admin`insert into survey_templates (tenant_id, name) values (${t}, 'Fixture survey') returning id`;
  const [fxSv] =
    await admin`insert into survey_template_versions (tenant_id, template_id, version, questions, published_at)
    values (${t}, ${fxSt!.id}, 1, '[{"key":"experience","type":"rating_5","label":"How was it?","required":true}]'::jsonb, now()) returning id`;
  const [fxSi] =
    await admin`insert into survey_invitations (tenant_id, template_version_id, contact_id, token_hash)
    values (${t}, ${fxSv!.id}, ${contact.id}, ${(key === 'a' ? 'a' : 'b').repeat(64)}) returning id`;
  const [fxSr] =
    await admin`insert into survey_responses (tenant_id, invitation_id, contact_id, template_version_id, score_summary)
    values (${t}, ${fxSi!.id}, ${contact.id}, ${fxSv!.id}, 5) returning id`;
  await admin`insert into survey_answers (tenant_id, response_id, question_key, value_int) values (${t}, ${fxSr!.id}, 'experience', 5)`;
  const [fxLp] =
    await admin`insert into landing_pages (tenant_id, slug, name, template_key) values (${t}, 'fixture-page', 'Fixture page', 'simple-contact') returning id`;
  await admin`insert into landing_page_versions (tenant_id, page_id, version, blocks) values (${t}, ${fxLp!.id}, 1, '[]'::jsonb)`;
  await admin`insert into page_assets (tenant_id, page_id, storage_key, detected_type, width, height, size_bytes, alt_text)
    values (${t}, ${fxLp!.id}, ${`${t}/pages/${fxLp!.id}/fixture.webp`}, 'webp', 800, 600, 1000, 'Fixture image')`;
  await admin`insert into page_check_results (tenant_id, surface_kind, surface_id, version_id, "check", status)
    values (${t}, 'page', ${fxLp!.id}, ${fxLp!.id}, 'weight', 'pass')`;
  await admin`insert into page_check_waivers (tenant_id, surface_kind, surface_id, "check", reason, expires_at, created_by)
    values (${t}, 'page', ${fxLp!.id}, 'weight', 'Fixture waiver with a reason long enough.', now() + interval '30 days', ${owner})`;
  const [fxQc] =
    await admin`insert into quote_calculators (tenant_id, slug, name, config, disclaimer) values (${t}, 'fixture-calc', 'Fixture calculator', '{}'::jsonb, 'Estimates only. Not a guarantee. Results vary.') returning id`;
  await admin`insert into quote_calculator_leads (tenant_id, calculator_id, idempotency_key, inputs, estimate_low, estimate_high)
    values (${t}, ${fxQc!.id}, ${`seed-calc-${key}`}, '{}'::jsonb, 1000, 2000)`;
  await admin`insert into metrics_daily (tenant_id, day) values (${t}, current_date)`;
  await admin`insert into reports (tenant_id, kind, period_start, status) values (${t}, 'monthly_roi', date '2026-09-01', 'ready')`;
  await admin`insert into reactivation_batches (tenant_id, audience_filter, status) values (${t}, '{}', 'completed')`;
  await admin`insert into presence_items (tenant_id, kind, title, status) values (${t}, 'profile', ${`Profile ${key}`}, 'planned')`;
  await admin`insert into review_requests (tenant_id, contact_id, channel) values (${t}, ${contact.id}, 'sms')`;
  await admin`insert into review_settings (tenant_id) values (${t})`;
  await admin`insert into review_profiles (tenant_id) values (${t})`;
  await admin`insert into review_items (tenant_id, external_id, rating, published_at) values (${t}, ${`fixture-${key}`}, 4, timestamptz '2001-01-01 00:00:00+00')`;
  await admin`insert into event_hook_deliveries (tenant_id, event_id, event_name, subscriber, status)
    values (${t}, gen_random_uuid(), 'lead.created', 'n8n-lead-created', 'delivered')`;
  await admin`insert into approvals (tenant_id, kind, subject_type, subject_id, summary, required_role)
    values (${t}, 'money', 'fixture', gen_random_uuid(), 'Fixture approval', 'owner')`;
  const [agentRun] =
    await admin`insert into agent_runs (tenant_id, recipe_key, recipe_version, prompt_hash, max_steps, inputs)
      values (${t}, 'quote_draft', 1, 'fixture', 6, '{}') returning id`;
  await admin`insert into agent_steps (tenant_id, agent_run_id, seq, kind, status) values (${t}, ${agentRun.id}, 1, 'model', 'ok')`;
  await admin`insert into client_referrals (tenant_id, referrer_contact_id, referee_name) values (${t}, ${contact.id}, 'Fixture referee')`;
  await admin`insert into review_snapshots (tenant_id, source, captured_on, review_count, average_rating) values (${t}, 'Google', date '2020-01-01', 1, 4.00)`;
  // SPEC-SEO: one row in each SEO table, so the isolation checks see both tenants.
  await admin`insert into seo_checklist_items (tenant_id, item_key, category, title) values (${t}, 'fixture_item', 'technical', 'Fixture item')`;
  const [seoKw] =
    await admin`insert into seo_keywords (tenant_id, keyword, location) values (${t}, 'fixture keyword', '') returning id`;
  await admin`insert into seo_rank_snapshots (tenant_id, keyword_id, captured_on, position, source) values (${t}, ${seoKw.id}, date '2020-01-01', 5, 'stub')`;
  await admin`insert into seo_citations (tenant_id, directory, status, checked_on, source) values (${t}, 'Fixture directory', 'listed', date '2020-01-01', 'stub')`;
  await admin`insert into seo_reports (tenant_id, period_start, summary) values (${t}, date '2020-01-01', '{}'::jsonb)`;
  // SPEC-SEO addendum: one row in each rank grid and GBP table, so the isolation checks see both tenants.
  await admin`insert into rank_grid_settings (tenant_id) values (${t})`;
  const [gridRun] =
    await admin`insert into rank_grid_runs (tenant_id, keyword, grid_shape, point_count, radius_miles, center_lat, center_lng, ran_on, source, provider, is_sample) values (${t}, 'fixture keyword', 'hex', 7, 3, 33.2, -96.6, date '2020-01-01', 'sample', 'stub', true) returning id`;
  await admin`insert into rank_grid_points (tenant_id, run_id, point_index, lat, lng, status, rank) values (${t}, ${gridRun.id}, 0, 33.2, -96.6, 'ranked', 4)`;
  await admin`insert into gbp_checklist_items (tenant_id, item_key, title) values (${t}, 'fixture_gbp', 'Fixture GBP item')`;
  const [auto] =
    await admin`insert into automations (tenant_id, kind, template_key, name) values (${t}, 'template', 'speed_to_lead', 'Speed to lead') returning id`;
  await admin`insert into automation_steps (tenant_id, automation_id, position, channel) values (${t}, ${auto.id}, 1, 'sms')`;
  await admin`insert into automation_runs (tenant_id, automation_id, contact_id, next_run_at) values (${t}, ${auto.id}, ${contact.id}, now())`;
  await admin`insert into notifications (tenant_id, kind, title) values (${t}, 'new_lead', 'New lead')`;
  await admin`insert into tags (tenant_id, name) values (${t}, 'VIP')`;
  const [request] =
    await admin`insert into support_requests (tenant_id, subject, body, submitted_by) values (${t}, 'Fixture request', 'Synthetic support request.', ${owner}) returning id`;
  await admin`insert into support_request_messages (tenant_id, request_id, author_user_id, author_side, body) values (${t}, ${request.id}, ${owner}, 'client', 'Synthetic support message.')`;
  await admin`insert into system_requests (tenant_id, module_key, requested_by) values (${t}, 'quote_followup', ${owner})`;
  await admin`insert into client_build_systems (tenant_id, system_key, name, stage) values (${t}, 'fixture_system', 'Fixture system', 'building')`;
  await admin`insert into client_phase_map (tenant_id, phase) values (${t}, 1)`;
  await admin`insert into client_tool_connections (tenant_id, composio_user_id, toolkit) values (${t}, ${'kyn_' + t}, 'fixture_toolkit')`;
  await admin`insert into client_allowed_tools (tenant_id, toolkit, tool_slug, access) values (${t}, 'fixture_toolkit', 'FIXTURE_READ', 'read')`;
  await admin`insert into tool_call_usage (tenant_id, day, calls) values (${t}, current_date, 1)`;
  await admin`insert into usage_daily (tenant_id, day, call_count, call_seconds, call_cost_cents, sms_count, email_count, cost_unknown)
    values (${t}, current_date, 1, 60, 10, 1, 0, true)`;
  await admin`insert into tenant_exports (tenant_id, storage_key, status)
    values (${t}, ${`${t}/exports/fixture.zip`}, 'ready')`;
  await admin`insert into notification_preferences (tenant_id, user_id, kind, email_enabled) values (${t}, ${owner}, 'booked', false)`;
  const [batch] =
    await admin`insert into import_batches (tenant_id, entity, imported_source, file_name, file_type) values (${t}, 'contact', 'csv_other', 'x.csv', 'csv') returning id`;
  await admin`insert into import_batch_records (tenant_id, batch_id, entity, record_id, action) values (${t}, ${batch.id}, 'contact', ${contact.id}, 'created')`;

  const [llmUse] =
    await admin`insert into llm_usage (tenant_id, task, model) values (${t}, 'call_summary', 'fixture/model') returning id`;
  const [llmAud] =
    await admin`insert into llm_audit (tenant_id, usage_id, task, subject_type, subject_id, data_handling, prompt)
    values (${t}, ${llmUse.id}, 'call_summary', 'call', ${call.id}, 'no_retention', '[]'::jsonb) returning id`;
  await admin`insert into call_ai_summaries (tenant_id, call_id, summary, outcome_tag, audit_id)
    values (${t}, ${call.id}, 'Fixture summary', 'other', ${llmAud.id})`;
  await admin`insert into ai_message_drafts (tenant_id, contact_id, channel, purpose, body, audit_id)
    values (${t}, ${contact.id}, 'sms', 'fixture', 'Fixture draft', ${llmAud.id})`;
  const [brief] =
    await admin`insert into lead_briefs (tenant_id, contact_id, headline, audit_id) values (${t}, ${contact.id}, 'Fixture brief', ${llmAud.id}) returning id`;
  await admin`insert into lead_brief_facts (tenant_id, brief_id, claim, strength, status) values (${t}, ${brief.id}, 'Fixture fact', 'weak', 'suggested')`;

  await admin`insert into automation_versions (tenant_id, automation_id, version, steps, status, decided_at)
    values (${t}, ${auto.id}, 1, '[{"kind":"sms"}]'::jsonb, 'approved', now())`;

  // T1-D (migrations 1130-1133): one row per new tenant table so the isolation tests cover them.
  await admin`insert into tenant_autonomy_settings (tenant_id) values (${t})`;
  await admin`insert into tenant_quiet_hours (tenant_id, quiet_start_minute, quiet_end_minute) values (${t}, 480, 1260)`;
  await admin`insert into held_sends (tenant_id, contact_id, module, body, idempotency_key, release_at, expires_at)
    values (${t}, ${contact.id}, 'missed_call_textback', 'Fixture held text', 'fixture-held', now() + interval '1 hour', now() + interval '1 day')`;
  await admin`insert into tenant_missed_call_settings (tenant_id) values (${t})`;
  await admin`insert into missed_call_textbacks (tenant_id, call_id, caller_e164, window_start, status, scheduled_for)
    values (${t}, gen_random_uuid(), '+15555550100', now(), 'scheduled', now())`;

  // T6-C (migration 1260): one row per field table so the isolation tests cover them.
  await admin`insert into field_notes (tenant_id, appointment_id, contact_id, author_user_id, kind, body, client_uuid)
    values (${t}, ${fxAppt.id}, ${contact.id}, ${owner}, 'typed', 'Fixture field note', gen_random_uuid())`;
  await admin`insert into field_photos (tenant_id, appointment_id, contact_id, author_user_id, storage_key, content_type, bytes, client_uuid)
    values (${t}, ${fxAppt.id}, ${contact.id}, ${owner}, ${`${t}/field/${fxAppt.id}/fixture.jpg`}, 'image/jpeg', 100, gen_random_uuid())`;
  await admin`insert into field_signoffs (tenant_id, appointment_id, contact_id, author_user_id, signer_name, statement_text, client_uuid)
    values (${t}, ${fxAppt.id}, ${contact.id}, ${owner}, 'Fixture Signer', 'Fixture statement', gen_random_uuid())`;
  // T3-C (migrations 1175-1177): one row per new tenant table so the isolation tests cover them.
  await admin`insert into doc_counters (tenant_id, kind, last_value) values (${t}, 'quote', 1), (${t}, 'invoice', 1)`;
  const [fxQuote] =
    await admin`insert into quotes (tenant_id, number, contact_id, title, subtotal_minor, total_minor)
    values (${t}, 'Q-0001', ${contact.id}, 'Fixture quote', 10000, 10000) returning id`;
  await admin`insert into quote_lines (tenant_id, quote_id, position, description, quantity, unit_price_minor, line_total_minor)
    values (${t}, ${fxQuote.id}, 0, 'Fixture line', 1, 10000, 10000)`;
  await admin`update quotes set status = 'accepted', terms_hash = ${'0'.repeat(64)}, sent_at = now(), accepted_at = now()
    where id = ${fxQuote.id}`;
  await admin`insert into quote_links (tenant_id, quote_id, token_hash, expires_at)
    values (${t}, ${fxQuote.id}, ${`quote-hash-${key}`}, now() + interval '1 day')`;
  await admin`insert into quote_acceptances (tenant_id, quote_id, accepted_name, terms_hash, total_minor_at_accept)
    values (${t}, ${fxQuote.id}, 'Fixture Customer', ${'0'.repeat(64)}, 10000)`;
  await admin`insert into quote_views (tenant_id, quote_id) values (${t}, ${fxQuote.id})`;
  const [fxInv] =
    await admin`insert into invoices (tenant_id, quote_id, contact_id, subtotal_minor, total_minor)
    values (${t}, ${fxQuote.id}, ${contact.id}, 10000, 10000) returning id`;
  await admin`insert into invoice_lines (tenant_id, invoice_id, position, description, quantity, unit_price_minor, line_total_minor)
    values (${t}, ${fxInv.id}, 0, 'Fixture line', 1, 10000, 10000)`;
  await admin`update invoices set status = 'partially_paid', number = 'INV-0001', amount_paid_minor = 2500, issued_at = now()
    where id = ${fxInv.id}`;
  const [fxPay] =
    await admin`insert into payments (tenant_id, invoice_id, idempotency_key, amount_minor, method, verified, received_at)
    values (${t}, ${fxInv.id}, ${`fixture-pay-${key}`}, 2500, 'cash', false, now()) returning id`;
  await admin`insert into refunds (tenant_id, payment_id, invoice_id, amount_minor, reason, idempotency_key)
    values (${t}, ${fxPay.id}, ${fxInv.id}, 500, 'Fixture refund', ${`fixture-ref-${key}`})`;
  await admin`insert into invoice_deliveries (tenant_id, invoice_id, channel) values (${t}, ${fxInv.id}, 'email')`;
  await admin`insert into invoice_views (tenant_id, invoice_id) values (${t}, ${fxInv.id})`;
  await admin`insert into invoice_links (tenant_id, invoice_id, token_hash, expires_at)
    values (${t}, ${fxInv.id}, ${`invoice-hash-${key}`}, now() + interval '1 day')`;
  const [fxSched] =
    await admin`insert into payment_schedules (tenant_id, quote_id, contact_id, total_minor)
    values (${t}, ${fxQuote.id}, ${contact.id}, 10000) returning id`;
  await admin`insert into schedule_milestones (tenant_id, schedule_id, position, label, amount_minor, trigger_kind, trigger_stage_id)
    values (${t}, ${fxSched.id}, 0, 'Fixture milestone', 10000, 'on_stage', ${stage.id})`;
  // T3-E (migrations 1360 to 1362): one row per new tenant table, all inert. The rule is inactive, the
  // run is an old skipped month, the case is closed and its reminder cancelled, and the tax note is not
  // accepted, so no test of those features sees a live row it did not make.
  const [fxRule] =
    await admin`insert into rebill_rules (tenant_id, meter, mode, effective_from, effective_to)
    values (${t}, 'llm', 'pass_through', '2000-01-01', '2000-02-01') returning id`;
  const [fxRun] = await admin`insert into rebill_runs (tenant_id, period)
    values (${t}, '2000-01') returning id`;
  await admin`insert into rebill_lines (tenant_id, run_id, meter, units, cost_micros, billed_minor, rule_id, explanation)
    values (${t}, ${fxRun.id}, 'llm', 0, 0, 0, ${fxRule.id}, 'Fixture line')`;
  await admin`update rebill_runs set status = 'skipped' where id = ${fxRun.id}`;
  await admin`insert into collection_policies (tenant_id) values (${t})`;
  const [fxCase] =
    await admin`insert into collection_cases (tenant_id, invoice_id, contact_id, status, closed_at)
    values (${t}, ${fxInv.id}, ${contact.id}, 'closed', now()) returning id`;
  await admin`insert into collection_actions (tenant_id, case_id, step, channel, body, status)
    values (${t}, ${fxCase.id}, 1, 'email', 'Fixture reminder', 'cancelled')`;
  await admin`insert into tenant_tax_settings (tenant_id) values (${t})`;
  // S4-A4 referral requests (migration 1590).
  await admin`insert into referral_request_settings (tenant_id) values (${t})`;
  await admin`insert into referral_audience (tenant_id, contact_id, note) values (${t}, ${contact.id}, 'Fixture')`;
  await admin`insert into referral_requests (tenant_id, contact_id, channel, status, cancel_reason)
    values (${t}, ${contact.id}, 'email', 'cancelled', 'fixture')`;
  // S1-17 territory (migration 1445): staff-only, seeded released so claim tests start clean.
  await admin`insert into territories (tenant_id, niche, center_lat, center_lng, status, released_at, release_reason)
    values (${t}, 'fixture', 33, -97, 'released', now(), 'fixture')`;
  // Phase 7 T7-B platform admin (migration 1400): staff-only tables, seeded so isolation checks cover them.
  await admin`insert into tenant_size_snapshots (tenant_id, taken_at, table_name, row_count, approx_bytes)
    values (${t}, '2000-01-01', 'contacts', 1, 1)`;
  await admin`insert into tenant_deletion_requests (tenant_id, tenant_slug, tenant_name, requested_by,
      backup_run_id, export_ready_at, recordings_waiver_noted_at, recordings_waiver_note, status)
    values (${t}, ${`fixture-${key.toLowerCase()}`}, 'Fixture', ${owner}, gen_random_uuid(), now(), now(),
      'Fixture note', 'cancelled')`;

  return {
    tenantId: t,
    contactId: contact.id,
    dealId: deal.id,
    pipelineId: pipeline.id,
    stageId: stage.id,
    automationId: auto.id
  };
}
