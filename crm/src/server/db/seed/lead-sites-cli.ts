import { eq } from 'drizzle-orm';
import { getDb } from '../client';
import { users } from '../schema';
import { assertSafeToSeed, seedLeadSites } from './lead-sites';

// bun run db:seed:lead-sites -- --owner-email you@example.test [--only laredo-crane-rental]
// Needs LEAD_SITE_SEED_CONFIRM=sample-only, PROVIDER_MODE=stub, OUTBOUND_ENABLED=false, and the id of an
// existing Kynetic admin user in LEAD_SITE_SEED_ADMIN_ID. Creates sample tenants only.

const args = process.argv.slice(2);
const valueAfter = (flag: string) => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};
assertSafeToSeed(process.env);
const ownerEmail = valueAfter('--owner-email');
const adminId = process.env.LEAD_SITE_SEED_ADMIN_ID;
if (!ownerEmail || !adminId)
  throw new Error('--owner-email and LEAD_SITE_SEED_ADMIN_ID are required');
const db = getDb();
const [admin] = await db.select().from(users).where(eq(users.id, adminId)).limit(1);
if (!admin || admin.kyneticRole !== 'admin')
  throw new Error('LEAD_SITE_SEED_ADMIN_ID is not a Kynetic admin');
const ctx = { userId: admin.id, role: 'admin' as const };
const actor = { userId: admin.id, kyneticRole: 'admin' as const, membership: null, viewAs: null };
for (const r of await seedLeadSites(ctx, actor, { ownerEmail, only: valueAfter('--only') }))
  console.log(`${r.slug}: tenant=${r.tenantId} calls=${r.calls} leads=${r.leads}`);
process.exit(0);
