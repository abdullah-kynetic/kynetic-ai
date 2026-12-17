import { sql } from 'drizzle-orm';
import { audit } from '../audit';
import { getDb, type Db, type Tx } from '../db/client';
import { AppError, ValidationError } from '../errors';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-5-07: an owner or client admin can never override a blocking check. A Kynetic admin, working
// inside the business, can waive one named check on one surface with a written reason and an end date
// at most 90 days out. The waiver is audited, cannot be edited or deleted, and simply stops applying
// when it expires. There is no global or tenant-wide waiver and no switch that turns a check off.

export const WAIVER_MAX_DAYS = 90;
const CHECK_NAME = /^[a-z][a-z0-9_]{0,39}$/;

export type CheckWaiver = { id: string; check: string; expiresAt: string };

export async function addCheckWaiver(
  ctx: TenantContextInput,
  input: { pageId: string; check: string; reason: string; expiresAt: Date },
  opts: { db?: Db; now?: () => Date } = {}
): Promise<CheckWaiver> {
  if (ctx.role !== 'admin') throw new AppError('FORBIDDEN');
  const now = (opts.now ?? (() => new Date()))();
  const reason = input.reason.trim();
  const errors: Record<string, string[]> = {};
  if (!CHECK_NAME.test(input.check)) errors.check = ['unknown'];
  if (reason.length < 20) errors.reason = ['too_short'];
  if (reason.length > 500) errors.reason = ['too_long'];
  if (!(input.expiresAt instanceof Date) || Number.isNaN(input.expiresAt.getTime()))
    errors.expiresAt = ['required'];
  else if (input.expiresAt.getTime() <= now.getTime()) errors.expiresAt = ['in_the_past'];
  else if (input.expiresAt.getTime() > now.getTime() + WAIVER_MAX_DAYS * 86_400_000)
    errors.expiresAt = ['more_than_90_days'];
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return withTenant(
    ctx,
    async (tx) => {
      const page = Array.from(
        await tx.execute<{ id: string }>(
          sql`select id from landing_pages where id = ${input.pageId} and archived_at is null`
        )
      )[0];
      if (!page) throw new AppError('NOT_FOUND');
      const [row] = Array.from(
        await tx.execute<{ id: string; expires_at: string }>(
          sql`insert into page_check_waivers (tenant_id, surface_kind, surface_id, "check", reason, expires_at, created_by, created_at)
              values (app_tenant_id(), 'page', ${input.pageId}, ${input.check}, ${reason},
                      ${input.expiresAt.toISOString()}::timestamptz,
                      coalesce(nullif(current_setting('app.impersonator_id', true), '')::uuid, app_user_id()),
                      ${now.toISOString()}::timestamptz)
              returning id, expires_at::text`
        )
      );
      await audit(tx, {
        action: 'page_check.waived',
        entity: 'landing_page',
        entityId: input.pageId,
        after: { waiverId: row!.id, check: input.check, reason, expiresAt: row!.expires_at }
      });
      return { id: row!.id, check: input.check, expiresAt: row!.expires_at };
    },
    { db: opts.db ?? getDb() }
  );
}

/** Waivers in force for one surface at `now`, by check name. Read inside the caller's tenant context. */
export async function activeWaivers(
  tx: Tx,
  surface: { kind: 'form' | 'page' | 'survey'; id: string },
  now: Date
): Promise<Map<string, string>> {
  const rows = Array.from(
    await tx.execute<{ id: string; check: string }>(
      sql`select distinct on ("check") id, "check" from page_check_waivers
           where surface_kind = ${surface.kind} and surface_id = ${surface.id}
             and expires_at > ${now.toISOString()}::timestamptz
           order by "check", expires_at desc`
    )
  );
  return new Map(rows.map((r) => [r.check, r.id]));
}
