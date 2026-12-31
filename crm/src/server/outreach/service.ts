import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client';
import { outreachContacts, outreachMetros, outreachOwners, outreachTouches } from '../db/schema';
import { audit } from '../audit';
import { AppError } from '../errors';
import { parseInput } from '../validation';
import type { StaffCaller } from '../admin/users';
import { inAgency } from '../agency';
import { PACIFIC_TIME_ZONE } from '../agency/pacific-time';
import { US_STATE_CODES } from '../agency/dialer-policy';
import { getEnv } from '../env';
import { mapHeaders, parseCsv, type OutreachField } from './csv';
import { DEFAULT_TOUCH_PLAN, renderMessage } from './templates';

/**
 * Outreach tracker. Records and schedules hand outreach only. Nothing in this module calls a
 * message, call or email adapter. A person does each touch and marks it done.
 */
export function requireOutreachEnabled(): void {
  if (!getEnv().OUTREACH_TRACKER_ENABLED) throw new AppError('NOT_FOUND');
}

export const BLOCKED_STATES = ['FL', 'OK'];
const TOLL_FREE = new Set(['800', '833', '844', '855', '866', '877', '888']);
const STOP_STATUSES = ['replied', 'booked', 'declined', 'do_not_contact'] as const;
const OWNER_STATUSES = ['new', 'in_sequence', ...STOP_STATUSES] as const;
export type OwnerStatus = (typeof OWNER_STATUSES)[number];

/** Returns +1XXXXXXXXXX for a US number, or null for anything else (including toll free). */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (ten.length !== 10 || ten[0] === '0' || ten[0] === '1') return null;
  if (TOLL_FREE.has(ten.slice(0, 3))) return null;
  return `+1${ten}`;
}

/** Today's date in Pacific time, as YYYY-MM-DD. */
export function pacificToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: PACIFIC_TIME_ZONE }).format(now);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The batch an owner belongs to: ranks 1 to 5 are batch 1, 6 to 10 batch 2, and so on. */
export function batchOf(rank: number | null, batchSize: number): number {
  return rank === null ? 1 : Math.ceil(rank / batchSize);
}

export type ImportRowResult = {
  line: number;
  businessName: string;
  outcome: 'added' | 'skipped';
  reason?: string;
};
export type ImportResult = {
  dryRun: boolean;
  batch: string;
  added: number;
  skipped: number;
  touches: number;
  unknownColumns: string[];
  rows: ImportRowResult[];
};

const importSchema = z.strictObject({
  csv: z.string().min(1).max(2_000_000),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dryRun: z.boolean().default(true),
  batchLabel: z.string().trim().max(80).optional()
});

type Parsed = Partial<Record<OutreachField, string>>;

export async function importOutreachCsv(
  caller: StaffCaller,
  raw: unknown,
  opts: { db?: Db } = {}
): Promise<ImportResult> {
  requireOutreachEnabled();
  const input = parseInput(importSchema, raw);
  const table = parseCsv(input.csv);
  if (table.length < 2)
    throw new AppError('VALIDATION_FAILED', {
      message: 'The file needs a header row and at least one row.'
    });
  const { index, unknown } = mapHeaders(table[0]!);
  if (index.business_name === undefined)
    throw new AppError('VALIDATION_FAILED', { message: 'The file needs a business_name column.' });
  const batch = input.batchLabel || `import-${input.startDate}`;
  const cell = (r: string[], f: OutreachField): string | undefined => {
    const i = index[f];
    const v = i === undefined ? undefined : r[i]?.trim();
    return v ? v : undefined;
  };

  return inAgency(
    caller,
    async (tx, tenantId) => {
      const result: ImportResult = {
        dryRun: input.dryRun,
        batch,
        added: 0,
        skipped: 0,
        touches: 0,
        unknownColumns: unknown,
        rows: []
      };
      const metroCache = new Map<string, { id: string }>();
      const seen = new Set<string>();
      for (let n = 1; n < table.length; n++) {
        const r = table[n]!;
        const p: Parsed = {};
        for (const f of Object.keys(index) as OutreachField[]) p[f] = cell(r, f);
        const line = n + 1;
        const businessName = p.business_name ?? '';
        const skip = (reason: string) => {
          result.skipped++;
          result.rows.push({ line, businessName, outcome: 'skipped', reason });
        };
        if (!businessName) {
          skip('no business name');
          continue;
        }
        const state = p.state?.toUpperCase();
        if (state && !(US_STATE_CODES as readonly string[]).includes(state)) {
          skip(`unknown state ${p.state}`);
          continue;
        }
        if (state && BLOCKED_STATES.includes(state)) {
          skip('Florida and Oklahoma owners are not contacted');
          continue;
        }
        const key = `${businessName.toLowerCase()}|${state ?? ''}|${(p.city ?? '').toLowerCase()}`;
        if (seen.has(key)) {
          skip('duplicate row in this file');
          continue;
        }
        seen.add(key);
        const [existing] = await tx
          .select({ id: outreachOwners.id })
          .from(outreachOwners)
          .where(
            and(
              sql`lower(btrim(${outreachOwners.businessName})) = ${businessName.toLowerCase()}`,
              sql`coalesce(upper(${outreachOwners.state}), '') = ${state ?? ''}`,
              sql`coalesce(lower(${outreachOwners.city}), '') = ${(p.city ?? '').toLowerCase()}`
            )
          )
          .limit(1);
        if (existing) {
          skip('already tracked');
          continue;
        }
        const rank = p.rank ? Number.parseInt(p.rank, 10) : null;
        if (p.rank && (!Number.isInteger(rank) || rank! < 1)) {
          skip(`rank "${p.rank}" is not a positive whole number`);
          continue;
        }
        const contacts: {
          kind: 'owner_cell' | 'business_phone' | 'email' | 'linkedin' | 'instagram';
          value: string;
        }[] = [];
        const addPhone = (kind: 'owner_cell' | 'business_phone', v?: string) => {
          if (!v) return;
          const phone = normalizePhone(v);
          if (phone) contacts.push({ kind, value: phone });
        };
        addPhone('owner_cell', p.owner_phone);
        addPhone('business_phone', p.business_phone);
        if (p.email) contacts.push({ kind: 'email', value: p.email.toLowerCase() });
        if (p.linkedin) contacts.push({ kind: 'linkedin', value: p.linkedin });
        if (p.instagram) contacts.push({ kind: 'instagram', value: p.instagram });

        result.added++;
        result.rows.push({ line, businessName, outcome: 'added' });
        const plan = DEFAULT_TOUCH_PLAN.filter((t) => {
          if (t.channel === 'call')
            return contacts.some((c) => c.kind === 'owner_cell' || c.kind === 'business_phone');
          return contacts.some((c) => c.kind === t.channel);
        });
        result.touches += plan.length;
        if (input.dryRun) continue;

        let metroId: string | null = null;
        if (p.metro) {
          let m = metroCache.get(p.metro.toLowerCase());
          if (!m) {
            const [found] = await tx
              .select({ id: outreachMetros.id })
              .from(outreachMetros)
              .where(sql`lower(${outreachMetros.name}) = ${p.metro.toLowerCase()}`)
              .limit(1);
            const row =
              found ??
              (
                await tx
                  .insert(outreachMetros)
                  .values({ tenantId, name: p.metro, state: state ?? null })
                  .returning({ id: outreachMetros.id })
              )[0]!;
            m = { id: row.id };
            metroCache.set(p.metro.toLowerCase(), m);
          }
          metroId = m.id;
        }
        const [owner] = await tx
          .insert(outreachOwners)
          .values({
            tenantId,
            metroId,
            businessName,
            ownerName: p.owner_name ?? null,
            website: p.website ?? null,
            city: p.city ?? null,
            state: state ?? null,
            rankInMetro: rank,
            mainProblem: p.main_problem ?? '',
            secondProblem: p.second_problem ?? '',
            customProjectUrl: p.custom_project_url ?? null,
            loomUrl: p.loom_url ?? null,
            source: p.source ?? 'import',
            notes: p.notes ?? '',
            importBatch: batch
          })
          .returning({ id: outreachOwners.id });
        const contactIds = new Map<string, string>();
        for (const c of contacts) {
          const [row] = await tx
            .insert(outreachContacts)
            .values({
              tenantId,
              ownerId: owner!.id,
              kind: c.kind,
              value: c.value,
              source: p.source ?? 'import'
            })
            .onConflictDoNothing()
            .returning({ id: outreachContacts.id });
          if (row) contactIds.set(c.kind, row.id);
        }
        for (const t of plan) {
          const contactId =
            t.channel === 'call'
              ? (contactIds.get('owner_cell') ?? contactIds.get('business_phone'))
              : contactIds.get(t.channel);
          await tx.insert(outreachTouches).values({
            tenantId,
            ownerId: owner!.id,
            contactId: contactId ?? null,
            seq: t.seq,
            channel: t.channel,
            dueOn: addDays(input.startDate, t.dayOffset),
            messageTemplate: t.template
          });
        }
      }
      if (!input.dryRun) {
        await audit(tx, {
          action: 'outreach.import',
          entity: 'outreach_import',
          entityId: batch,
          after: { added: result.added, skipped: result.skipped, touches: result.touches }
        });
      }
      return result;
    },
    opts
  );
}

export type TodayTouch = {
  id: string;
  seq: number;
  channel: string;
  dueOn: string;
  overdueDays: number;
  businessName: string;
  ownerName: string | null;
  metro: string | null;
  rank: number | null;
  ownerId: string;
  contactKind: string | null;
  contactValue: string | null;
  message: string;
  missing: string[];
};

/**
 * Pending touches due on or before `today`, for owners in an active batch whose sequence has not stopped.
 * Metros with active_batches = 1 show only ranks 1 to 5 (or the metro's batch size), top down.
 */
export async function listTodaysTouches(
  caller: StaffCaller,
  today: string,
  opts: { db?: Db } = {}
): Promise<TodayTouch[]> {
  requireOutreachEnabled();
  return inAgency(
    caller,
    async (tx) => {
      const rows = await tx
        .select({
          t: outreachTouches,
          o: outreachOwners,
          metroName: outreachMetros.name,
          metroRank: outreachMetros.rankOrder,
          batchSize: outreachMetros.batchSize,
          activeBatches: outreachMetros.activeBatches,
          contactKind: outreachContacts.kind,
          contactValue: outreachContacts.value
        })
        .from(outreachTouches)
        .innerJoin(outreachOwners, eq(outreachOwners.id, outreachTouches.ownerId))
        .leftJoin(outreachMetros, eq(outreachMetros.id, outreachOwners.metroId))
        .leftJoin(outreachContacts, eq(outreachContacts.id, outreachTouches.contactId))
        .where(
          and(
            eq(outreachTouches.status, 'pending'),
            lte(outreachTouches.dueOn, today),
            sql`${outreachOwners.status} not in ('replied','booked','declined','do_not_contact')`
          )
        )
        .orderBy(
          asc(sql`coalesce(${outreachMetros.rankOrder}, 9999)`),
          asc(sql`coalesce(${outreachOwners.rankInMetro}, 9999)`),
          asc(outreachTouches.dueOn),
          asc(outreachTouches.seq)
        );
      return rows
        .filter((r) => {
          if (r.activeBatches === null || r.batchSize === null) return true;
          return batchOf(r.o.rankInMetro, r.batchSize) <= r.activeBatches;
        })
        .map((r) => {
          const { text, missing } = renderMessage(r.t.messageTemplate, {
            ownerName: r.o.ownerName,
            businessName: r.o.businessName,
            mainProblem: r.o.mainProblem,
            secondProblem: r.o.secondProblem,
            customProjectUrl: r.o.customProjectUrl,
            loomUrl: r.o.loomUrl,
            source: r.o.source
          });
          return {
            id: r.t.id,
            ownerId: r.o.id,
            seq: r.t.seq,
            channel: r.t.channel,
            dueOn: r.t.dueOn,
            overdueDays: Math.round((Date.parse(today) - Date.parse(r.t.dueOn)) / 86_400_000),
            businessName: r.o.businessName,
            ownerName: r.o.ownerName,
            metro: r.metroName,
            rank: r.o.rankInMetro,
            contactKind: r.contactKind,
            contactValue: r.contactValue,
            message: text,
            missing
          };
        });
    },
    opts
  );
}

const markSchema = z.strictObject({
  touchId: z.uuid(),
  action: z.enum(['done', 'skipped']),
  outcome: z.string().trim().max(500).default('')
});

/** A person marks a touch done or skipped after doing it by hand. Nothing is sent. */
export async function markTouch(caller: StaffCaller, raw: unknown, opts: { db?: Db } = {}) {
  requireOutreachEnabled();
  const input = parseInput(markSchema, raw);
  return inAgency(
    caller,
    async (tx) => {
      const [touch] = await tx
        .update(outreachTouches)
        .set({
          status: input.action,
          doneAt: sql`now()`,
          doneBy: caller.id,
          outcome: input.outcome
        })
        .where(and(eq(outreachTouches.id, input.touchId), eq(outreachTouches.status, 'pending')))
        .returning({ id: outreachTouches.id, ownerId: outreachTouches.ownerId });
      if (!touch) throw new AppError('NOT_FOUND');
      if (input.action === 'done')
        await tx
          .update(outreachOwners)
          .set({ status: 'in_sequence', updatedAt: sql`now()` })
          .where(and(eq(outreachOwners.id, touch.ownerId), eq(outreachOwners.status, 'new')));
      await audit(tx, {
        action: `outreach.touch_${input.action}`,
        entity: 'outreach_touch',
        entityId: touch.id,
        after: { outcome: input.outcome }
      });
      return touch;
    },
    opts
  );
}

const ownerStatusSchema = z.strictObject({ ownerId: z.uuid(), status: z.enum(OWNER_STATUSES) });

/** Setting a stop status (replied, booked, declined, do not contact) cancels the owner's pending touches. */
export async function setOwnerStatus(caller: StaffCaller, raw: unknown, opts: { db?: Db } = {}) {
  requireOutreachEnabled();
  const input = parseInput(ownerStatusSchema, raw);
  return inAgency(
    caller,
    async (tx) => {
      const [owner] = await tx
        .update(outreachOwners)
        .set({ status: input.status, updatedAt: sql`now()` })
        .where(eq(outreachOwners.id, input.ownerId))
        .returning({ id: outreachOwners.id });
      if (!owner) throw new AppError('NOT_FOUND');
      let cancelled = 0;
      if ((STOP_STATUSES as readonly string[]).includes(input.status)) {
        const rows = await tx
          .update(outreachTouches)
          .set({
            status: 'skipped',
            doneAt: sql`now()`,
            doneBy: caller.id,
            outcome: `stopped: ${input.status}`
          })
          .where(and(eq(outreachTouches.ownerId, owner.id), eq(outreachTouches.status, 'pending')))
          .returning({ id: outreachTouches.id });
        cancelled = rows.length;
      }
      await audit(tx, {
        action: 'outreach.owner_status',
        entity: 'outreach_owner',
        entityId: owner.id,
        after: { status: input.status, cancelled }
      });
      return { cancelled };
    },
    opts
  );
}

const metroSchema = z.strictObject({
  metroId: z.uuid(),
  activeBatches: z.number().int().min(0).max(100)
});

/** Opens the next batch of owners in a metro (for example from batch 1 to batch 2). */
export async function setMetroActiveBatches(
  caller: StaffCaller,
  raw: unknown,
  opts: { db?: Db } = {}
) {
  requireOutreachEnabled();
  const input = parseInput(metroSchema, raw);
  return inAgency(
    caller,
    async (tx) => {
      const [m] = await tx
        .update(outreachMetros)
        .set({ activeBatches: input.activeBatches, updatedAt: sql`now()` })
        .where(eq(outreachMetros.id, input.metroId))
        .returning({ id: outreachMetros.id });
      if (!m) throw new AppError('NOT_FOUND');
      return m;
    },
    opts
  );
}

export async function listMetros(caller: StaffCaller, opts: { db?: Db } = {}) {
  requireOutreachEnabled();
  return inAgency(
    caller,
    async (tx) => {
      const metros = await tx
        .select()
        .from(outreachMetros)
        .orderBy(asc(outreachMetros.rankOrder), asc(outreachMetros.name));
      const owners = metros.length
        ? await tx
            .select({ metroId: outreachOwners.metroId, n: sql<number>`count(*)::int` })
            .from(outreachOwners)
            .where(
              inArray(
                outreachOwners.metroId,
                metros.map((m) => m.id)
              )
            )
            .groupBy(outreachOwners.metroId)
        : [];
      return metros.map((m) => ({ ...m, owners: owners.find((o) => o.metroId === m.id)?.n ?? 0 }));
    },
    opts
  );
}
