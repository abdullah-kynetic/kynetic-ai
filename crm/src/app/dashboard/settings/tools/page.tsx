import { headers } from 'next/headers';
import { stageScope } from '@/server/deals';
import { listConnections, listToolCatalog } from '@/server/tool-connections';
import { SettingsPage } from '../settings-page';
import { ToolsManager } from './tools-manager';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Connected tools' };

export default async function ToolSettingsPage() {
  const { ctx } = await stageScope(await headers());
  return (
    <SettingsPage
      pageTitle='Connected tools'
      pageDescription='Choose which of your own tools Kynetic can use for you'
    >
      <ToolsManager
        initialConnections={await listConnections(ctx)}
        initialCatalog={await listToolCatalog(ctx)}
        isOwner={ctx.role === 'owner'}
      />
    </SettingsPage>
  );
}
