import { headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { rebillApproveState, runLabel } from '@/components/money/billing-screens';
import { RunActions } from '@/components/money/rebill-actions';
import { decideAdminAccess } from '@/server/admin';
import { getRebillRuns, listRebillRules } from '@/server/billing/rebill';
import { formatMinor } from '@/server/billing/rebill-math';
import { getEnv } from '@/server/env';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Usage rebilling',
  robots: { index: false, follow: false }
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// SPEC-3-08. Admin only. Month previews for one client, with the rule behind them and every line explained.
export default async function RebillingPage({
  searchParams
}: {
  searchParams: Promise<{ tenantId?: string }>;
}) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  const admin = { userId: access.user.id, via: 'session' as const };
  const flagOn = getEnv().USAGE_REBILL_ENABLED;
  const { tenantId } = await searchParams;
  const valid = tenantId && UUID.test(tenantId) ? tenantId : null;
  const [rules, runs] = valid
    ? await Promise.all([
        listRebillRules(admin, { tenantId: valid }),
        getRebillRuns(admin, { tenantId: valid })
      ])
    : [[], []];
  return (
    <div className='space-y-6'>
      <PageHeader
        title='Usage rebilling'
        description='What each client used, what it cost us, and what a rule would bill.'
      />
      {!flagOn ? (
        <p className='bg-secondary rounded-md p-3 text-sm'>
          Usage billing is off. You can read previews here, but nothing can be approved or sent to
          Stripe.
        </p>
      ) : null}
      <form className='flex flex-wrap items-end gap-2 text-sm' method='get'>
        <label className='grid gap-1'>
          Client id
          <input
            name='tenantId'
            defaultValue={tenantId ?? ''}
            className='bg-secondary h-11 w-80 rounded-md px-2'
          />
        </label>
        <button
          type='submit'
          className='bg-primary text-primary-foreground min-h-11 rounded-md px-4'
        >
          Show
        </button>
      </form>
      {tenantId && !valid ? <p>That is not a client id.</p> : null}
      {valid ? (
        <>
          <section className='grid gap-2'>
            <h2 className='font-medium'>Rules</h2>
            {rules.length === 0 ? (
              <p>No rules. Nothing is billed for this client.</p>
            ) : (
              <ul className='grid gap-1 text-sm'>
                {rules.map((r) => (
                  <li key={r.id}>
                    {r.text} ({r.active ? 'active' : 'not active'})
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className='grid gap-3'>
            <h2 className='font-medium'>Months</h2>
            {runs.length === 0 ? (
              <p>No months yet.</p>
            ) : (
              runs.map((r) => {
                const state = rebillApproveState(r, flagOn);
                return (
                  <article key={r.id} className='bg-card grid gap-2 rounded-lg border p-3'>
                    <div className='flex flex-wrap justify-between gap-2'>
                      <span className='font-medium'>{r.period}</span>
                      <span>
                        {runLabel(r.status)}: {formatMinor(BigInt(r.totalMinor))}
                      </span>
                    </div>
                    <ul className='text-muted-foreground grid gap-1 text-sm'>
                      {r.lines.map((l) => (
                        <li key={l.id}>{l.explanation}</li>
                      ))}
                    </ul>
                    {r.status === 'preview' ? (
                      <RunActions
                        runId={r.id}
                        tenantId={valid}
                        totalLabel={formatMinor(BigInt(r.totalMinor))}
                        canApprove={state === 'ok' || state === 'needs_ack'}
                        needsAck={state === 'needs_ack'}
                      />
                    ) : null}
                  </article>
                );
              })
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
