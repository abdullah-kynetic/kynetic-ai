import type postgres from 'postgres';
import { syntheticPhone } from '../db/seed/demo';

// SPEC-7-10 section 12 and A2: synthetic load-test clients. Every value comes from the seed and the index,
// so the same seed gives the same rows. Names are fictional, emails use the reserved example.test domain,
// phones are in the reserved 555-0100 to 555-0199 range, and the voice provider is the fake adapter. The
// slug starts loadtest- and the name ends "(synthetic)", which is what the synthetic delete path checks.
//
// `sql` must bypass row security (a superuser or BYPASSRLS role on staging or a local database), the same
// as the demo seed. Nothing here runs against production: the CLI checks the guard first.

type Sql = postgres.Sql;

export const SCALE_SLUG_PREFIX = 'loadtest-';
export const SCALE_NAME_SUFFIX = ' (synthetic)';
export const SCALE_MAX_TENANTS = 200;
export const SCALE_MAX_CONTACTS = 100;
/** The only provider values a synthetic client may carry. */
export const SCALE_FAKE_PROVIDERS = ['fake', 'stub'] as const;
/**
 * Provider names that are the platform's own, not an outside service: the lead webhook signing secret, and
 * the Manual payment connection every client has (record only, no processor).
 */
export const SCALE_INTERNAL_PROVIDERS = ['lead_webhook', 'manual'] as const;

const FIRST = ['Avery', 'Blake', 'Casey', 'Devon', 'Emery', 'Finley', 'Harper', 'Jordan'] as const;
const LAST = ['Testwood', 'Sampleton', 'Fakely', 'Mockford', 'Placeholt', 'Dummer'] as const;
const STAGES = [
  ['New', 5, false, false],
  ['Contacted', 15, false, false],
  ['Quoted', 70, false, false],
  ['Won', 100, true, false],
  ['Lost', 0, false, true]
] as const;

export type ScaleSeedOptions = {
  tenants: number;
  contactsPerTenant?: number;
  seed?: number;
  /** Fixed time base so a reseed writes the same timestamps. */
  anchor?: Date;
};

export type ScaleTenant = { id: string; slug: string; name: string };

export function scaleSlug(index: number): string {
  return `${SCALE_SLUG_PREFIX}${String(index + 1).padStart(3, '0')}`;
}

export function scaleName(index: number): string {
  return `Load test ${String(index + 1).padStart(3, '0')}${SCALE_NAME_SUFFIX}`;
}

/** Same PRNG as the demo seed, so a reseed produces the same data. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bounded(value: number | undefined, fallback: number, max: number, label: string): number {
  const n = value ?? fallback;
  if (!Number.isInteger(n) || n < 0 || n > max)
    throw new Error(`${label} must be a whole number from 0 to ${max}`);
  return n;
}

/**
 * Creates the synthetic clients that do not exist yet, by slug. A client that already exists is left as
 * it is, so a second run with the same options changes nothing.
 */
export async function seedScaleTenants(
  sql: Sql,
  opts: ScaleSeedOptions
): Promise<{ tenants: ScaleTenant[]; created: number }> {
  const count = bounded(opts.tenants, 0, SCALE_MAX_TENANTS, 'tenants');
  const contacts = bounded(opts.contactsPerTenant, 20, SCALE_MAX_CONTACTS, 'contactsPerTenant');
  const seed = opts.seed ?? 7010;
  const anchor = opts.anchor ?? new Date('2026-12-01T12:00:00Z');
  const tenants: ScaleTenant[] = [];
  let created = 0;
  for (let i = 0; i < count; i++) {
    const slug = scaleSlug(i);
    const name = scaleName(i);
    const [existing] = await sql`select id from tenants where slug = ${slug}`;
    if (existing) {
      tenants.push({ id: existing.id as string, slug, name });
      continue;
    }
    const id = await sql.begin((tx) =>
      seedOne(tx as unknown as Sql, { slug, name, contacts, seed: seed + i, anchor })
    );
    tenants.push({ id, slug, name });
    created++;
  }
  return { tenants, created };
}

async function seedOne(
  sql: Sql,
  spec: { slug: string; name: string; contacts: number; seed: number; anchor: Date }
): Promise<string> {
  const rand = rng(spec.seed);
  const at = (minutesBefore: number) => new Date(spec.anchor.getTime() - minutesBefore * 60_000);
  const [tenant] =
    await sql`insert into tenants (slug, name, status, plan, timezone, created_at, updated_at)
    values (${spec.slug}, ${spec.name}, 'active', 'value', 'America/Chicago', ${at(60 * 24 * 30)}, ${at(60 * 24 * 30)})
    returning id`;
  const t = tenant!.id as string;
  for (const key of ['platform', 'alex_core'])
    await sql`insert into tenant_modules (tenant_id, module_key, enabled, level) values (${t}, ${key}, true, '')`;
  await sql`insert into alex_configs (tenant_id, provider, paused) values (${t}, 'fake', true)`;
  const [pipeline] =
    await sql`insert into pipelines (tenant_id, name, is_default) values (${t}, 'Sales', true) returning id`;
  const stageIds: string[] = [];
  for (const [i, [stageName, probability, isWon, isLost]] of STAGES.entries()) {
    const [s] =
      await sql`insert into pipeline_stages (tenant_id, pipeline_id, name, position, probability, is_won, is_lost)
      values (${t}, ${pipeline!.id}, ${stageName}, ${i}, ${probability}, ${isWon}, ${isLost}) returning id`;
    stageIds.push(s!.id as string);
  }
  for (let i = 0; i < spec.contacts; i++) {
    const first = FIRST[Math.floor(rand() * FIRST.length)]!;
    const last = LAST[Math.floor(rand() * LAST.length)]!;
    const stageIdx = Math.floor(rand() * STAGES.length);
    const created = at(60 * 24 * 20 - i * 37);
    const phone = syntheticPhone('512', i);
    const email = `${first}.${last}.${i}.${spec.slug}@example.test`.toLowerCase();
    const [contact] =
      await sql`insert into contacts (tenant_id, first_name, last_name, primary_phone_e164, primary_email, phones, emails, source, status, created_at, updated_at)
      values (${t}, ${first}, ${last}, ${phone}, ${email}, ${[phone]}, ${[email]}, 'load_test',
        ${STAGES[stageIdx]![3] ? 'lost' : STAGES[stageIdx]![2] ? 'won' : 'working'}, ${created}, ${created})
      returning id`;
    const [deal] =
      await sql`insert into deals (tenant_id, pipeline_id, stage_id, title, value_cents, service_type, source, position, created_at, updated_at)
      values (${t}, ${pipeline!.id}, ${stageIds[stageIdx]!}, ${`Load test job ${i + 1}`}, ${(Math.floor(rand() * 20) + 4) * 100_000},
        'Synthetic job', 'load_test', ${`a${String(i).padStart(3, '0')}`}, ${created}, ${created})
      returning id`;
    await sql`insert into deal_contacts (tenant_id, deal_id, contact_id, role) values (${t}, ${deal!.id}, ${contact!.id}, 'homeowner')`;
  }
  return t;
}

/** The synthetic clients that exist now, oldest slug first. */
export async function listScaleTenants(sql: Sql): Promise<ScaleTenant[]> {
  const rows = await sql`select id, slug, name from tenants
    where slug like ${`${SCALE_SLUG_PREFIX}%`} and name like ${`%${SCALE_NAME_SUFFIX}`} order by slug`;
  return rows.map((r) => ({ id: r.id as string, slug: r.slug as string, name: r.name as string }));
}

/**
 * A3: counts, for the given clients, rows in any client table whose `provider` column holds something
 * other than a fake or stub adapter, and outbound messages or calls of any kind. A clean run gives zero.
 */
export async function scaleProviderAudit(
  sql: Sql,
  tenantIds: readonly string[]
): Promise<{ realProviderRows: number; outboundRows: number; byTable: Record<string, number> }> {
  const byTable: Record<string, number> = {};
  if (tenantIds.length === 0) return { realProviderRows: 0, outboundRows: 0, byTable };
  const tables = await sql`select c.table_name from information_schema.columns c
    join information_schema.columns t on t.table_schema = c.table_schema and t.table_name = c.table_name
      and t.column_name = 'tenant_id'
    join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name
      and x.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'provider' order by c.table_name`;
  let realProviderRows = 0;
  for (const { table_name: table } of tables) {
    const [row] = await sql`select count(*)::int as n from ${sql(table as string)}
      where tenant_id = any(${tenantIds as string[]}::uuid[]) and provider is not null
        and provider <> all(${[...SCALE_FAKE_PROVIDERS, ...SCALE_INTERNAL_PROVIDERS]}::text[])`;
    const n = Number(row!.n);
    if (n > 0) byTable[table as string] = n;
    realProviderRows += n;
  }
  const [out] = await sql`select
      (select count(*) from messages where tenant_id = any(${tenantIds as string[]}::uuid[]) and direction = 'outbound')
    + (select count(*) from calls where tenant_id = any(${tenantIds as string[]}::uuid[]) and direction = 'outbound') as n`;
  return { realProviderRows, outboundRows: Number(out!.n), byTable };
}
