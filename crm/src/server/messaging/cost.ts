import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { zonedMonthStart } from '../schedules/calendar';
import { countSegments } from './segments';

// SPEC-1-11. Estimates, month usage and the cap decision for texts. The gate (outbound/gate.ts, owned
// by P0-22) calls `smsCapDecision`; wiring that call is listed in specs/phase-1/BUILD-NOTES.md.

export type Rate = { segmentMicros: number; carrierFeeMicros: number };

export async function currentRate(tx: Tx, now: Date, country = 'US'): Promise<Rate | null> {
  const rows = await tx.execute<{ segment_micros: string; carrier_fee_micros: string }>(
    sql`SELECT segment_micros, carrier_fee_micros FROM messaging_rates
        WHERE country = ${country} AND direction = 'outbound' AND effective_from <= ${now.toISOString().slice(0, 10)}::date
        ORDER BY effective_from DESC LIMIT 1`
  );
  return rows[0]
    ? {
        segmentMicros: Number(rows[0].segment_micros),
        carrierFeeMicros: Number(rows[0].carrier_fee_micros)
      }
    : null;
}

export function estimateCostMicros(body: string, rate: Rate): { segments: number; micros: number } {
  const segments = countSegments(body);
  return { segments, micros: segments * (rate.segmentMicros + rate.carrierFeeMicros) };
}

/** Text spend this local month, in micro-dollars. Own tenant only (RLS plus the explicit filter). */
export async function monthSmsSpendMicros(tx: Tx, tenantId: string, now: Date): Promise<number> {
  const [t] = await tx.execute<{ timezone: string | null }>(
    sql`SELECT timezone FROM tenants WHERE id = ${tenantId}`
  );
  const start = zonedMonthStart(now, t?.timezone ?? 'UTC').toISOString();
  const [r] = await tx.execute<{ micros: string }>(
    sql`SELECT coalesce(sum(coalesce(price_micros, est_cost_micros, 0)), 0)::text AS micros
        FROM messages WHERE tenant_id = ${tenantId} AND channel = 'sms' AND direction = 'outbound'
          AND created_at >= ${start}::timestamptz`
  );
  return Number(r.micros);
}

async function monthCallCents(tx: Tx, tenantId: string, now: Date): Promise<number> {
  const [t] = await tx.execute<{ timezone: string | null }>(
    sql`SELECT timezone FROM tenants WHERE id = ${tenantId}`
  );
  const start = zonedMonthStart(now, t?.timezone ?? 'UTC').toISOString();
  const [r] = await tx.execute<{ cents: number }>(
    sql`SELECT coalesce(sum(cost_cents), 0)::int AS cents FROM calls
        WHERE tenant_id = ${tenantId} AND started_at >= ${start}::timestamptz`
  );
  return Number(r.cents);
}

export type CapDecision =
  | { allowed: true; usedCents: number; capCents: number | null }
  | { allowed: false; reason: 'spend_cap'; usedCents: number; capCents: number };

/**
 * Texts and calls both count toward the shared cap; the optional SMS cap limits texts further.
 * A reply to an inbound STOP or HELP is always allowed (exempt, but still counted in usage).
 */
export async function smsCapDecision(
  tx: Tx,
  tenantId: string,
  now: Date,
  opts: { replyToInbound?: boolean } = {}
): Promise<CapDecision> {
  const [row] = await tx.execute<{ shared: number | null; sms: number | null }>(
    sql`SELECT t.monthly_spend_cap_cents AS shared, s.monthly_sms_cap_cents AS sms
        FROM tenants t LEFT JOIN tenant_messaging_settings s ON s.tenant_id = t.id WHERE t.id = ${tenantId}`
  );
  const smsCents = Math.ceil((await monthSmsSpendMicros(tx, tenantId, now)) / 10_000);
  const callCents = await monthCallCents(tx, tenantId, now);
  const used = smsCents + callCents;
  if (opts.replyToInbound) return { allowed: true, usedCents: used, capCents: row?.shared ?? null };
  if (row?.sms != null && smsCents >= row.sms)
    return { allowed: false, reason: 'spend_cap', usedCents: smsCents, capCents: row.sms };
  if (row?.shared != null && used >= row.shared)
    return { allowed: false, reason: 'spend_cap', usedCents: used, capCents: row.shared };
  return { allowed: true, usedCents: used, capCents: row?.sms ?? row?.shared ?? null };
}

/** 80 percent warning, once per tenant per local month. Returns true when it fired now. */
export async function maybeWarnCap80(tx: Tx, tenantId: string, now: Date): Promise<boolean> {
  const d = await smsCapDecision(tx, tenantId, now);
  if (d.capCents == null || d.capCents <= 0 || d.usedCents * 100 < d.capCents * 80) return false;
  const [t] = await tx.execute<{ timezone: string | null }>(
    sql`SELECT timezone FROM tenants WHERE id = ${tenantId}`
  );
  const monthStart = zonedMonthStart(now, t?.timezone ?? 'UTC')
    .toISOString()
    .slice(0, 10);
  const rows = await tx.execute<{ tenant_id: string }>(
    sql`INSERT INTO tenant_messaging_settings (tenant_id, cap_warning_sent_month) VALUES (${tenantId}, ${monthStart}::date)
        ON CONFLICT (tenant_id) DO UPDATE SET cap_warning_sent_month = ${monthStart}::date, updated_at = now()
        WHERE tenant_messaging_settings.cap_warning_sent_month IS DISTINCT FROM ${monthStart}::date
        RETURNING tenant_id`
  );
  return rows.length > 0;
}

/** One-time price true-up. A second call with the message already priced changes nothing. */
export async function applyPrice(
  tx: Tx,
  messageId: string,
  cost: { segments: number; priceMicros: number; unit: string }
): Promise<boolean> {
  const rows = await tx.execute<{ id: string }>(
    sql`UPDATE messages SET segments = ${cost.segments}, price_micros = ${cost.priceMicros},
          price_unit = ${cost.unit}, price_estimated = false
        WHERE id = ${messageId} AND price_micros IS NULL RETURNING id`
  );
  return rows.length > 0;
}
