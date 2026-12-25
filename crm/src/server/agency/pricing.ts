import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { StaffCaller } from '../admin/users';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { AppError } from '../errors';
import { parseInput } from '../validation';
import { inAgency } from './index';

// SPEC-PR-01. DN-19 is open: every number here is an editable setting, stored in the database. The
// defaults live only in migration 1420; this file holds no price or percentage.
type Options = { db?: Db };

export type PricingSettings = {
  floorPercent: number;
  ratioCapPercent: number | null;
  founderPercent: number;
  founderSlots: number;
  extraLocationSetupPercent: number;
  extraLocationMonthlyPercent: number;
  termDiscount6Percent: number;
  termDiscount12Percent: number;
  tenXMultiple: number;
  founderSlotReturnsOnCancel: boolean;
  updatedAt: string;
};

export type CatalogItem = {
  id: string;
  key: string;
  name: string;
  phase: 1 | 2 | 3;
  setupCents: number;
  monthlyCents: number;
  anchorSetupCents: number | null;
  anchorMonthlyCents: number | null;
  needsConsent: boolean;
  status: 'draft' | 'approved';
  /** core = on the Phase 1 menu, add_on = sold on top, custom_project = a custom-project wedge. */
  placement: 'core' | 'add_on' | 'custom_project';
  sortOrder: number;
  updatedAt: string;
};

const pct = (max: number) => z.number().int().min(0).max(max);
const cents = z.number().int().min(0).max(100_000_000);

const settingsPatch = z
  .strictObject({
    floorPercent: pct(100),
    ratioCapPercent: z.number().int().min(100).max(100_000).nullable(),
    founderPercent: pct(100),
    founderSlots: pct(100),
    extraLocationSetupPercent: pct(500),
    extraLocationMonthlyPercent: pct(500),
    termDiscount6Percent: pct(100),
    termDiscount12Percent: pct(100),
    tenXMultiple: z.number().int().min(1).max(1000),
    founderSlotReturnsOnCancel: z.boolean()
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

const itemFields = {
  name: z.string().trim().min(1).max(200),
  phase: z.number().int().min(1).max(3),
  setupCents: cents,
  monthlyCents: cents,
  anchorSetupCents: cents.nullable(),
  anchorMonthlyCents: cents.nullable(),
  needsConsent: z.boolean(),
  placement: z.enum(['core', 'add_on', 'custom_project']),
  sortOrder: z.number().int().min(0).max(10_000)
};
const itemCreate = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
  ...itemFields,
  placement: itemFields.placement.default('core')
});
const itemUpdate = z
  .strictObject({ id: z.uuid(), ...itemFields })
  .partial()
  .extend({ id: z.uuid() })
  .refine((v) => Object.keys(v).length > 1, 'Nothing to change');
const itemStatus = z.strictObject({
  id: z.uuid(),
  status: z.enum(['draft', 'approved'])
});

const SETTINGS_COLUMNS: Record<keyof z.infer<typeof settingsPatch>, string> = {
  floorPercent: 'floor_percent',
  ratioCapPercent: 'ratio_cap_percent',
  founderPercent: 'founder_percent',
  founderSlots: 'founder_slots',
  extraLocationSetupPercent: 'extra_location_setup_percent',
  extraLocationMonthlyPercent: 'extra_location_monthly_percent',
  termDiscount6Percent: 'term_discount_6_percent',
  termDiscount12Percent: 'term_discount_12_percent',
  tenXMultiple: 'ten_x_multiple',
  founderSlotReturnsOnCancel: 'founder_slot_returns_on_cancel'
};
const ITEM_COLUMNS: Record<string, string> = {
  name: 'name',
  phase: 'phase',
  setupCents: 'setup_cents',
  monthlyCents: 'monthly_cents',
  anchorSetupCents: 'anchor_setup_cents',
  anchorMonthlyCents: 'anchor_monthly_cents',
  needsConsent: 'needs_consent',
  placement: 'placement',
  sortOrder: 'sort_order'
};

function requireAdmin(caller: StaffCaller) {
  if (caller.kyneticRole !== 'admin') throw new AppError('FORBIDDEN');
}

type SettingsRow = {
  floor_percent: number;
  ratio_cap_percent: number | null;
  founder_percent: number;
  founder_slots: number;
  extra_location_setup_percent: number;
  extra_location_monthly_percent: number;
  term_discount_6_percent: number;
  term_discount_12_percent: number;
  ten_x_multiple: number;
  founder_slot_returns_on_cancel: boolean;
  updated_at: string;
};
const mapSettings = (r: SettingsRow): PricingSettings => ({
  floorPercent: r.floor_percent,
  ratioCapPercent: r.ratio_cap_percent,
  founderPercent: r.founder_percent,
  founderSlots: r.founder_slots,
  extraLocationSetupPercent: r.extra_location_setup_percent,
  extraLocationMonthlyPercent: r.extra_location_monthly_percent,
  termDiscount6Percent: r.term_discount_6_percent,
  termDiscount12Percent: r.term_discount_12_percent,
  tenXMultiple: r.ten_x_multiple,
  founderSlotReturnsOnCancel: r.founder_slot_returns_on_cancel,
  updatedAt: String(r.updated_at)
});

type ItemRow = {
  id: string;
  key: string;
  name: string;
  phase: 1 | 2 | 3;
  setup_cents: number;
  monthly_cents: number;
  anchor_setup_cents: number | null;
  anchor_monthly_cents: number | null;
  needs_consent: boolean;
  status: 'draft' | 'approved';
  placement: 'core' | 'add_on' | 'custom_project';
  sort_order: number;
  updated_at: string;
};
const mapItem = (r: ItemRow): CatalogItem => ({
  id: r.id,
  key: r.key,
  name: r.name,
  phase: r.phase,
  setupCents: r.setup_cents,
  monthlyCents: r.monthly_cents,
  anchorSetupCents: r.anchor_setup_cents,
  anchorMonthlyCents: r.anchor_monthly_cents,
  needsConsent: r.needs_consent,
  status: r.status,
  placement: r.placement,
  sortOrder: r.sort_order,
  updatedAt: String(r.updated_at)
});

/** Reads the settings row; the first read creates it from the database defaults. Admin only. */
export async function getPricingSettings(
  caller: StaffCaller,
  opts: Options = {}
): Promise<PricingSettings> {
  requireAdmin(caller);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      await tx.execute(
        sql`insert into pricing_settings(tenant_id) values(${tenantId}) on conflict(tenant_id) do nothing`
      );
      const [row] = await tx.execute<SettingsRow>(
        sql`select * from pricing_settings where tenant_id=${tenantId}`
      );
      return mapSettings(row!);
    },
    opts
  );
}

export async function updatePricingSettings(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<PricingSettings> {
  requireAdmin(caller);
  const patch = parseInput(settingsPatch, raw);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      await tx.execute(
        sql`insert into pricing_settings(tenant_id) values(${tenantId}) on conflict(tenant_id) do nothing`
      );
      const [beforeRow] = await tx.execute<SettingsRow>(
        sql`select * from pricing_settings where tenant_id=${tenantId} for update`
      );
      const sets = Object.entries(patch).map(
        ([k, v]) => sql`${sql.raw(SETTINGS_COLUMNS[k as keyof typeof SETTINGS_COLUMNS])} = ${v}`
      );
      const [afterRow] = await tx.execute<SettingsRow>(
        sql`update pricing_settings set ${sql.join(sets, sql`, `)}, updated_by=${caller.id}, updated_at=now() where tenant_id=${tenantId} returning *`
      );
      const before = mapSettings(beforeRow!);
      const after = mapSettings(afterRow!);
      await audit(tx, {
        action: 'pricing.settings.update',
        entity: 'pricing_settings',
        entityId: tenantId,
        before: pick(before, Object.keys(patch)),
        after: pick(after, Object.keys(patch))
      });
      return after;
    },
    opts
  );
}

function pick(o: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.map((k) => [k, o[k]]));
}

export async function listPricingCatalog(
  caller: StaffCaller,
  opts: Options = {}
): Promise<CatalogItem[]> {
  requireAdmin(caller);
  return inAgency(
    caller,
    async (tx, tenantId) =>
      (
        await tx.execute<ItemRow>(
          sql`select * from pricing_catalog_items where tenant_id=${tenantId} order by sort_order, name`
        )
      ).map(mapItem),
    opts
  );
}

export async function createCatalogItem(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<CatalogItem> {
  requireAdmin(caller);
  const i = parseInput(itemCreate, raw);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const rows = await tx.execute<ItemRow>(
        sql`insert into pricing_catalog_items(tenant_id,key,name,phase,setup_cents,monthly_cents,anchor_setup_cents,anchor_monthly_cents,needs_consent,placement,sort_order,updated_by)
          values(${tenantId},${i.key},${i.name},${i.phase},${i.setupCents},${i.monthlyCents},${i.anchorSetupCents},${i.anchorMonthlyCents},${i.needsConsent},${i.placement},${i.sortOrder},${caller.id})
          on conflict(tenant_id,key) do nothing returning *`
      );
      if (!rows[0]) throw new AppError('CONFLICT');
      const item = mapItem(rows[0]);
      await audit(tx, {
        action: 'pricing.catalog.create',
        entity: 'pricing_catalog_item',
        entityId: item.id,
        after: item
      });
      return item;
    },
    opts
  );
}

export async function updateCatalogItem(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<CatalogItem> {
  requireAdmin(caller);
  const { id, ...patch } = parseInput(itemUpdate, raw);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const [beforeRow] = await tx.execute<ItemRow>(
        sql`select * from pricing_catalog_items where tenant_id=${tenantId} and id=${id} for update`
      );
      if (!beforeRow) throw new AppError('NOT_FOUND');
      const sets = Object.entries(patch).map(([k, v]) => sql`${sql.raw(ITEM_COLUMNS[k]!)} = ${v}`);
      const [afterRow] = await tx.execute<ItemRow>(
        sql`update pricing_catalog_items set ${sql.join(sets, sql`, `)}, updated_by=${caller.id}, updated_at=now() where tenant_id=${tenantId} and id=${id} returning *`
      );
      const before = mapItem(beforeRow);
      const after = mapItem(afterRow!);
      await audit(tx, {
        action: 'pricing.catalog.update',
        entity: 'pricing_catalog_item',
        entityId: id,
        before: pick(before, Object.keys(patch)),
        after: pick(after, Object.keys(patch))
      });
      return after;
    },
    opts
  );
}

/** Approve a system's price or return it to draft. Only an admin can; approving is a recorded decision. */
export async function setCatalogItemStatus(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<CatalogItem> {
  requireAdmin(caller);
  const { id, status } = parseInput(itemStatus, raw);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const [beforeRow] = await tx.execute<ItemRow>(
        sql`select * from pricing_catalog_items where tenant_id=${tenantId} and id=${id} for update`
      );
      if (!beforeRow) throw new AppError('NOT_FOUND');
      const [afterRow] = await tx.execute<ItemRow>(
        sql`update pricing_catalog_items set status=${status}, updated_by=${caller.id}, updated_at=now() where tenant_id=${tenantId} and id=${id} returning *`
      );
      await audit(tx, {
        action: 'pricing.catalog.status',
        entity: 'pricing_catalog_item',
        entityId: id,
        before: { status: beforeRow.status },
        after: { status }
      });
      return mapItem(afterRow!);
    },
    opts
  );
}

/**
 * SPEC-PR-02: make sure the seven Phase 1 catalog systems exist for this workspace. The rows come from the
 * database function (latest in migration 1630); this code holds no price. Existing rows are never overwritten,
 * so an edit survives. Returns how many rows were added.
 */
export async function ensurePhase1Catalog(
  caller: StaffCaller,
  opts: Options = {}
): Promise<number> {
  requireAdmin(caller);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const [{ n: before }] = await tx.execute<{ n: number }>(
        sql`select count(*)::int as n from pricing_catalog_items where tenant_id=${tenantId}`
      );
      await tx.execute(sql`select seed_phase1_catalog(${tenantId}::uuid)`);
      const [{ n: after }] = await tx.execute<{ n: number }>(
        sql`select count(*)::int as n from pricing_catalog_items where tenant_id=${tenantId}`
      );
      const added = after! - before!;
      if (added > 0) {
        await audit(tx, {
          action: 'pricing.catalog.seed',
          entity: 'pricing_catalog_items',
          entityId: tenantId,
          after: { added }
        });
      }
      return added;
    },
    opts
  );
}
