import { ActionButtons, PolicyForm } from '@/components/money/collections-panel';
import { actionCanDecide, actionLabel } from '@/components/money/billing-screens';
import { longDate } from '@/components/money/format';
import { NoAccess } from '@/components/ui/states';
import { StatusPill } from '@/components/ui/status-pill';
import { getCollectionPolicy, listCollectionCases } from '@/server/collections';
import { getEnv } from '@/server/env';
import { moneyPageContext } from '@/server/money/page';
import { moduleSatisfied, type ModuleKey } from '@/server/modules/keys';
import { loadShellContext } from '@/server/shell';
import { cookies, headers } from 'next/headers';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Overdue reminders',
  robots: { index: false, follow: false }
};

// SPEC-3-09. Reminders for the client's own overdue invoices. Every one after the first waits here for the owner.
export default async function CollectionsPage() {
  const { on, ctx, isOwner } = await moneyPageContext('invoices');
  if (!on)
    return (
      <NoAccess
        title='Invoices are not switched on.'
        description='Ask your Kynetic contact to switch this on for your business.'
      />
    );
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  const collectionsOn =
    !!shell &&
    moduleSatisfied(
      {
        keys: new Set<ModuleKey>(shell.modules.keys),
        crmLevel: shell.modules.crmLevel
      },
      { module: 'collections' }
    );
  if (!collectionsOn)
    return (
      <NoAccess
        title='Overdue reminders are not switched on.'
        description='Ask your Kynetic contact to switch this on for your business.'
      />
    );
  const [cases, policy] = await Promise.all([
    listCollectionCases(ctx),
    isOwner ? getCollectionPolicy(ctx) : Promise.resolve(null)
  ]);
  const sendOn = getEnv().COLLECTIONS_SEND_ENABLED;
  return (
    <div className='grid gap-4'>
      <h2 className='text-lg font-medium'>Overdue reminders</h2>
      {!sendOn ? (
        <p className='bg-secondary rounded-md p-3 text-sm'>
          Sending is off. Reminders are drafted here for you to read, and nothing goes to a
          customer.
        </p>
      ) : null}
      {cases.length === 0 ? (
        <p className='bg-card text-muted-foreground rounded-xl border p-6 text-sm'>
          No overdue invoices have reminders yet.
        </p>
      ) : (
        <ul className='grid gap-3'>
          {cases.map((c) => (
            <li key={c.id} className='bg-card grid gap-2 rounded-xl border p-4'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <span className='font-medium'>Opened {longDate(c.openedAt)}</span>
                <StatusPill tone='neutral'>{c.status}</StatusPill>
              </div>
              {c.actions.map((a) => (
                <div key={a.id} className='grid gap-1 border-t pt-2 text-sm'>
                  <span className='text-muted-foreground'>
                    Reminder {a.step} by {a.channel}: {actionLabel(a.status)}
                  </span>
                  <p>{a.body}</p>
                  {a.warning ? <p className='text-sm'>{a.warning}</p> : null}
                  {isOwner && actionCanDecide(a.status) ? <ActionButtons id={a.id} /> : null}
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
      {policy ? (
        <section className='bg-card grid gap-2 rounded-xl border p-4'>
          <h3 className='font-medium'>Reminder rules</h3>
          <PolicyForm policy={policy} />
        </section>
      ) : null}
    </div>
  );
}
