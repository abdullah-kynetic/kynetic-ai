import { headers } from 'next/headers';
import { stageScope } from '@/server/deals';
import { listConnections, listToolCatalog } from '@/server/tool-connections';
import { SettingsPage } from '../settings-page';
import { ToolsManager } from './tools-manager';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Connected tools' };

// The connect callback sends the browser back here with ?connect=done|pending|failed (T4-B2).
const CONNECT_NOTICES: Record<string, string> = {
  done: 'Your tool is connected.',
  pending: 'We are still waiting for the tool to confirm the connection. Check back in a minute.',
  failed: 'The connection could not be confirmed. Try Connect again.'
};

export default async function ToolSettingsPage({
  searchParams
}: {
  searchParams: Promise<{ connect?: string }>;
}) {
  const { ctx } = await stageScope(await headers());
  const notice = CONNECT_NOTICES[(await searchParams).connect ?? ''];
  return (
    <SettingsPage
      pageTitle='Connected tools'
      pageDescription='Choose which of your own tools Kynetic can use for you'
    >
      {notice ? (
        <p role='status' className='bg-card mb-4 rounded-lg border p-3 text-sm'>
          {notice}
        </p>
      ) : null}
      <ToolsManager
        initialConnections={await listConnections(ctx)}
        initialCatalog={await listToolCatalog(ctx)}
        isOwner={ctx.role === 'owner'}
      />
    </SettingsPage>
  );
}
