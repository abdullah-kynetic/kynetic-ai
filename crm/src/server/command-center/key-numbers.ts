import { and, gte, isNull, ne, eq, like, inArray } from 'drizzle-orm';
import { listAdminTenantOverview } from '../admin/overview';
import { defaultLifecycleStage, listClientLifecycle } from '../admin/client-lifecycle';
import type { StaffCaller } from '../admin/users';
import { AUDIT_SERVICE_SLUG } from '../agency/audit-booked';
import { inAgency } from '../agency';
import type { Db, Tx } from '../db/client';
import {
  agencyCallAttempts,
  agencyContracts,
  agencyInvoiceDrafts,
  appointments,
  contacts,
  services as servicesTable
} from '../db/schema';
import { DEMO_CLIENT_PROFILES } from '../db/seed/demo-client-profiles';
import { commandCenterEnabled } from './access';
import { AppError } from '../errors';
import { chicagoDay, periodOf, previousPeriod, type Period, type PeriodKind } from './periods';

/**
 * The Command Center key numbers. Every figure is counted from rows that already exist in the portal.
 * A figure with no source is `null` and shows as "No data"; it is never zero and never estimated.
 * Days are America/Chicago days. "Change" compares with the whole previous day, week (Monday to
 * Sunday) or month.
 */
export const PERIOD_KINDS: readonly PeriodKind[] = ['day', 'week', 'month'];
export const PERIOD_LABEL: Record<PeriodKind, { name: string; previous: string }> = {
  day: { name: 'Today', previous: 'yesterday' },
  week: { name: 'This week', previous: 'last week' },
  month: { name: 'This month', previous: 'last month' }
};

export type NumberUnit = 'count' | 'cents';
export type PeriodValue = {
  value: number | null;
  previous: number | null;
  /** value - previous, or null when either is missing. */
  change: number | null;
};
export type KeyNumber = {
  key:
    | 'leadsAdded'
    | 'callsMade'
    | 'meetingsBooked'
    | 'dealsWon'
    | 'activeClients'
    | 'retainersBilled'
    | 'retainersCollected';
  label: string;
  unit: NumberUnit;
  /** Where the number comes from, or why it has none. Shown in the page and listed in the PR. */
  source: string;
  periods: Record<PeriodKind, PeriodValue>;
};

export type KeyNumberInput = {
  now: Date;
  /** Instants (ISO strings) of each event. */
  leads: readonly string[];
  calls: readonly string[];
  meetings: readonly string[];
  /** Contract signed dates (YYYY-MM-DD). */
  won: readonly string[];
  /** Monthly invoices that left draft: when they were created and the amount. */
  billed: readonly { at: string; cents: number }[];
  /** Clients live now, or null when it could not be read. */
  activeClients: number | null;
};

const inPeriod = (day: string, p: Period) => day >= p.start && day < p.endExclusive;

function countIn(days: readonly string[], p: Period) {
  return days.filter((d) => inPeriod(d, p)).length;
}

function pv(value: number | null, previous: number | null): PeriodValue {
  return {
    value,
    previous,
    change: value !== null && previous !== null ? value - previous : null
  };
}

function perPeriod(now: Date, fn: (p: Period) => number | null): Record<PeriodKind, PeriodValue> {
  const today = chicagoDay(now);
  const out = {} as Record<PeriodKind, PeriodValue>;
  for (const kind of PERIOD_KINDS) {
    const cur = periodOf(kind, today);
    out[kind] = pv(fn(cur), fn(previousPeriod(cur)));
  }
  return out;
}

export function computeKeyNumbers(input: KeyNumberInput): KeyNumber[] {
  const leads = input.leads.map(chicagoDay);
  const calls = input.calls.map(chicagoDay);
  const meetings = input.meetings.map(chicagoDay);
  const billed = input.billed.map((b) => ({ day: chicagoDay(b.at), cents: b.cents }));
  const noHistory = (): Record<PeriodKind, PeriodValue> => ({
    day: pv(input.activeClients, null),
    week: pv(input.activeClients, null),
    month: pv(input.activeClients, null)
  });
  const none = (): Record<PeriodKind, PeriodValue> => ({
    day: pv(null, null),
    week: pv(null, null),
    month: pv(null, null)
  });
  return [
    {
      key: 'leadsAdded',
      label: 'Leads added',
      unit: 'count',
      source: 'New contacts created in the agency workspace.',
      periods: perPeriod(input.now, (p) => countIn(leads, p))
    },
    {
      key: 'callsMade',
      label: 'Calls made',
      unit: 'count',
      source: 'Calls logged in the human dialer (agency call attempts).',
      periods: perPeriod(input.now, (p) => countIn(calls, p))
    },
    {
      key: 'meetingsBooked',
      label: 'Meetings booked',
      unit: 'count',
      source: 'Audit-call bookings that are not cancelled, by the day they were booked.',
      periods: perPeriod(input.now, (p) => countIn(meetings, p))
    },
    {
      key: 'dealsWon',
      label: 'Deals won',
      unit: 'count',
      source: 'Contracts marked signed, by signed date.',
      periods: perPeriod(input.now, (p) => countIn(input.won, p))
    },
    {
      key: 'activeClients',
      label: 'Active clients',
      unit: 'count',
      source:
        'Clients in the Live or At risk stage (seeded demo clients left out). A count as of now: the portal keeps no daily history, so there is no change figure.',
      periods: input.activeClients === null ? none() : noHistory()
    },
    {
      key: 'retainersBilled',
      label: 'Retainers billed',
      unit: 'cents',
      source:
        'Monthly invoices that have left draft (open, paid or past due), by the day they were created. These are the portal’s own invoice records; no provider is charged.',
      periods: perPeriod(input.now, (p) =>
        billed.filter((b) => inPeriod(b.day, p)).reduce((sum, b) => sum + b.cents, 0)
      )
    },
    {
      key: 'retainersCollected',
      label: 'Retainers collected',
      unit: 'cents',
      source:
        'No data. Invoices carry no paid date, and manual revenue entries do not say retainer or setup, so no honest figure exists yet.',
      periods: none()
    }
  ];
}

const demoSlugs = new Set(DEMO_CLIENT_PROFILES.map((profile) => profile.slug));

async function readInputs(
  tx: Tx,
  tenantId: string,
  now: Date,
  activeClients: number | null
): Promise<KeyNumberInput> {
  const today = chicagoDay(now);
  // Earliest instant any figure needs: the start of the previous month or previous week, whichever is first.
  const earliest = [
    previousPeriod(periodOf('month', today)),
    previousPeriod(periodOf('week', today))
  ]
    .map((p) => p.start)
    .toSorted()[0]!;
  // One day of slack so a timezone boundary never drops a row; the day bucketing is done in Chicago time.
  const since = new Date(new Date(`${earliest}T00:00:00Z`).getTime() - 86_400_000).toISOString();
  const [leadRows, callRows, meetingRows, wonRows, billedRows] = await Promise.all([
    tx
      .select({ at: contacts.createdAt })
      .from(contacts)
      .where(and(isNull(contacts.deletedAt), gte(contacts.createdAt, since))),
    tx
      .select({ at: agencyCallAttempts.loggedAt })
      .from(agencyCallAttempts)
      .where(gte(agencyCallAttempts.loggedAt, since)),
    tx
      .select({ at: appointments.createdAt })
      .from(appointments)
      .innerJoin(servicesTable, eq(servicesTable.id, appointments.serviceId))
      .where(
        and(
          eq(servicesTable.slug, AUDIT_SERVICE_SLUG),
          ne(appointments.status, 'cancelled'),
          gte(appointments.createdAt, since)
        )
      ),
    tx
      .select({ day: agencyContracts.signedOn })
      .from(agencyContracts)
      .where(and(eq(agencyContracts.status, 'signed'), gte(agencyContracts.signedOn, earliest))),
    tx
      .select({ at: agencyInvoiceDrafts.createdAt, cents: agencyInvoiceDrafts.amountCents })
      .from(agencyInvoiceDrafts)
      .where(
        and(
          like(agencyInvoiceDrafts.cycleKey, 'monthly/%'),
          inArray(agencyInvoiceDrafts.status, ['open', 'paid', 'past_due']),
          gte(agencyInvoiceDrafts.createdAt, since)
        )
      )
  ]);
  return {
    now,
    leads: leadRows.map((r) => r.at),
    calls: callRows.map((r) => r.at),
    meetings: meetingRows.map((r) => r.at),
    won: wonRows.flatMap((r) => (r.day ? [r.day] : [])),
    billed: billedRows.map((r) => ({ at: r.at, cents: r.cents })),
    activeClients
  };
}

async function countActiveClients(
  caller: StaffCaller,
  agencyTenantId: string,
  db?: Db
): Promise<number | null> {
  try {
    const ctx = { userId: caller.id, role: 'admin' as const };
    const [overview, saved] = await Promise.all([
      listAdminTenantOverview(ctx, { db }),
      listClientLifecycle(ctx, { db })
    ]);
    return overview.filter((row) => {
      if (row.tenantId === agencyTenantId || demoSlugs.has(row.slug)) return false;
      const stage =
        saved.get(row.tenantId) ??
        defaultLifecycleStage({
          status: row.status,
          isDemo: false,
          healthTone: row.healthTone
        });
      return stage === 'live' || stage === 'at_risk';
    }).length;
  } catch {
    return null;
  }
}

/** Reads the existing tables and computes the numbers. Read only. Admin only, and only with the flag on. */
export async function loadKeyNumbers(
  caller: StaffCaller,
  opts: { db?: Db; now?: Date } = {}
): Promise<KeyNumber[]> {
  if (!commandCenterEnabled()) throw new AppError('NOT_FOUND');
  if (caller.kyneticRole !== 'admin') throw new AppError('FORBIDDEN');
  const now = opts.now ?? new Date();
  const input = await inAgency(
    caller,
    async (tx, tenantId) => {
      const active = await countActiveClients(caller, tenantId, opts.db);
      return readInputs(tx, tenantId, now, active);
    },
    { db: opts.db }
  );
  return computeKeyNumbers(input);
}
