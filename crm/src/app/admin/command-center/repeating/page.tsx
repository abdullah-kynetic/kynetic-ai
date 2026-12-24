import { asAdmin } from '@/server/command-center/access';
import { loadLinkOptions } from '@/server/command-center/link-options';
import { listTemplates } from '@/server/command-center/service';
import { commandCenterCaller } from '../caller';
import { RepeatingPanel } from './panel';

export const dynamic = 'force-dynamic';

export default async function RepeatingPage() {
  const caller = await commandCenterCaller();
  const [templates, linkOptions] = await Promise.all([
    asAdmin(caller, (tx) => listTemplates(tx)),
    loadLinkOptions(caller)
  ]);
  return (
    <div className='cc'>
      <RepeatingPanel templates={templates} linkOptions={linkOptions} />
    </div>
  );
}
