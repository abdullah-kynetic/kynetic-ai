import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { ValidationError } from '../errors';
import {
  computeBookingMetrics,
  GROUP_BY,
  isTimeZone,
  localRange,
  type AppointmentFact,
  type BookingMetrics,
  type ContactFact,
  type GroupBy
} from './metrics';

// SPEC-2-09 (v1): the queries behind the grouped booking report. Runs inside withTenant, so RLS
// keeps every read in one tenant. Aggregates only: no contact name, phone or email leaves here.
// v1 reads base tables and aggregates in code; the spec's views (migration 1147) and a daily
// rollup table are the follow-up if this gets slow.

export type BookingReport = BookingMetrics & {
  from: string;
  to: string;
  timezone: string;
};

export type BookingQuery = { from: string; to: string; groupBy: GroupBy };

/** Reads `from`, `to` (local dates, both ends included) and `groupBy`. Throws ValidationError. */
export function parseBookingQuery(params: URLSearchParams): BookingQuery {
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const groupBy = (params.get('groupBy') ?? 'source') as GroupBy;
  if (!GROUP_BY.includes(groupBy)) throw new ValidationError({ groupBy: ['invalid'] });
  try {
    localRange(from, to, 'UTC');
  } catch {
    throw new ValidationError({ from: ['invalid range, at most 366 days'], to: ['invalid range'] });
  }
  return { from, to, groupBy };
}

const toDate = (v: unknown): Date | null => (v == null ? null : new Date(v as string));

async function tenantTimezone(tx: Tx): Promise<string> {
  const [row] = await tx.execute<{ timezone: string | null }>(
    sql`select timezone from tenants where id = app_tenant_id()`
  );
  return isTimeZone(row?.timezone) ? row!.timezone! : 'UTC';
}

export async function bookingReport(
  tx: Tx,
  query: BookingQuery,
  opts: { timezone?: string } = {}
): Promise<BookingReport> {
  const timezone = isTimeZone(opts.timezone) ? opts.timezone : await tenantTimezone(tx);
  const range = localRange(query.from, query.to, timezone);
  const f = range.from.toISOString();
  const t = range.to.toISOString();

  const contactRows = await tx.execute<{
    source: string | null;
    created_at: string;
    booked: boolean;
    service: string | null;
    resource: string | null;
    first_at: string | null;
  }>(sql`
    select c.source, c.created_at,
           fa.id is not null as booked,
           s.name as service, r.name as resource,
           least(
             (select min(m.created_at) from messages m
               where m.contact_id = c.id and m.direction = 'outbound' and m.created_at >= c.created_at),
             (select min(k.started_at) from calls k
               where k.contact_id = c.id and k.direction = 'outbound' and k.started_at >= c.created_at)
           ) as first_at
    from contacts c
    left join lateral (
      select a.id, a.service_id, a.resource_id from appointments a
      where a.contact_id = c.id and a.created_at <= c.created_at + interval '30 days'
      order by a.created_at limit 1
    ) fa on true
    left join services s on s.id = fa.service_id
    left join resources r on r.id = fa.resource_id
    where c.tenant_id = app_tenant_id() and c.deleted_at is null
      and c.created_at >= ${f} and c.created_at < ${t}`);

  const apptRows = await tx.execute<{
    status: string;
    ends_at: string;
    source: string | null;
    service: string | null;
    resource: string | null;
  }>(sql`
    select a.status, a.ends_at, c.source, s.name as service, r.name as resource
    from appointments a
    left join contacts c on c.id = a.contact_id
    left join services s on s.id = a.service_id
    left join resources r on r.id = a.resource_id
    where a.tenant_id = app_tenant_id() and a.status in ('completed', 'no_show')
      and a.ends_at >= ${f} and a.ends_at < ${t}`);

  const contacts: ContactFact[] = Array.from(contactRows).map((r) => ({
    source: r.source,
    createdAt: new Date(r.created_at),
    booked: Boolean(r.booked),
    firstContactAt: toDate(r.first_at),
    service: r.service,
    resource: r.resource
  }));
  const appointments: AppointmentFact[] = Array.from(apptRows).map((r) => ({
    status: r.status,
    endsAt: new Date(r.ends_at),
    source: r.source,
    service: r.service,
    resource: r.resource
  }));
  return {
    from: query.from,
    to: query.to,
    timezone,
    ...computeBookingMetrics(contacts, appointments, { groupBy: query.groupBy, timezone })
  };
}
