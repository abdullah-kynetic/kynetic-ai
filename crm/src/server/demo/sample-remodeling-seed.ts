import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { v5 as uuidv5 } from 'uuid';
import {
  assertSafeSeedTarget,
  buildSampleData,
  MISSED_CALL_TEXT,
  REACTIVATION_TEXT,
  REMODEL_FOLLOWUP_STEPS,
  renderTemplate,
  SAMPLE_BATCH,
  SAMPLE_BEFORE_NAME,
  SAMPLE_BEFORE_SLUG,
  SAMPLE_HOURS,
  SAMPLE_MODULES,
  SAMPLE_NAME,
  SAMPLE_REVIEW_LINK,
  SAMPLE_SLUG,
  SERVICES,
  SPEED_TO_LEAD_TEXT,
  STAGES,
  type DemoVariant,
  type SampleContact
} from './sample-remodeling';

type Sql = postgres.Sql;

const NS = '4b1f6a0e-2d7c-4e93-8a15-0c9b7d3e5f21';
const DAY_MS = 86_400_000;
const BUSINESS_PHONE = '+15555550100';

export type SeedStatus = 'planned' | 'seeded' | 'already_seeded';
export type SeedResult = { slug: string; status: SeedStatus; rows: number };
export type SeedOptions = { slug?: string; variant?: DemoVariant; apply?: boolean; now?: Date };
export type RemoveResult = {
  slug: string;
  status: 'planned' | 'removed' | 'not_seeded' | 'skipped_missing';
  rows: number;
};

const slugFor = (variant: DemoVariant) => (variant === 'before' ? SAMPLE_BEFORE_SLUG : SAMPLE_SLUG);
const nameFor = (variant: DemoVariant) => (variant === 'before' ? SAMPLE_BEFORE_NAME : SAMPLE_NAME);

const ymd = (d: Date) => d.toISOString().slice(0, 10);

const consentFor = (c: SampleContact): { channel: 'sms' | 'email'; key: string }[] => {
  if (!c.consented) return [];
  return [
    ...(c.phone ? [{ channel: 'sms' as const, key: `${c.key}:sms` }] : []),
    ...(c.email ? [{ channel: 'email' as const, key: `${c.key}:email` }] : [])
  ];
};

/** Dry run unless `apply`. Creates the sample tenant if it is missing; writes only to that tenant. */
export async function seedSampleRemodeling(sql: Sql, opts: SeedOptions = {}): Promise<SeedResult> {
  const variant = opts.variant ?? 'after';
  const slug = opts.slug ?? slugFor(variant);
  const now = opts.now ?? new Date();
  const data = buildSampleData(now, variant);
  const [existing] = await sql`select id from tenants where slug = ${slug}`;
  if (existing) {
    const [prior] = await sql`select 1 from demo_seed_records
      where tenant_id = ${existing.id as string} and seed_batch = ${SAMPLE_BATCH}
        and table_name = '__seed_meta__'`;
    if (prior) return { slug, status: 'already_seeded', rows: 0 };
  }
  const planned = plannedRows(data);
  if (!opts.apply) return { slug, status: 'planned', rows: planned };
  const rows = await sql.begin((tx) => seedTenant(tx as unknown as Sql, slug, variant, now));
  return { slug, status: 'seeded', rows };
}

function plannedRows(d: ReturnType<typeof buildSampleData>): number {
  return (
    d.contacts.length * 2 +
    d.leads.length +
    d.calls.length +
    d.quotes.length +
    d.jobs.length +
    d.tasks.length +
    d.drafts.length +
    d.followUpRuns.length +
    d.reviewRequests.length
  );
}

async function seedTenant(
  sql: Sql,
  slug: string,
  variant: DemoVariant,
  now: Date
): Promise<number> {
  const data = buildSampleData(now, variant);
  const after = variant === 'after';
  let count = 0;

  let [tenant] = await sql`select id from tenants where slug = ${slug}`;
  if (!tenant) {
    [tenant] = await sql`insert into tenants
      (slug, name, plan, status, timezone, services, business_hours, primary_color, avg_job_value_cents)
      values (${slug}, ${nameFor(variant)}, 'founding', 'active', 'America/Chicago',
        (${JSON.stringify(SERVICES)}::text)::jsonb, (${JSON.stringify(SAMPLE_HOURS)}::text)::jsonb,
        '#3b5b7a', 2500000)
      returning id`;
  }
  const tenantId = tenant!.id as string;
  await sql`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.role', 'admin', true),
    set_config('app.read_only', 'off', true)`;
  const id = (key: string) => uuidv5(`${SAMPLE_BATCH}:${slug}:${key}`, NS);
  const ledger: { table: string; recordId: string; before?: unknown }[] = [];
  const track = (table: string, recordId: string, before?: unknown) =>
    ledger.push({ table, recordId, before });
  track('__seed_meta__', id('meta'), { at: now.toISOString(), variant });

  await sql`insert into client_lifecycle (tenant_id, stage) values (${tenantId}, 'demo')
    on conflict (tenant_id) do nothing`;
  for (const key of SAMPLE_MODULES)
    await sql`insert into tenant_modules (tenant_id, module_key, enabled, level)
      values (${tenantId}, ${key}, true, ${key === 'crm' ? 'full' : ''})
      on conflict (tenant_id, module_key) do update set enabled = true`;
  await sql`insert into review_settings (tenant_id, auto_request_enabled)
    values (${tenantId}, ${after})
    on conflict (tenant_id) do update set auto_request_enabled = excluded.auto_request_enabled`;
  await sql`insert into review_profiles (tenant_id, google_review_url)
    values (${tenantId}, ${SAMPLE_REVIEW_LINK})
    on conflict (tenant_id) do update set google_review_url = excluded.google_review_url`;

  // Pipeline: reuse the default one, otherwise create it with the eight remodeling stages.
  let [pipeline] =
    await sql`select id from pipelines where tenant_id = ${tenantId} and is_default limit 1`;
  if (!pipeline)
    [pipeline] = await sql`insert into pipelines (tenant_id, name, is_default)
      values (${tenantId}, 'Remodeling', true) returning id`;
  const stageRows = await sql`select id, name from pipeline_stages
    where tenant_id = ${tenantId} and pipeline_id = ${pipeline!.id}`;
  if (stageRows.length === 0)
    for (const [i, [name, probability, isWon, isLost]] of STAGES.entries())
      await sql`insert into pipeline_stages (tenant_id, pipeline_id, name, position, probability, is_won, is_lost)
        values (${tenantId}, ${pipeline!.id}, ${name}, ${i}, ${probability}, ${isWon}, ${isLost})`;
  const stages = await sql`select id, name from pipeline_stages
    where tenant_id = ${tenantId} and pipeline_id = ${pipeline!.id}`;
  const stageId = new Map(stages.map((s) => [s.name as string, s.id as string]));
  for (const [name] of STAGES)
    if (!stageId.has(name)) throw new Error(`stage "${name}" is missing in the sample pipeline`);

  const ago = (days: number, hour = 15) => {
    const d = new Date(now.getTime() - days * DAY_MS);
    d.setUTCHours(hour, 0, 0, 0);
    return d;
  };
  const ahead = (days: number, hour = 15) => ago(-days, hour);

  // ---- contacts (bulk) and their consent
  const contactId = (key: string) => id(`contact:${key}`);
  const BATCH = 250;
  for (let i = 0; i < data.contacts.length; i += BATCH) {
    const chunk = data.contacts.slice(i, i + BATCH);
    await sql`insert into contacts
      (id, tenant_id, first_name, last_name, primary_phone_e164, phones, primary_email, emails,
       source, status, created_at, updated_at, imported_source, external_id, tags)
      select a, b, c, d, e, case when e is null then '{}'::text[] else array[e] end,
        g, case when g is null then '{}'::text[] else array[g] end, i, j, k, l, m, n,
        case when o is null then '{}'::text[] else array[o] end from unnest(
        ${chunk.map((c) => contactId(c.key))}::uuid[],
        ${chunk.map(() => tenantId)}::uuid[],
        ${chunk.map((c) => c.firstName)}::text[],
        ${chunk.map((c) => c.lastName)}::text[],
        ${chunk.map((c) => c.phone)}::text[],
        ${chunk.map(() => null)}::text[],
        ${chunk.map((c) => c.email)}::text[],
        ${chunk.map(() => null)}::text[],
        ${chunk.map((c) => c.source)}::text[],
        ${chunk.map((c) => (c.group === 'reactivation' ? 'inactive' : 'working'))}::text[],
        ${chunk.map((c) => ago(c.createdDaysAgo).toISOString())}::timestamptz[],
        ${chunk.map((c) => ago(c.createdDaysAgo).toISOString())}::timestamptz[],
        ${chunk.map(() => SAMPLE_BATCH)}::text[],
        ${chunk.map((c) => `sample-${c.key}`)}::text[],
        ${chunk.map((c) => (c.group === 'reactivation' ? (c.kind === 'customer' ? 'past-customer' : 'past-lead') : null))}::text[]
      ) as t(a, b, c, d, e, f, g, h, i, j, k, l, m, n, o)`;
    for (const c of chunk) track('contacts', contactId(c.key));
    count += chunk.length;
  }
  const consents = data.contacts.flatMap((c) => consentFor(c).map((x) => ({ c, ...x })));
  for (let i = 0; i < consents.length; i += BATCH) {
    const chunk = consents.slice(i, i + BATCH);
    await sql`insert into consents
      (id, tenant_id, contact_id, channel, kind, source, captured_text, wording_version, captured_at)
      select * from unnest(
        ${chunk.map((x) => id(`consent:${x.key}`))}::uuid[],
        ${chunk.map(() => tenantId)}::uuid[],
        ${chunk.map((x) => contactId(x.c.key))}::uuid[],
        ${chunk.map((x) => x.channel)}::text[],
        ${chunk.map(() => 'express_written')}::text[],
        ${chunk.map(() => 'sample_data')}::text[],
        ${chunk.map(() => 'Sample consent. Demo only.')}::text[],
        ${chunk.map(() => 'sample-v1')}::text[],
        ${chunk.map((x) => ago(Math.max(x.c.createdDaysAgo - 1, 0)).toISOString())}::timestamptz[]
      ) as t(a, b, c, d, e, f, g, h, i)`;
    for (const x of chunk) track('consents', id(`consent:${x.key}`));
    count += chunk.length;
  }

  // ---- deals
  const dealId = (key: string) => id(`deal:${key}`);
  const dealRows: {
    key: string;
    contactKey: string;
    title: string;
    value: number;
    stage: string;
    service: string;
    source: string;
    created: Date;
    won: Date | null;
    lost: Date | null;
  }[] = [];
  const contactByKey = new Map(data.contacts.map((c) => [c.key, c]));
  for (const l of data.leads)
    if (l.dealKey)
      dealRows.push({
        key: l.dealKey,
        contactKey: l.contactKey,
        title: `${l.service} - ${contactByKey.get(l.contactKey)!.lastName}`,
        value: 0,
        stage: l.stage,
        service: l.service,
        source: contactByKey.get(l.contactKey)!.source,
        created: ago(l.daysAgo),
        won: null,
        lost: null
      });
  for (const q of data.quotes)
    dealRows.push({
      key: q.dealKey,
      contactKey: q.contactKey,
      title: `${q.service} - ${contactByKey.get(q.contactKey)!.lastName}`,
      value: q.valueCents,
      stage: q.stage,
      service: q.service,
      source: contactByKey.get(q.contactKey)!.source,
      created: ago(q.sentDaysAgo + 5),
      won: q.state === 'won' ? ago(Math.max(q.sentDaysAgo - 8, 1)) : null,
      lost: q.state === 'lost' ? ago(Math.max(q.sentDaysAgo - 10, 1)) : null
    });
  for (const j of data.jobs)
    dealRows.push({
      key: j.dealKey,
      contactKey: j.contactKey,
      title: `${j.service} - ${contactByKey.get(j.contactKey)!.lastName}`,
      value: j.valueCents,
      stage: 'Won',
      service: j.service,
      source: contactByKey.get(j.contactKey)!.source,
      created: ago(j.completedDaysAgo + 45),
      won: ago(j.completedDaysAgo + 20),
      lost: null
    });
  for (const [i, d] of dealRows.entries()) {
    await sql`insert into deals
      (id, tenant_id, pipeline_id, stage_id, title, value_cents, service_type, source, position,
       won_at, lost_at, lost_reason, created_at, updated_at, imported_source, external_id)
      values (${dealId(d.key)}, ${tenantId}, ${pipeline!.id}, ${stageId.get(d.stage)!}, ${d.title},
        ${d.value}, ${d.service}, ${d.source}, ${`z${String(i).padStart(5, '0')}`},
        ${d.won?.toISOString() ?? null}, ${d.lost?.toISOString() ?? null},
        ${d.lost ? 'Chose another contractor' : null}, ${d.created.toISOString()},
        ${d.created.toISOString()}, ${SAMPLE_BATCH}, ${`sample-${d.key}`})`;
    track('deals', dealId(d.key));
    const linkId = id(`link:${d.key}`);
    await sql`insert into deal_contacts (tenant_id, deal_id, contact_id, role)
      values (${tenantId}, ${dealId(d.key)}, ${contactId(d.contactKey)}, 'homeowner')`;
    track('deal_contacts', linkId, { dealId: dealId(d.key), contactId: contactId(d.contactKey) });
    count += 3;
  }

  // ---- calls: 40 inbound, 9 missed
  const vars = (c: SampleContact, service: string) => ({
    firstName: c.firstName,
    businessName: nameFor(variant),
    serviceName: service.toLowerCase()
  });
  for (const call of data.calls) {
    const started = ago(call.daysAgo, call.hour);
    const outcome = call.missed ? (call.key.endsWith('1') ? 'no_answer' : 'voicemail') : 'booked';
    const person = contactByKey.get(call.contactKey)!;
    await sql`insert into calls
      (id, tenant_id, contact_id, provider, provider_call_id, direction, started_at, ended_at,
       duration_s, outcome, sentiment, summary, created_at)
      values (${id(`call:${call.key}`)}, ${tenantId}, ${contactId(call.contactKey)}, 'fake',
        ${`sample-${slug}-${call.key}`}, 'inbound', ${started.toISOString()},
        ${new Date(started.getTime() + (call.missed ? 0 : 150_000)).toISOString()},
        ${call.missed ? 0 : 150}, ${outcome}, 'neutral',
        ${call.missed ? 'Sample missed call.' : `Sample call: ${person.firstName} asked about a remodel and was offered a consultation.`},
        ${started.toISOString()})`;
    track('calls', id(`call:${call.key}`));
    count++;
  }

  // ---- drafted texts: queued, never sent, no provider id
  for (const draft of data.drafts) {
    const person = contactByKey.get(draft.contactKey)!;
    const lead = data.leads.find((l) => l.contactKey === draft.contactKey);
    const body = renderTemplate(
      draft.kind === 'speed_to_lead' ? SPEED_TO_LEAD_TEXT : MISSED_CALL_TEXT,
      vars(person, lead?.service ?? 'remodel')
    );
    const at = ago(draft.daysAgo, 12);
    await sql`insert into messages
      (id, tenant_id, contact_id, channel, direction, actor_type, from_address, to_address, body,
       status, created_at)
      values (${id(`message:${draft.key}`)}, ${tenantId}, ${contactId(draft.contactKey)}, 'sms',
        'outbound', 'automation', ${BUSINESS_PHONE}, ${person.phone!}, ${body}, 'queued',
        ${at.toISOString()})`;
    track('messages', id(`message:${draft.key}`));
    count++;
  }

  // ---- D09: the public consultation service for the sample booking page. Sample hours, no Sunday.
  await sql`insert into resources (id, tenant_id, kind, name)
    values (${id('resource:calendar')}, ${tenantId}, 'calendar', 'Sample calendar')`;
  track('resources', id('resource:calendar'));
  await sql`insert into services
    (id, tenant_id, slug, name, description, duration_minutes, min_notice_minutes, slot_step_minutes, public, intake_questions)
    values (${id('service:design-consultation')}, ${tenantId}, 'design-consultation',
      'In-home design consultation', 'Sample service. We visit, listen and talk through your project.',
      90, 60, 30, true,
      (${JSON.stringify([{ id: 'project', label: 'What are you planning?', type: 'short_text', required: true }])}::text)::jsonb)`;
  track('services', id('service:design-consultation'));
  // service_resources has no id of its own: it goes with its service when the batch is removed.
  await sql`insert into service_resources (tenant_id, service_id, resource_id)
    values (${tenantId}, ${id('service:design-consultation')}, ${id('resource:calendar')})`;
  // 1 = Monday ... 7 = Sunday. Mon to Fri 7am to 5pm, Saturday 8am to noon, Sunday closed.
  for (const [weekday, from, to] of [
    [1, '07:00', '17:00'],
    [2, '07:00', '17:00'],
    [3, '07:00', '17:00'],
    [4, '07:00', '17:00'],
    [5, '07:00', '17:00'],
    [6, '08:00', '12:00']
  ] as const) {
    await sql`insert into availability_rules (id, tenant_id, resource_id, weekday, start_time, end_time)
      values (${id(`availability:${weekday}`)}, ${tenantId}, ${id('resource:calendar')}, ${weekday}, ${from}, ${to})`;
    track('availability_rules', id(`availability:${weekday}`));
  }

  // ---- tasks and consultation appointments
  for (const t of data.tasks) {
    await sql`insert into tasks (id, tenant_id, title, contact_id, due_at, priority)
      values (${id(`task:${t.key}`)}, ${tenantId}, ${t.title}, ${contactId(t.contactKey)},
        ${ahead(t.dueInDays).toISOString()}, 'normal')`;
    track('tasks', id(`task:${t.key}`));
    count++;
  }
  for (const [i, l] of data.leads.filter((x) => x.stage === 'Consultation booked').entries()) {
    const start = ahead(1 + (i % 6));
    start.setUTCHours(15 + (i % 3), 0, 0, 0);
    await sql`insert into appointments (id, tenant_id, contact_id, starts_at, ends_at, status, booked_by, notes)
      values (${id(`appointment:${l.key}`)}, ${tenantId}, ${contactId(l.contactKey)},
        ${start.toISOString()}, ${new Date(start.getTime() + 90 * 60_000).toISOString()},
        'scheduled', 'alex', 'In-home design consultation (sample)')`;
    track('appointments', id(`appointment:${l.key}`));
    count++;
  }

  // ---- recipes. Off in the before tenant. The reactivation recipe is never switched on.
  const recipes = [
    ['speed_to_lead', 'Speed to lead', after, [{ delayMinutes: 0, body: SPEED_TO_LEAD_TEXT }]],
    [
      'missed_call_textback',
      'Missed-call text-back',
      after,
      [{ delayMinutes: 0, body: MISSED_CALL_TEXT }]
    ],
    ['quote_followup', 'Quote follow-up', after, REMODEL_FOLLOWUP_STEPS],
    ['reactivation', 'Reactivation', false, [{ delayMinutes: 0, body: REACTIVATION_TEXT }]]
  ] as const;
  const automationIds = new Map<string, string>();
  for (const [key, name, enabled, steps] of recipes) {
    const [row] = await sql`select id from automations
      where tenant_id = ${tenantId} and kind = 'template' and template_key = ${key}`;
    let automationId = row?.id as string | undefined;
    if (!automationId) {
      automationId = id(`automation:${key}`);
      await sql`insert into automations (id, tenant_id, kind, template_key, name, enabled)
        values (${automationId}, ${tenantId}, 'template', ${key}, ${name}, ${enabled})`;
      track('automations', automationId);
      count++;
      for (const [i, step] of steps.entries()) {
        const stepId = id(`step:${key}:${i}`);
        await sql`insert into automation_steps (id, tenant_id, automation_id, position, channel, delay_minutes, body)
          values (${stepId}, ${tenantId}, ${automationId}, ${i + 1}, 'sms', ${step.delayMinutes}, ${step.body})`;
        track('automation_steps', stepId);
        count++;
      }
    }
    automationIds.set(key, automationId);
  }

  // ---- follow-up runs for the open quotes. No queued job, so nothing can go out.
  for (const run of data.followUpRuns) {
    const q = data.quotes.find((x) => x.key === run.quoteKey)!;
    const sentAt = ago(q.sentDaysAgo);
    await sql`insert into automation_runs
      (id, tenant_id, automation_id, contact_id, deal_id, current_step, status, stop_reason, next_run_at, created_at)
      values (${id(`run:${run.key}`)}, ${tenantId}, ${automationIds.get('quote_followup')!},
        ${contactId(q.contactKey)}, ${dealId(q.dealKey)}, ${run.currentStep}, ${run.status},
        ${run.status === 'stopped_reply' ? 'reply' : null},
        ${run.nextInDays == null ? null : ahead(run.nextInDays).toISOString()}, ${sentAt.toISOString()})`;
    track('automation_runs', id(`run:${run.key}`));
    count++;
  }

  // ---- review requests: one per completed job, queued, with no star filter
  for (const r of data.reviewRequests) {
    const job = data.jobs.find((j) => j.key === r.jobKey)!;
    const token = createHash('sha256').update(`${SAMPLE_BATCH}:${r.key}`).digest('hex');
    await sql`insert into review_requests
      (id, tenant_id, contact_id, channel, status, requested_at, source, source_ref, send_after, link_token_hash)
      values (${id(`review:${r.key}`)}, ${tenantId}, ${contactId(r.contactKey)}, 'sms', 'queued',
        ${ago(job.completedDaysAgo).toISOString()}, 'job', ${dealId(job.dealKey)},
        ${ahead(1).toISOString()}, ${token})`;
    track('review_requests', id(`review:${r.key}`));
    count++;
  }

  // ---- Hannah W.'s full timeline for the contact history tab
  const hannah = contactId('hero-hannah');
  const timeline: [number, string, string][] = [
    [30, 'system', 'Web form lead arrived (sample)'],
    [30, 'sms', 'Reply drafted for the new lead (not sent)'],
    [29, 'appointment', 'Design consultation booked (sample)'],
    [27, 'stage_change', 'Moved to Proposal sent'],
    [25, 'sms', 'Quote follow-up step 1 (sample)'],
    [20, 'sms', 'Quote follow-up step 2 (sample)'],
    [12, 'stage_change', 'Moved to Contract signed'],
    [8, 'stage_change', 'Moved to Build scheduled']
  ];
  for (const [i, [daysAgo, type, summary]] of timeline.entries()) {
    const at = ago(daysAgo);
    await sql`insert into activities (id, tenant_id, contact_id, type, summary, actor_type, occurred_at)
      values (${id(`activity:hannah:${i}`)}, ${tenantId}, ${hannah}, ${type}, ${summary}, 'system', ${at.toISOString()})`;
    track('activities', id(`activity:hannah:${i}`));
    count++;
  }

  for (let i = 0; i < ledger.length; i += 500) {
    const chunk = ledger.slice(i, i + 500);
    await sql`insert into demo_seed_records (tenant_id, table_name, record_id, seed_batch, before)
      select a, b, c, d, e::jsonb from unnest(
        ${chunk.map(() => tenantId)}::uuid[],
        ${chunk.map((l) => l.table)}::text[],
        ${chunk.map((l) => l.recordId)}::uuid[],
        ${chunk.map(() => SAMPLE_BATCH)}::text[],
        ${chunk.map((l) => (l.before == null ? null : JSON.stringify(l.before)))}::text[]
      ) as t(a, b, c, d, e)
      on conflict do nothing`;
  }
  void ymd;
  return count;
}

const CHILD_FIRST = [
  'review_requests',
  'automation_runs',
  'automation_steps',
  'automations',
  'activities',
  'tasks',
  'messages',
  'appointments',
  'availability_rules',
  'services',
  'resources',
  'calls',
  'consents',
  'deal_contacts',
  'deals',
  'contacts'
] as const;

/** Deletes exactly the rows this batch recorded for the tenant. Dry run unless `apply`. */
export async function removeSampleRemodeling(
  sql: Sql,
  opts: { slug?: string; variant?: DemoVariant; apply?: boolean } = {}
): Promise<RemoveResult> {
  const slug = opts.slug ?? slugFor(opts.variant ?? 'after');
  const [tenant] = await sql`select id from tenants where slug = ${slug}`;
  if (!tenant) return { slug, status: 'skipped_missing', rows: 0 };
  const tenantId = tenant.id as string;
  const records = await sql`select table_name, record_id, before from demo_seed_records
    where tenant_id = ${tenantId} and seed_batch = ${SAMPLE_BATCH}`;
  if (records.length === 0) return { slug, status: 'not_seeded', rows: 0 };
  const rows = records.filter((r) => !String(r.table_name).startsWith('__')).length;
  if (!opts.apply) return { slug, status: 'planned', rows };
  await sql.begin(async (raw) => {
    const tx = raw as unknown as Sql;
    await tx`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.role', 'admin', true),
      set_config('app.read_only', 'off', true)`;
    for (const table of CHILD_FIRST) {
      const mine = records.filter((r) => r.table_name === table);
      if (mine.length === 0) continue;
      if (table === 'deal_contacts') {
        for (const row of mine) {
          const before = (typeof row.before === 'string' ? JSON.parse(row.before) : row.before) as {
            dealId: string;
            contactId: string;
          };
          await tx`delete from deal_contacts where tenant_id = ${tenantId}
            and deal_id = ${before.dealId} and contact_id = ${before.contactId}`;
        }
        continue;
      }
      const ids = mine.map((r) => r.record_id as string);
      if (table === 'services')
        await tx`delete from service_resources where tenant_id = ${tenantId} and service_id = any(${ids}::uuid[])`;
      for (let i = 0; i < ids.length; i += 500)
        await tx.unsafe(`delete from "${table}" where tenant_id = $1 and id = any($2::uuid[])`, [
          tenantId,
          ids.slice(i, i + 500)
        ]);
    }
    await tx`delete from demo_seed_records where tenant_id = ${tenantId} and seed_batch = ${SAMPLE_BATCH}`;
  });
  return { slug, status: 'removed', rows };
}

/**
 * The entry point the CLIs use. Checks the environment and the database URL first, so a production
 * URL is refused before any connection is opened.
 */
export async function guardedSeed(
  env: Record<string, string | undefined>,
  args: { apply?: boolean; variant?: DemoVariant | 'both'; remove?: boolean; now?: Date }
): Promise<(SeedResult | RemoveResult)[]> {
  const url = env.DATABASE_URL_SEED;
  if (!url) throw new Error('DATABASE_URL_SEED is not set');
  assertSafeSeedTarget(url, env);
  const sql = postgres(url, { max: 1 });
  try {
    const variants: DemoVariant[] =
      args.variant === 'both' || !args.variant ? ['after', 'before'] : [args.variant];
    const out: (SeedResult | RemoveResult)[] = [];
    for (const variant of args.remove ? variants.toReversed() : variants)
      out.push(
        args.remove
          ? await removeSampleRemodeling(sql, { variant, apply: args.apply })
          : await seedSampleRemodeling(sql, { variant, apply: args.apply, now: args.now })
      );
    return out;
  } finally {
    await sql.end();
  }
}
