import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';

// SPEC-2-09 (v1): read-only booking numbers. No new tables. Small samples show counts, no percentage.
export const MIN_SAMPLE = 5;

export type BookingNumbers = {
  rows: {
    source: string;
    contacts: number;
    booked: number;
    bookedRate: number | null;
  }[];
  appointments: number;
  noShows: number;
  noShowRate: number | null;
  ttfcMedianSec: number | null;
  ttfcP90Sec: number | null;
};

export const rate = (num: number, den: number, min = 1): number | null =>
  den < min || den === 0 ? null : Math.round((num / den) * 1000) / 10;

export async function bookingNumbers(tx: Tx, from: Date, to: Date): Promise<BookingNumbers> {
  if (!(from < to) || to.getTime() - from.getTime() > 366 * 86_400_000)
    throw new RangeError('invalid range');
  const f = from.toISOString();
  const t = to.toISOString();
  const funnel = await tx.execute<{
    source: string;
    contacts: number;
    booked: number;
  }>(sql`
    select coalesce(nullif(c.source, ''), 'Unknown') as source,
           count(*)::int as contacts,
           count(*) filter (where exists (
             select 1 from appointments a
             where a.contact_id = c.id and a.created_at <= c.created_at + interval '30 days'))::int as booked
    from contacts c
    where c.tenant_id = app_tenant_id() and c.deleted_at is null
      and c.created_at >= ${f} and c.created_at < ${t}
    group by 1 order by 2 desc`);
  const [ns] = await tx.execute<{ done: number; no_show: number }>(sql`
    select count(*)::int as done, count(*) filter (where status = 'no_show')::int as no_show
    from appointments
    where tenant_id = app_tenant_id() and status in ('completed','no_show')
      and ends_at >= ${f} and ends_at < ${t}`);
  const ttfc = await tx.execute<{ med: number | null; p90: number | null }>(sql`
    with first_out as (
      select c.id, c.created_at,
        (select min(m.created_at) from messages m
          where m.contact_id = c.id and m.direction = 'outbound' and m.created_at >= c.created_at) as first_at
      from contacts c
      where c.tenant_id = app_tenant_id() and c.deleted_at is null
        and c.created_at >= ${f} and c.created_at < ${t})
    select percentile_cont(0.5) within group (order by extract(epoch from first_at - created_at))::float as med,
           percentile_cont(0.9) within group (order by extract(epoch from first_at - created_at))::float as p90
    from first_out where first_at is not null`);
  const rows = Array.from(funnel).map((r) => ({
    source: r.source,
    contacts: Number(r.contacts),
    booked: Number(r.booked),
    bookedRate: rate(Number(r.booked), Number(r.contacts), MIN_SAMPLE)
  }));
  const done = Number(ns?.done ?? 0);
  const noShows = Number(ns?.no_show ?? 0);
  const tt = Array.from(ttfc)[0];
  return {
    rows,
    appointments: done,
    noShows,
    noShowRate: rate(noShows, done, MIN_SAMPLE),
    ttfcMedianSec: tt?.med ?? null,
    ttfcP90Sec: tt?.p90 ?? null
  };
}
