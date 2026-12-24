import { notFound } from 'next/navigation';
import { agencyCaller } from '../agency/caller';
import { commandCenterEnabled } from '@/server/command-center/access';

/** Admin only, never while viewing as a client, and only with the flag on. Anything else is refused. */
export async function commandCenterCaller() {
  if (!commandCenterEnabled()) notFound();
  return agencyCaller();
}
