import { eq } from 'drizzle-orm';
import type { StaffCaller } from '../admin/users';
import { inAgency } from '../agency';
import { getDb, type Db, type Tx } from '../db/client';
import { users } from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { withTenant } from '../tenancy';
import type { AgentContext } from './agent-auth';
import type { Actor } from './types';

/** The feature flag. Off means the page, the actions and the agent API do not exist. */
export function commandCenterEnabled(): boolean {
  return getEnv().COMMAND_CENTER_ENABLED === true;
}

function requireEnabled() {
  if (!commandCenterEnabled()) throw new AppError('NOT_FOUND');
}

/** Runs fn as the signed-in admin inside the agency workspace. Anyone who is not an admin is refused. */
export async function asAdmin<T>(
  caller: StaffCaller,
  fn: (tx: Tx, tenantId: string, actor: Actor) => Promise<T>,
  opts: { db?: Db } = {}
): Promise<T> {
  requireEnabled();
  if (caller.kyneticRole !== 'admin') throw new AppError('FORBIDDEN');
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const [u] = await tx
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, caller.id))
        .limit(1);
      const label = (u?.name?.trim() || u?.email || 'Admin').slice(0, 80);
      return fn(tx, tenantId, { kind: 'user', userId: caller.id, label });
    },
    opts
  );
}

/** Runs fn as an authenticated agent. The tenant comes from the token row, never from the request. */
export async function asAgent<T>(
  agent: AgentContext,
  fn: (tx: Tx, tenantId: string, actor: Actor) => Promise<T>,
  opts: { db?: Db } = {}
): Promise<T> {
  requireEnabled();
  return withTenant(
    { tenantId: agent.tenantId, role: 'system' },
    (tx) =>
      fn(tx, agent.tenantId, { kind: 'agent', agentId: agent.tokenId, label: agent.agentName }),
    { db: opts.db ?? getDb() }
  );
}
