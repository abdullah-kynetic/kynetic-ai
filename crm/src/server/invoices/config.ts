import { eq } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { tenantModules } from '../db/schema';

/** Per-tenant settings live in `tenant_modules.config` of the module they belong to. */
export async function moduleConfig(
  tx: Tx,
  key: 'quotes' | 'invoices'
): Promise<Record<string, unknown>> {
  const [row] = await tx
    .select({ config: tenantModules.config })
    .from(tenantModules)
    .where(eq(tenantModules.moduleKey, key))
    .limit(1);
  const c = row?.config;
  return c && typeof c === 'object' && !Array.isArray(c) ? (c as Record<string, unknown>) : {};
}
