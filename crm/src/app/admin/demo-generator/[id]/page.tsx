import Link from 'next/link';
import { headers } from 'next/headers';
import { forbidden, notFound } from 'next/navigation';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { decideAdminAccess } from '@/server/admin';
import { getEnv } from '@/server/env';
import { PROBLEMS } from '@/server/demo-generator/constants';
import { customValuesSchema } from '@/server/demo-generator/custom-values';
import { demoOutputsSchema } from '@/server/demo-generator/outputs';
import { linkState, shareKey } from '@/server/demo-generator/share';
import * as store from '@/server/demo-generator/store';
import { withPlatform } from '@/server/tenancy';
import { demoAction } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Demo' };

const field = 'rounded-md border border-black/20 bg-white px-3 py-2 text-sm';
const btn = 'rounded-md border border-black/30 bg-white px-3 py-1.5 text-sm font-medium';

function Op({
  id,
  op,
  children,
  danger
}: {
  id: string;
  op: string;
  children: string;
  danger?: boolean;
}) {
  return (
    <form action={demoAction}>
      <input type='hidden' name='id' value={id} />
      <input type='hidden' name='op' value={op} />
      <button className={`${btn} ${danger ? 'text-red-700' : ''}`}>{children}</button>
    </form>
  );
}

export default async function DemoAdminPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ msg?: string }>;
}) {
  if (!getEnv().DEMO_GENERATOR_ENABLED) notFound();
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  const { id } = await params;
  const { msg } = await searchParams;
  const data = await withPlatform({ userId: access.user.id, role: access.role }, async (tx) => {
    const demo = await store.getDemo(tx, id);
    if (!demo) return null;
    return { demo, views: await store.viewSummary(tx, id), jobs: await store.listJobs(tx, id) };
  });
  if (!data) notFound();
  const { demo, views, jobs } = data;
  const values = customValuesSchema.safeParse(demo.customValues);
  const outputs = demoOutputsSchema.safeParse(demo.outputs);
  const link = `/demo/${shareKey(demo.slug, demo.shareToken)}`;
  const base = getEnv().APP_BASE_URL.replace(/\/$/, '');
  return (
    <PageContainer>
      <div className='space-y-6'>
        <p className='text-sm'>
          <Link className='underline' href='/admin/demo-generator'>
            All demos
          </Link>
        </p>
        <h1 className='text-2xl font-semibold'>{demo.businessName}</h1>
        {msg ? (
          <p role='status' className='rounded-md border border-black/15 bg-neutral-50 p-3 text-sm'>
            {msg}
          </p>
        ) : null}
        <dl className='grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2'>
          <dt className='text-neutral-500'>Status</dt>
          <dd>
            {demo.status}
            {demo.status === 'needs_brand_review'
              ? ' (brand check was low; fix the brand below, then resume)'
              : ''}
          </dd>
          <dt className='text-neutral-500'>Main problem</dt>
          <dd>
            {demo.mainProblem}: {PROBLEMS[demo.mainProblem as keyof typeof PROBLEMS]?.name}
          </dd>
          <dt className='text-neutral-500'>Second problem</dt>
          <dd>{demo.secondProblem ?? 'none'} (Loom script only)</dd>
          <dt className='text-neutral-500'>Batch / rank</dt>
          <dd>
            {demo.batchNumber ?? '-'} / {demo.scanRank ?? '-'}
          </dd>
          <dt className='text-neutral-500'>Brand check</dt>
          <dd>
            {demo.brandConfidence ?? 'not run'}
            {demo.brandReason ? `: ${demo.brandReason}` : ''}
          </dd>
          <dt className='text-neutral-500'>Share link</dt>
          <dd className='break-all'>
            {base}
            {link} ({linkState(demo)}; ends {new Date(demo.expiresAt).toLocaleString('en-US')})
          </dd>
          <dt className='text-neutral-500'>Views</dt>
          <dd>
            {views.total} total
            {views.lastViewedAt
              ? `, last ${new Date(views.lastViewedAt).toLocaleString('en-US')}`
              : ''}
            {Object.keys(views.byDevice).length
              ? ` (${Object.entries(views.byDevice)
                  .map(([k, v]) => `${k} ${v}`)
                  .join(', ')})`
              : ''}
          </dd>
          <dt className='text-neutral-500'>Jobs</dt>
          <dd>
            {jobs
              .map((j) => `${j.status} (attempt ${j.attempts}${j.error ? `: ${j.error}` : ''})`)
              .join('; ') || 'none'}
          </dd>
        </dl>
        <div className='flex flex-wrap gap-2'>
          {demo.status === 'ready' && linkState(demo) === 'live' ? (
            <a className={btn} href={link} target='_blank' rel='noreferrer'>
              Open share page
            </a>
          ) : null}
          <Op id={id} op='build_now'>
            Build now (deterministic, no worker)
          </Op>
          {demo.status === 'needs_brand_review' ? (
            <Op id={id} op='resume'>
              Resume the build
            </Op>
          ) : null}
          {demo.revokedAt ? (
            <Op id={id} op='unrevoke'>
              Restore link
            </Op>
          ) : (
            <Op id={id} op='revoke' danger>
              Revoke link
            </Op>
          )}
          <Op id={id} op='archive' danger>
            Archive
          </Op>
        </div>
        <section className='grid gap-6 md:grid-cols-2'>
          <form action={demoAction} className='space-y-2'>
            <input type='hidden' name='id' value={id} />
            <input type='hidden' name='op' value='expiry' />
            <h2 className='font-semibold'>Link lifetime</h2>
            <label className='block text-sm'>
              Live for how many days from now
              <input
                name='days'
                type='number'
                min={1}
                max={365}
                defaultValue={30}
                className={`${field} ml-2 w-24`}
              />
            </label>
            <button className={btn}>Set</button>
          </form>
          <form action={demoAction} className='space-y-2'>
            <input type='hidden' name='id' value={id} />
            <input type='hidden' name='op' value='loom' />
            <h2 className='font-semibold'>Loom link</h2>
            <input
              name='loomUrl'
              defaultValue={demo.loomUrl ?? ''}
              placeholder='https://'
              className={`${field} w-full`}
            />
            <button className={btn}>Save</button>
          </form>
        </section>
        {values.success ? (
          <form action={demoAction} className='space-y-2' encType='multipart/form-data'>
            <input type='hidden' name='id' value={id} />
            <input type='hidden' name='op' value='brand' />
            <h2 className='font-semibold'>Brand (manual override)</h2>
            <div className='flex flex-wrap items-center gap-3 text-sm'>
              <span
                aria-hidden
                className='inline-block h-8 w-8 rounded border border-black/20'
                style={{ background: values.data.business.colors.primary }}
              />
              <label>
                Name{' '}
                <input name='name' defaultValue={values.data.business.name} className={field} />
              </label>
              <label>
                Main color{' '}
                <input
                  name='primary'
                  defaultValue={values.data.business.colors.primary}
                  className={`${field} w-28`}
                />
              </label>
              <label>
                Accent{' '}
                <input
                  name='accent'
                  defaultValue={values.data.business.colors.accent}
                  className={`${field} w-28`}
                />
              </label>
              <label>
                Logo file{' '}
                <input
                  name='logo'
                  type='file'
                  accept='image/png,image/jpeg,image/webp,image/gif,image/svg+xml'
                />
              </label>
            </div>
            <ul className='text-xs text-neutral-600'>
              {Object.entries(values.data.brand_sources).map(([k, v]) => (
                <li key={k}>
                  {k}: {v}
                </li>
              ))}
            </ul>
            <button className={btn}>Save brand</button>
          </form>
        ) : null}
        <section>
          <h2 className='font-semibold'>Problem card</h2>
          <pre className='mt-1 max-h-72 overflow-auto rounded-md bg-neutral-50 p-3 text-xs'>
            {JSON.stringify(demo.problemCard, null, 2)}
          </pre>
        </section>
        <section>
          <h2 className='font-semibold'>Build brief</h2>
          <pre className='mt-1 max-h-96 overflow-auto whitespace-pre-wrap rounded-md bg-neutral-50 p-3 text-xs'>
            {demo.buildBrief}
          </pre>
        </section>
        {outputs.success ? (
          <section className='space-y-3'>
            <h2 className='font-semibold'>Loom script</h2>
            <pre className='whitespace-pre-wrap rounded-md bg-neutral-50 p-3 text-xs'>
              {outputs.data.loomScript}
            </pre>
            <h2 className='font-semibold'>Loom checklist</h2>
            <ol className='list-decimal pl-5 text-sm'>
              {outputs.data.loomChecklist.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ol>
            {outputs.data.placeholders.length ? (
              <>
                <h2 className='font-semibold'>Placeholders</h2>
                <ul className='list-disc pl-5 text-sm'>
                  {outputs.data.placeholders.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        ) : null}
        <section>
          <h2 className='font-semibold'>Build log</h2>
          <pre className='mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-neutral-50 p-3 text-xs'>
            {demo.buildLog || 'Empty.'}
          </pre>
        </section>
      </div>
    </PageContainer>
  );
}
