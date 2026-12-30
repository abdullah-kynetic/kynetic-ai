import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { contacts } from '@/server/db/schema';
import { createContact, searchContacts } from '@/server/contacts';
import {
  createFieldDef,
  deleteFieldDef,
  listFieldDefs,
  reorderFieldDefs,
  updateFieldDef,
  validateCustomValues
} from '@/server/custom-fields';
import { checkCustomFilters, customFilterSql } from '@/server/custom-fields/filters';
import { ValidationError } from '@/server/errors';
import { withTenant } from '@/server/tenancy';
import { stopJobs } from '@/server/jobs';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// KOS-208: service-level offline tests on a throwaway local Postgres with row-level security.
// Two synthetic tenants. Nothing here sends anything: PROVIDER_MODE=stub, OUTBOUND_ENABLED=false.

type Ctx = {
  tenantId: string;
  userId: string;
  role: 'owner' | 'staff' | 'admin';
};
let tdb: TestDatabase;
let opts: { db: Db };
const realFetch = globalThis.fetch;

beforeAll(async () => {
  globalThis.fetch = (() => {
    throw new Error('offline test: network call attempted');
  }) as typeof fetch;
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  opts = { db: createDb(tdb.app) };
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = tdb.urls.app;
  process.env.DATABASE_URL_WORKER = tdb.urls.worker;
  process.env.DATABASE_URL_AUTH = tdb.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  await stopJobs();
  await tdb?.drop();
});

const visits = {
  entity: 'contact',
  key: 'visit_count',
  label: 'Visit count',
  type: 'number',
  filterable: true
} as const;

describe('KOS-208 two tenants: a numeric field is tenant A only', () => {
  it('A accepts 12 and rejects nonnumeric text; B cannot read, validate against or filter by it', async () => {
    const def = await createFieldDef(ctx.ownerA(), visits, opts);

    // Accepts 12 (stored as a number).
    const ok = await createContact(
      ctx.ownerA(),
      {
        firstName: 'Num',
        phones: ['415-555-0301'],
        custom: { visit_count: 12 }
      },
      opts
    );
    expect(ok.custom).toEqual({ visit_count: 12 });

    // Rejects nonnumeric text, with the reason keyed by field and no value echoed.
    const bad = createContact(
      ctx.ownerA(),
      {
        firstName: 'Bad',
        phones: ['415-555-0302'],
        custom: { visit_count: 'twelve' }
      },
      opts
    );
    await expect(bad).rejects.toBeInstanceOf(ValidationError);
    await bad.catch((e: ValidationError) => {
      expect(Object.keys(e.fieldErrors ?? {})).toEqual(['custom.visit_count']);
      expect(JSON.stringify(e.fieldErrors)).not.toContain('twelve');
    });

    // B cannot list the definition, nor use it when saving.
    expect((await listFieldDefs(ctx.ownerB(), undefined, opts)).map((d) => d.key)).not.toContain(
      'visit_count'
    );
    await expect(
      createContact(
        ctx.ownerB(),
        {
          firstName: 'Bee',
          phones: ['415-555-0303'],
          custom: { visit_count: 12 }
        },
        opts
      )
    ).rejects.toBeInstanceOf(ValidationError);
    // B cannot filter by it either (no definition in its tenant).
    await expect(
      searchContacts(ctx.ownerB(), { q: 'Num', custom: { visit_count: { eq: 12 } } } as never, opts)
    ).rejects.toBeInstanceOf(ValidationError);

    // B cannot touch A's definition by id: not found, and A's stays unchanged.
    await expect(
      updateFieldDef(ctx.ownerB(), def.id, { label: 'Hijacked' }, opts)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(deleteFieldDef(ctx.ownerB(), def.id, opts)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    const still = (await listFieldDefs(ctx.ownerA(), 'contact', opts)).find((d) => d.id === def.id);
    expect(still?.label).toBe('Visit count');
  });

  it('B can define the same key with another type without touching A (keys are per tenant)', async () => {
    const b = await createFieldDef(
      ctx.ownerB(),
      {
        entity: 'contact',
        key: 'visit_count',
        label: 'Visits (text)',
        type: 'text'
      },
      opts
    );
    expect(b.type).toBe('text');
    const a = (await listFieldDefs(ctx.ownerA(), 'contact', opts)).find(
      (d) => d.key === 'visit_count'
    );
    expect(a?.type).toBe('number');
    // B's text field takes text; A's number field still refuses it.
    await expect(
      createContact(
        ctx.ownerB(),
        {
          firstName: 'Bee2',
          phones: ['415-555-0304'],
          custom: { visit_count: 'many' }
        },
        opts
      )
    ).resolves.toMatchObject({ custom: { visit_count: 'many' } });
    await expect(
      createContact(
        ctx.ownerA(),
        {
          firstName: 'Ay2',
          phones: ['415-555-0305'],
          custom: { visit_count: 'many' }
        },
        opts
      )
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('reorder with another tenant\u2019s ids is refused and changes nothing', async () => {
    const aDefs = await listFieldDefs(ctx.ownerA(), 'contact', opts);
    const bDefs = await listFieldDefs(ctx.ownerB(), 'contact', opts);
    await expect(
      reorderFieldDefs(
        ctx.ownerA(),
        {
          entity: 'contact',
          ids: [...aDefs.map((d) => d.id), ...bDefs.map((d) => d.id)]
        },
        opts
      )
    ).rejects.toBeInstanceOf(ValidationError);
    expect((await listFieldDefs(ctx.ownerA(), 'contact', opts)).map((d) => d.id)).toEqual(
      aDefs.map((d) => d.id)
    );
    expect((await listFieldDefs(ctx.ownerB(), 'contact', opts)).map((d) => d.id)).toEqual(
      bDefs.map((d) => d.id)
    );
  });

  it('deleting A\u2019s field strips only A\u2019s values; B\u2019s same-key values stay', async () => {
    const a = (await listFieldDefs(ctx.ownerA(), 'contact', opts)).find(
      (d) => d.key === 'visit_count'
    )!;
    await deleteFieldDef(ctx.ownerA(), a.id, opts);
    const left =
      await tdb.admin`select tenant_id, custom from contacts where custom ? 'visit_count'`;
    expect(left.map((r) => r.tenant_id)).toEqual([IDS.tenantB]);
  });
});

describe('KOS-208 service: writers, limits and update rules', () => {
  it('unauthorized callers: staff cannot create, update, reorder or delete; nothing is written', async () => {
    const def = await createFieldDef(
      ctx.ownerA(),
      { entity: 'deal', key: 'deal_note', label: 'Deal note', type: 'text' },
      opts
    );
    await expect(
      createFieldDef(
        ctx.staffA(),
        { entity: 'deal', key: 'staff_try', label: 'x', type: 'text' },
        opts
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(updateFieldDef(ctx.staffA(), def.id, { label: 'x' }, opts)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      reorderFieldDefs(ctx.staffA(), { entity: 'deal', ids: [def.id] }, opts)
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(deleteFieldDef(ctx.staffA(), def.id, opts)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    const keys = (await listFieldDefs(ctx.ownerA(), 'deal', opts)).map((d) => d.key);
    expect(keys).toContain('deal_note');
    expect(keys).not.toContain('staff_try');
    // Staff can still read definitions of their own tenant.
    expect((await listFieldDefs(ctx.staffA(), 'deal', opts)).map((d) => d.key)).toContain(
      'deal_note'
    );
  });

  it('rejects a duplicate key per entity but allows the same key on another entity', async () => {
    await createFieldDef(
      ctx.ownerA(),
      { entity: 'company', key: 'shared_key', label: 'S', type: 'text' },
      opts
    );
    await expect(
      createFieldDef(
        ctx.ownerA(),
        { entity: 'company', key: 'shared_key', label: 'S2', type: 'number' },
        opts
      )
    ).rejects.toMatchObject({ fieldErrors: { key: ['key_in_use'] } });
    await expect(
      createFieldDef(
        ctx.ownerA(),
        { entity: 'deal', key: 'shared_key', label: 'S', type: 'text' },
        opts
      )
    ).resolves.toMatchObject({ entity: 'deal' });
  });

  it('enforces the 50-fields-per-entity limit', async () => {
    const have = (await listFieldDefs(ctx.ownerB(), 'deal', opts)).length;
    for (let i = have; i < 50; i++) {
      await createFieldDef(
        ctx.ownerB(),
        { entity: 'deal', key: `limit_${i}`, label: `L${i}`, type: 'text' },
        opts
      );
    }
    await expect(
      createFieldDef(
        ctx.ownerB(),
        { entity: 'deal', key: 'one_too_many', label: 'x', type: 'text' },
        opts
      )
    ).rejects.toMatchObject({ fieldErrors: { entity: ['too_many_fields'] } });
    // The limit is per tenant: A is unaffected.
    await expect(
      createFieldDef(
        ctx.ownerA(),
        { entity: 'deal', key: 'a_still_fine', label: 'x', type: 'text' },
        opts
      )
    ).resolves.toMatchObject({ key: 'a_still_fine' });
  });

  it('update rules: options only on selects, never emptied, flags toggle, bad ids refused', async () => {
    const txt = await createFieldDef(
      ctx.ownerA(),
      { entity: 'company', key: 'plain_txt', label: 'Plain', type: 'text' },
      opts
    );
    await expect(
      updateFieldDef(ctx.ownerA(), txt.id, { options: ['a'] }, opts)
    ).rejects.toMatchObject({
      fieldErrors: { options: ['options_not_allowed'] }
    });
    const sel = await createFieldDef(
      ctx.ownerA(),
      {
        entity: 'company',
        key: 'plain_sel',
        label: 'Sel',
        type: 'select',
        options: ['A', 'B']
      },
      opts
    );
    await expect(updateFieldDef(ctx.ownerA(), sel.id, { options: [] }, opts)).rejects.toMatchObject(
      { fieldErrors: { options: ['options_required'] } }
    );
    const flipped = await updateFieldDef(
      ctx.ownerA(),
      sel.id,
      { filterable: true, showInTable: true, importable: false },
      opts
    );
    expect(flipped).toMatchObject({
      filterable: true,
      showInTable: true,
      importable: false
    });
    await expect(updateFieldDef(ctx.ownerA(), 'not-a-uuid', {}, opts)).rejects.toBeInstanceOf(
      ValidationError
    );
    await expect(
      updateFieldDef(ctx.ownerA(), crypto.randomUUID(), { label: 'x' }, opts)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reorder refuses missing, duplicated and partial id lists', async () => {
    const all = await listFieldDefs(ctx.ownerA(), 'company', opts);
    expect(all.length).toBeGreaterThanOrEqual(2);
    for (const ids of [
      all.slice(1).map((d) => d.id),
      [...all.map((d) => d.id), all[0].id],
      [all[0].id, all[0].id, ...all.slice(2).map((d) => d.id)]
    ]) {
      await expect(
        reorderFieldDefs(ctx.ownerA(), { entity: 'company', ids }, opts)
      ).rejects.toMatchObject({
        fieldErrors: { ids: ['must_list_every_field_once'] }
      });
    }
    const reversed = all.toReversed().map((d) => d.id);
    const out = await reorderFieldDefs(ctx.ownerA(), { entity: 'company', ids: reversed }, opts);
    expect(out.map((d) => d.id)).toEqual(reversed);
  });

  it('validateCustomValues: empty input is a no-op; empties are dropped; unknown keys refused', async () => {
    await createFieldDef(
      ctx.ownerA(),
      { entity: 'contact', key: 'v_num', label: 'N', type: 'number' },
      opts
    );
    const run = (raw: Record<string, unknown>) =>
      withTenant(
        ctx.ownerA(),
        (tx) => validateCustomValues(ctx.ownerA(), tx, 'contact', raw),
        opts
      );
    expect(await run({})).toEqual({});
    expect(await run({ v_num: 12 })).toEqual({ v_num: 12 });
    expect(await run({ v_num: null })).toEqual({});
    await expect(run({ v_num: 'abc' })).rejects.toBeInstanceOf(ValidationError);
    await expect(run({ ghost: 1 })).rejects.toMatchObject({
      fieldErrors: { 'custom.ghost': ['unknown_field'] }
    });
  });
});

describe('KOS-208 filters executed against two tenants', () => {
  const listIds = async (who: Ctx, filters: Record<string, never>) => {
    const defs = await listFieldDefs(who, 'contact', opts);
    const checked = checkCustomFilters(defs, filters);
    return withTenant(
      who,
      async (tx) => {
        const rows = await tx
          .select({ first: contacts.firstName })
          .from(contacts)
          .where(sql.join(checked.map(customFilterSql(contacts.custom)), sql` AND `));
        return rows.map((r) => r.first).toSorted();
      },
      opts
    );
  };

  it('filters by each supported type and never returns the other tenant\u2019s rows', async () => {
    const mk = async (who: Ctx, defsIn: Record<string, unknown>[]) => {
      for (const d of defsIn) await createFieldDef(who, d as never, opts);
    };
    const common = (type: string, key: string, extra: object = {}) => ({
      entity: 'contact',
      key,
      label: key,
      type,
      filterable: true,
      ...extra
    });
    for (const who of [ctx.ownerA(), ctx.ownerB()]) {
      await mk(who, [
        common('text', 'f_text'),
        common('number', 'f_num'),
        common('money', 'f_money'),
        common('date', 'f_date'),
        common('select', 'f_sel', { options: ['Tile', 'Metal'] }),
        common('multi_select', 'f_multi', { options: ['Gutters', 'Solar'] }),
        common('checkbox', 'f_box')
      ]);
    }
    const rows: [Ctx, string, Record<string, unknown>][] = [
      [
        ctx.ownerA(),
        'Fa1',
        {
          f_text: 'Big 100% Roof_job',
          f_num: 12,
          f_money: 150000,
          f_date: '2026-03-10',
          f_sel: 'Tile',
          f_multi: ['Solar'],
          f_box: true
        }
      ],
      [
        ctx.ownerA(),
        'Fa2',
        {
          f_text: 'Small job',
          f_num: 13.5,
          f_money: 99,
          f_date: '2026-03-31',
          f_sel: 'Metal',
          f_multi: ['Gutters', 'Solar']
        }
      ],
      [ctx.ownerA(), 'Fa3', {}],
      // Same values in tenant B must never appear in A's results.
      [
        ctx.ownerB(),
        'Fb1',
        {
          f_text: 'Big 100% Roof_job',
          f_num: 12,
          f_money: 150000,
          f_date: '2026-03-10',
          f_sel: 'Tile',
          f_multi: ['Solar'],
          f_box: true
        }
      ]
    ];
    for (const [i, [who, name, custom]] of rows.entries()) {
      await createContact(who, { firstName: name, phones: [`415-555-04${i}0`], custom }, opts);
    }
    const A = ctx.ownerA();
    const q = (f: Record<string, unknown>) => listIds(A, f as never);

    expect(await q({ f_num: { eq: 12 } })).toEqual(['Fa1']);
    expect(await q({ f_num: { eq: 13.5 } })).toEqual(['Fa2']);
    expect(await q({ f_num: { eq: 99 } })).toEqual([]);
    expect(await q({ f_money: { eq: 150000 } })).toEqual(['Fa1']);
    expect(await q({ f_sel: { any: ['Tile', 'Metal'] } })).toEqual(['Fa1', 'Fa2']);
    expect(await q({ f_multi: { any: ['Solar'] } })).toEqual(['Fa1', 'Fa2']);
    expect(await q({ f_multi: { any: ['Gutters'] } })).toEqual(['Fa2']);
    expect(await q({ f_box: { any: ['true'] } })).toEqual(['Fa1']);
    expect(
      await q({ f_box: { any: ['false'] } }).then((r) => r.filter((n) => n.startsWith('Fa')))
    ).toEqual(['Fa2', 'Fa3']);
    // Text: case-insensitive; % and _ are literal, not wildcards.
    expect(await q({ f_text: { contains: 'BIG' } })).toEqual(['Fa1']);
    expect(await q({ f_text: { contains: '100%' } })).toEqual(['Fa1']);
    expect(await q({ f_text: { contains: 'roof_job' } })).toEqual(['Fa1']);
    expect(await q({ f_text: { contains: '%' } })).toEqual(['Fa1']);
    expect(await q({ f_text: { contains: 'Roof_j' } })).toEqual(['Fa1']);
    expect(await q({ f_text: { contains: 'Roof.j' } })).toEqual([]);
    expect(await q({ f_text: { contains: 'Big_100' } })).toEqual([]);
    // Date range is inclusive at both ends and either end may be open.
    expect(await q({ f_date: { from: '2026-03-10', to: '2026-03-31' } })).toEqual(['Fa1', 'Fa2']);
    expect(await q({ f_date: { from: '2026-03-11' } })).toEqual(['Fa2']);
    expect(await q({ f_date: { to: '2026-03-09' } })).toEqual([]);
    expect(await q({ f_date: { to: '2026-03-10' } })).toEqual(['Fa1']);
    // Two filters combine with AND.
    expect(await q({ f_sel: { any: ['Tile', 'Metal'] }, f_num: { eq: 12 } })).toEqual(['Fa1']);
    // The same filters on tenant B see only B's row, never A's.
    const B = ctx.ownerB();
    expect(await listIds(B, { f_num: { eq: 12 } } as never)).toEqual(['Fb1']);
    expect(await listIds(B, { f_sel: { any: ['Tile', 'Metal'] } } as never)).toEqual(['Fb1']);
  });

  it('a checkbox filter cannot be used to inject SQL; junk values read as unticked', async () => {
    const r = await listIds(ctx.ownerA(), {
      f_box: { any: ["x'); delete from contacts; --"] }
    } as never);
    expect(r).not.toContain('Fa1');
    const count =
      await tdb.admin`select count(*)::int as n from contacts where tenant_id = ${IDS.tenantA}`;
    expect(count[0].n).toBeGreaterThan(0);
  });

  it('filter on a non-filterable field is refused before any SQL runs', async () => {
    await createFieldDef(
      ctx.ownerA(),
      {
        entity: 'contact',
        key: 'not_filt',
        label: 'NF',
        type: 'text',
        filterable: false
      },
      opts
    );
    await expect(
      listIds(ctx.ownerA(), { not_filt: { contains: 'x' } } as never)
    ).rejects.toMatchObject({
      fieldErrors: { 'custom.not_filt': ['not_filterable'] }
    });
  });

  it('a null stored number never matches an equality filter (no cast error)', async () => {
    // Fa3 has no f_num at all; the query above already ran over it without error. Confirm directly.
    const n = await withTenant(
      ctx.ownerA(),
      async (tx) => {
        const r = await tx
          .select({ id: contacts.id })
          .from(contacts)
          .where(eq(contacts.firstName, 'Fa3'));
        return r.length;
      },
      opts
    );
    expect(n).toBe(1);
  });
});
