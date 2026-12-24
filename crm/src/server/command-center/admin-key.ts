import type { Tx } from '../db/client';
import { AppError } from '../errors';
import { requireAgency } from '../service-api/agency';
import type { ServiceContext } from '../service-auth/authenticate';
import { commandCenterEnabled } from './access';
import type { Actor } from './types';

/**
 * The owner's admin key acting on the task list (the MCP server's route). Flag off: not found. The key
 * must name the agency workspace, and the actor in the change log is the owner behind the key, labelled
 * so a change made through MCP is told apart from one made in the browser.
 */
export async function adminKeyActor(tx: Tx, svc: ServiceContext): Promise<Actor> {
  if (!commandCenterEnabled()) throw new AppError('NOT_FOUND');
  const caller = await requireAgency(tx, svc);
  return { kind: 'user', userId: caller.id, label: 'Admin via MCP' };
}
