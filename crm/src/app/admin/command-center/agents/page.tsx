import { forbidden } from 'next/navigation';
import { isAdminKeyOwner } from '@/server/admin/admin-api-keys';
import { listAgentTokens } from '@/server/command-center/agent-auth';
import { commandCenterCaller } from '../caller';
import { AgentPanel } from './panel';

export const dynamic = 'force-dynamic';

export default async function AgentsPage() {
  const caller = await commandCenterCaller();
  if (!(await isAdminKeyOwner(caller))) forbidden();
  const tokens = await listAgentTokens(caller);
  return (
    <div className='cc'>
      <AgentPanel tokens={tokens} />
    </div>
  );
}
