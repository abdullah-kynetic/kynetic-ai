import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import { tenantTaxSettings } from '../db/schema';
import { AppError, ValidationError } from '../errors';
import { emitEvent } from '../events';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-3-10. Sales tax is the client's responsibility. The portal adds the rate the owner types and shows
// the tax line; it holds no rate table, assumes no rate, and does not decide taxability or handle any
// filing or payment of tax. Before the first quote or invoice with tax can go out, the owner acknowledges
// the fixed text below. Changing that text bumps the version, which asks owners again.

export const TAX_DISCLAIMER_VERSION = 1;
export const TAX_DISCLAIMER =
  'The portal adds the tax amount you type. It does not decide what is taxable, which rate applies, or file or pay tax for you. Ask your accountant.';
export const MAX_DEFAULT_RATE_BPS = 3000;

export const taxSettingsSchema = z.strictObject({
  taxLabel: z.string().trim().min(1).max(60).nullable().optional(),
  defaultRateBps: z.number().int().min(0).max(MAX_DEFAULT_RATE_BPS).nullable().optional(),
  taxRegistrationText: z.string().trim().max(200).nullable().optional(),
  showTaxLine: z.boolean().optional(),
  acknowledge: z.literal(true).optional()
});

export type TaxSettings = {
  taxLabel: string | null;
  defaultRateBps: number | null;
  taxRegistrationText: string | null;
  showTaxLine: boolean;
  disclaimer: string;
  disclaimerVersion: number;
  acknowledgedAt: string | null;
  acknowledged: boolean;
};

type Deps = { db?: Db };

async function read(tx: Tx): Promise<TaxSettings> {
  const [r] = await tx.select().from(tenantTaxSettings).limit(1);
  const acknowledged =
    !!r?.disclaimerAcknowledgedAt && (r.disclaimerVersion ?? 0) >= TAX_DISCLAIMER_VERSION;
  return {
    taxLabel: r?.taxLabel ?? null,
    // No default exists: null until the owner types one (SPEC-3-10-A2).
    defaultRateBps: r?.defaultRateBps ?? null,
    taxRegistrationText: r?.taxRegistrationText ?? null,
    showTaxLine: r?.showTaxLine ?? true,
    disclaimer: TAX_DISCLAIMER,
    disclaimerVersion: TAX_DISCLAIMER_VERSION,
    acknowledgedAt: acknowledged ? (r?.disclaimerAcknowledgedAt ?? null) : null,
    acknowledged
  };
}

/** Owners and staff can read. */
export async function getTaxSettings(ctx: TenantContextInput, deps: Deps = {}) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      return read(tx);
    },
    { db: deps.db }
  );
}

/** Owner only, signed in. The first save, and the first after the text changes, must acknowledge it. */
export async function updateTaxSettings(ctx: TenantContextInput, input: unknown, deps: Deps = {}) {
  if (!ctx.userId || (ctx.role !== 'owner' && ctx.role !== 'admin'))
    throw new AppError('FORBIDDEN');
  const r = taxSettingsSchema.safeParse(input);
  if (!r.success) {
    const fields: Record<string, string[]> = {};
    for (const i of r.error.issues) (fields[String(i.path[0] ?? '_')] ??= []).push(i.code);
    throw new ValidationError(fields);
  }
  const { acknowledge, ...patch } = r.data;
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const cur = await read(tx);
      if (!cur.acknowledged && !acknowledge)
        throw new ValidationError({ acknowledge: ['disclaimer_required'] });
      const ack = acknowledge
        ? {
            disclaimerVersion: TAX_DISCLAIMER_VERSION,
            disclaimerAcknowledgedAt: sql`now()`,
            disclaimerAcknowledgedBy: ctx.userId ?? null
          }
        : {};
      await tx
        .insert(tenantTaxSettings)
        .values({ tenantId: ctx.tenantId, ...patch, ...ack })
        .onConflictDoUpdate({
          target: tenantTaxSettings.tenantId,
          set: { ...patch, ...ack, updatedAt: sql`now()` }
        });
      const next = await read(tx);
      // The registration text may hold a tax id: it is business data and is not copied into the audit.
      await audit(tx, {
        action: 'tax.settings_changed',
        entity: 'tenant_tax_settings',
        entityId: ctx.tenantId,
        after: {
          taxLabel: next.taxLabel,
          defaultRateBps: next.defaultRateBps,
          showTaxLine: next.showTaxLine,
          acknowledged: next.acknowledged
        }
      });
      await emitEvent(tx, {
        name: 'tax.settings_changed',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { acknowledged: !!acknowledge, version: 1 }
      });
      return next;
    },
    { db: deps.db }
  );
}

/** Refuses to issue or send a document with tax before the owner has acknowledged the text. */
export async function assertTaxAcknowledged(tx: Tx, taxMinorValue: number): Promise<void> {
  if (taxMinorValue <= 0) return;
  const s = await read(tx);
  if (!s.acknowledged) {
    throw new AppError('CONFLICT', {
      message:
        'Before a quote or invoice with tax can go out, the owner needs to read and accept the tax note in Settings, Tax.'
    });
  }
}
