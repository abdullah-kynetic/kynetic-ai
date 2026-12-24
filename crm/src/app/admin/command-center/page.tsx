import { asAdmin } from '@/server/command-center/access';
import { loadKeyNumbers } from '@/server/command-center/key-numbers';
import { loadLinkOptions } from '@/server/command-center/link-options';
import { listTasks, refillTemplates } from '@/server/command-center/service';
import { commandCenterCaller } from './caller';
import { KeyNumbersCard } from './key-numbers-card';
import { TaskBoard } from './task-board';

export const dynamic = 'force-dynamic';

export default async function CommandCenterPage() {
  const caller = await commandCenterCaller();
  // Repeating tasks refill on their own in the background job; this also catches up on open, so the
  // lists are never behind the clock.
  const lists = await asAdmin(caller, async (tx, tenantId) => {
    await refillTemplates(tx, tenantId);
    return listTasks(tx);
  });
  const [numbers, linkOptions] = await Promise.all([
    loadKeyNumbers(caller),
    loadLinkOptions(caller)
  ]);
  return (
    <div className='cc'>
      <KeyNumbersCard numbers={numbers} />
      <TaskBoard lists={lists} linkOptions={linkOptions} />
    </div>
  );
}
