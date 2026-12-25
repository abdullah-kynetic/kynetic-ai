import Link from 'next/link';
import { headers } from 'next/headers';
import { forbidden, notFound } from 'next/navigation';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { decideAdminAccess } from '@/server/admin';
import { getEnv } from '@/server/env';
import { PROBLEMS, PROBLEM_IDS, SYSTEM_NAMES, BATCH_SIZE } from '@/server/demo-generator/constants';
import { linkState } from '@/server/demo-generator/share';
import * as store from '@/server/demo-generator/store';
import { readPrefill } from '@/server/problem-scan/card';
import { withPlatform } from '@/server/tenancy';
import { createManualDemoAction, importBatchAction, readNotificationsAction } from './actions';

export const metadata = { title: 'Demo generator' };
export const dynamic = 'force-dynamic';

const field = 'w-full rounded-md border border-black/20 bg-white px-3 py-2 text-sm';
const btn = 'rounded-md bg-black px-4 py-2 text-sm font-semibold text-white';

export default async function DemoGeneratorPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!getEnv().DEMO_GENERATOR_ENABLED) notFound();
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  const sp = await searchParams;
  const msg = typeof sp.msg === 'string' ? sp.msg : undefined;
  // Hand-off from the problem scan: the problem card pre-fills name, website, metro and the system.
  const prefill = readPrefill(sp);
  const ctx = { userId: access.user.id, role: access.role };
  const { demos, notes } = await withPlatform(ctx, async (tx) => {
    await store.expireDue(tx);
    return {
      demos: await store.listDemos(tx),
      notes: await store.listNotifications(tx, { unreadOnly: true })
    };
  });
  return (
    <PageContainer>
      <div className='space-y-8'>
        <div>
          <h1 className='text-2xl font-semibold'>Demo generator</h1>
          <p className='text-sm text-neutral-600'>
            One full custom demo per business, built around its one main problem. Public data only.
            Nothing is ever sent.
          </p>
        </div>
        {msg ? (
          <p role='status' className='rounded-md border border-black/15 bg-neutral-50 p-3 text-sm'>
            {msg}
          </p>
        ) : null}
        {notes.length > 0 ? (
          <section aria-label='Notifications' className='rounded-md border border-black/15 p-4'>
            <div className='flex items-center justify-between'>
              <h2 className='font-semibold'>Notifications</h2>
              <form action={readNotificationsAction}>
                <button className='text-sm underline'>Mark all read</button>
              </form>
            </div>
            <ul className='mt-2 space-y-2 text-sm'>
              {notes.map((n) => (
                <li key={n.id}>
                  <strong>{n.title}</strong>
                  {n.link ? (
                    <>
                      {' '}
                      ·{' '}
                      <Link className='underline' href={n.link}>
                        Open
                      </Link>
                    </>
                  ) : null}
                  {n.body ? (
                    <pre className='mt-1 whitespace-pre-wrap text-xs text-neutral-600'>
                      {n.body}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className='grid gap-8 md:grid-cols-2'>
          <form action={createManualDemoAction} className='space-y-3'>
            <h2 className='font-semibold'>New demo (manual)</h2>
            {prefill.scanId ? (
              <>
                <input type='hidden' name='scanId' value={prefill.scanId} />
                <p className='rounded-md bg-neutral-50 p-2 text-xs text-neutral-700'>
                  Pre-filled from the problem scan. The scan&apos;s evidence is used for this demo.
                </p>
              </>
            ) : null}
            <label className='block text-sm'>
              Business name
              <input name='name' required defaultValue={prefill.name} className={field} />
            </label>
            <label className='block text-sm'>
              Website
              <input
                name='website'
                required
                placeholder='https://'
                defaultValue={prefill.website}
                className={field}
              />
            </label>
            <label className='block text-sm'>
              Metro
              <input
                name='metro'
                required
                placeholder='dfw'
                defaultValue={prefill.metro}
                className={field}
              />
            </label>
            <label className='block text-sm'>
              Main problem (the one system to demo)
              <select
                name='mainProblem'
                required
                defaultValue={prefill.mainProblem || undefined}
                className={field}
              >
                {PROBLEM_IDS.map((id) => (
                  <option key={id} value={id}>
                    {id}: {PROBLEMS[id].name} ({SYSTEM_NAMES[PROBLEMS[id].system]})
                  </option>
                ))}
              </select>
            </label>
            <label className='block text-sm'>
              Second problem (Loom script only, no module)
              <select name='secondProblem' defaultValue={prefill.secondProblem} className={field}>
                <option value=''>None</option>
                {PROBLEM_IDS.map((id) => (
                  <option key={id} value={id}>
                    {id}: {PROBLEMS[id].name}
                  </option>
                ))}
              </select>
            </label>
            <label className='block text-sm'>
              Owner first name (optional)
              <input name='owner' className={field} />
            </label>
            <label className='block text-sm'>
              Competitor (optional)
              <input name='competitor' className={field} />
            </label>
            <label className='block text-sm'>
              Notes (optional)
              <textarea name='notes' rows={2} className={field} />
            </label>
            <button className={btn}>Pull brand and queue the build</button>
          </form>
          <form action={importBatchAction} className='space-y-3'>
            <h2 className='font-semibold'>Import a problem-scan batch</h2>
            <p className='text-sm text-neutral-600'>
              Paste the scan JSON or the ranking CSV. Batch 1 is ranks 1 to {BATCH_SIZE}, batch 2 is
              ranks {BATCH_SIZE + 1} to {BATCH_SIZE * 2}. A business whose main problem has only
              Weak evidence is skipped, and so is any business in FL or OK.
            </p>
            <label className='block text-sm'>
              Batch number
              <input name='batch' type='number' min={1} defaultValue={1} className={field} />
            </label>
            <label className='block text-sm'>
              Scan output
              <textarea name='scan' rows={8} required className={`${field} font-mono`} />
            </label>
            <button className={btn}>Queue this batch (built one at a time)</button>
          </form>
        </section>
        <section>
          <h2 className='mb-2 font-semibold'>Demos</h2>
          {demos.length === 0 ? (
            <p className='text-sm text-neutral-600'>No demos yet.</p>
          ) : (
            <div className='overflow-x-auto'>
              <table className='w-full text-left text-sm'>
                <thead>
                  <tr className='text-neutral-500'>
                    <th className='py-1'>Business</th>
                    <th>Main problem</th>
                    <th>Status</th>
                    <th>Batch / rank</th>
                    <th>Link</th>
                  </tr>
                </thead>
                <tbody>
                  {demos.map((d) => (
                    <tr key={d.id} className='border-t border-black/10'>
                      <td className='py-1.5'>
                        <Link className='underline' href={`/admin/demo-generator/${d.id}`}>
                          {d.businessName}
                        </Link>
                        {d.isSample ? ' (sample)' : ''}
                      </td>
                      <td>
                        {d.mainProblem}: {PROBLEMS[d.mainProblem as keyof typeof PROBLEMS]?.name}
                      </td>
                      <td>{d.status}</td>
                      <td>
                        {d.batchNumber ?? '-'} / {d.scanRank ?? '-'}
                      </td>
                      <td>{linkState(d)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </PageContainer>
  );
}
