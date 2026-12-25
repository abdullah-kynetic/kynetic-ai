import Link from 'next/link';
import { headers } from 'next/headers';
import { forbidden, notFound, redirect } from 'next/navigation';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { decideAdminAccess } from '@/server/admin';
import { getEnv } from '@/server/env';
import { problemName, type ProblemId } from '@/server/problem-scan/catalog';
import * as store from '@/server/problem-scan/store';
import { withPlatform } from '@/server/tenancy';
import { ScanProgress } from '@/components/problem-scan/scan-progress';
import { scanCsvAction, scanManualAction } from './actions';

export const metadata = { title: 'Problem scan' };
export const dynamic = 'force-dynamic';

const field = 'w-full rounded-md border border-black/20 bg-white px-3 py-2 text-sm';
const btn = 'rounded-md bg-black px-4 py-2 text-sm font-semibold text-white';
const sp1 = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export default async function ProblemScanPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!getEnv().PROBLEM_SCAN_ENABLED) notFound();
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  const sp = await searchParams;
  const msg = sp1(sp.msg);
  const prospectId = /^[0-9a-f-]{36}$/i.test(sp1(sp.prospectId)) ? sp1(sp.prospectId) : '';
  const metro = (sp1(sp.metro) || 'dfw').toLowerCase();
  const ctx = { userId: access.user.id, role: access.role };
  const data = await withPlatform(ctx, async (tx) => {
    // A prospect that already has a finished scan opens its problem card.
    if (prospectId) {
      const existing = await store.latestForProspect(tx, prospectId);
      if (existing)
        return { redirectTo: `/admin/problem-scan/${existing.id}`, rows: [], ranking: null };
    }
    const rows = await store.listScans(tx, undefined, 500);
    return { redirectTo: null, rows, ranking: store.rankScans(rows, metro) };
  });
  if (data.redirectTo || !data.ranking) redirect(data.redirectTo ?? '/admin/problem-scan');
  const { rows, ranking } = data;
  const nameOf = new Map(rows.map((r) => [r.id, r]));
  return (
    <PageContainer>
      <div className='space-y-8'>
        <div>
          <h1 className='text-2xl font-semibold'>Problem scan</h1>
          <p className='text-sm text-neutral-600'>
            Reads public pages only (GET). It never submits a form and never calls, texts or emails
            a business. Weak findings can never be the primary problem.
          </p>
        </div>
        <ScanProgress progress={store.progressOf(rows)} />
        {msg ? (
          <p role='status' className='rounded-md border border-black/15 bg-neutral-50 p-3 text-sm'>
            {msg}
          </p>
        ) : null}
        <section className='grid gap-8 md:grid-cols-2'>
          <form action={scanManualAction} className='space-y-3'>
            <h2 className='font-semibold'>Scan one business</h2>
            <input type='hidden' name='prospectId' value={prospectId} />
            <label className='block text-sm'>
              Business name
              <input name='name' required defaultValue={sp1(sp.name)} className={field} />
            </label>
            <label className='block text-sm'>
              Website
              <input
                name='website'
                required
                defaultValue={sp1(sp.website)}
                placeholder='https://'
                className={field}
              />
            </label>
            <label className='block text-sm'>
              Metro
              <input name='metro' required defaultValue={metro} className={field} />
            </label>
            <div className='grid grid-cols-2 gap-3'>
              <label className='block text-sm'>
                City
                <input name='city' defaultValue={sp1(sp.city)} className={field} />
              </label>
              <label className='block text-sm'>
                State
                <input name='state' maxLength={2} defaultValue={sp1(sp.state)} className={field} />
              </label>
              <label className='block text-sm'>
                Google rating
                <input name='rating' inputMode='decimal' className={field} />
              </label>
              <label className='block text-sm'>
                Review count
                <input name='reviewCount' inputMode='numeric' className={field} />
              </label>
            </div>
            <label className='block text-sm'>
              Phone line type
              <select name='phoneLineType' className={field} defaultValue=''>
                <option value=''>Unknown</option>
                <option value='mobile'>Mobile</option>
                <option value='landline'>Landline</option>
                <option value='voip'>VoIP</option>
              </select>
            </label>
            <label className='block text-sm'>
              Category (for example Kitchen remodeler)
              <input name='category' className={field} />
            </label>
            <details className='text-sm'>
              <summary className='cursor-pointer font-medium'>
                Optional public data already collected
              </summary>
              <div className='mt-3 space-y-3'>
                <label className='block'>
                  Competitors, one per line: name, review count, rating
                  <textarea name='competitors' rows={3} className={`${field} font-mono`} />
                </label>
                <label className='block'>
                  Reviews JSON: [{'{'}date, rating, text, ownerReply{'}'}]
                  <textarea name='reviews' rows={3} className={`${field} font-mono`} />
                </label>
                <label className='block'>
                  Profile fields JSON: photos, postsLast90d, hours, categories
                  <textarea name='gbp' rows={2} className={`${field} font-mono`} />
                </label>
                <label className='block'>
                  Meta Ad Library numbers (checked by hand) JSON: selfActiveAds, competitors
                  <textarea name='ads' rows={2} className={`${field} font-mono`} />
                </label>
                <label className='block'>
                  Registration year
                  <input name='registeredYear' inputMode='numeric' className={field} />
                </label>
              </div>
            </details>
            <button className={btn}>Scan this business</button>
          </form>
          <form action={scanCsvAction} className='space-y-3'>
            <h2 className='font-semibold'>Scan lead rows (CSV)</h2>
            <p className='text-sm text-neutral-600'>
              Paste a header line plus rows. Up to 60 per paste (a whole metro). They are queued and
              scanned one at a time; progress shows above. FL, OK and AM-1 Roofing are refused.
            </p>
            <label className='block text-sm'>
              Default metro
              <input name='metro' defaultValue={metro} className={field} />
            </label>
            <label className='block text-sm'>
              Lead rows
              <textarea name='csv' rows={10} required className={`${field} font-mono`} />
            </label>
            <button className={btn}>Scan these rows</button>
          </form>
        </section>
        <section aria-label='Metro ranking'>
          <h2 className='mb-1 font-semibold'>Metro ranking: {metro}</h2>
          <p className='mb-2 text-xs text-neutral-600'>
            Size score x problem clarity. Batch 1 is ranks 1 to 5. Top 5 first, then ranks 6 to 30.
          </p>
          {ranking.top30.length === 0 ? (
            <p className='text-sm text-neutral-600'>Nothing ranked yet.</p>
          ) : (
            <table className='w-full text-left text-sm'>
              <thead>
                <tr className='text-neutral-500'>
                  <th className='py-1'>Rank</th>
                  <th>Batch</th>
                  <th>Business</th>
                  <th>Primary problem</th>
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                {ranking.top30.map((r) => (
                  <tr
                    key={r.id}
                    className={`border-t border-black/10 ${r.rank! <= 5 ? 'font-medium' : ''}`}
                  >
                    <td className='py-1.5'>{r.rank}</td>
                    <td>{r.batch}</td>
                    <td>
                      <Link className='underline' href={`/admin/problem-scan/${r.id}`}>
                        {r.name}
                      </Link>
                    </td>
                    <td>
                      {r.mainProblem}{' '}
                      {r.mainProblem !== 'no provable problem yet'
                        ? problemName(r.mainProblem as ProblemId)
                        : ''}
                    </td>
                    <td>{r.metroRankScore.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {ranking.unranked.length ? (
            <details className='mt-4 text-sm'>
              <summary className='cursor-pointer'>Not ranked ({ranking.unranked.length})</summary>
              <ul className='mt-2 space-y-1'>
                {ranking.unranked.map((r) => (
                  <li key={r.id}>
                    <Link className='underline' href={`/admin/problem-scan/${r.id}`}>
                      {r.name}
                    </Link>{' '}
                    (
                    {r.fitPassed
                      ? 'no provable problem yet'
                      : `fit gate: ${(nameOf.get(r.id)?.fitReasons ?? []).join(', ') || 'not passed'}`}
                    )
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
        <section>
          <h2 className='mb-2 font-semibold'>All scans</h2>
          <ul className='space-y-1 text-sm'>
            {rows.slice(0, 50).map((r) => (
              <li key={r.id}>
                <Link className='underline' href={`/admin/problem-scan/${r.id}`}>
                  {r.businessName}
                </Link>{' '}
                · {r.metro} · {r.status}
                {r.mainProblem ? ` · ${r.mainProblem}` : ''}
              </li>
            ))}
            {rows.length === 0 ? <li className='text-neutral-600'>No scans yet.</li> : null}
          </ul>
        </section>
      </div>
    </PageContainer>
  );
}
