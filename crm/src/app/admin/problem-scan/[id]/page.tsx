import Link from 'next/link';
import { headers } from 'next/headers';
import { forbidden, notFound } from 'next/navigation';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { ProblemCardView } from '@/components/problem-scan/problem-card-view';
import { decideAdminAccess } from '@/server/admin';
import { getEnv } from '@/server/env';
import { PROBLEM_IDS, problemName } from '@/server/problem-scan/catalog';
import * as store from '@/server/problem-scan/store';
import type { Findings } from '@/server/problem-scan/types';
import { withPlatform } from '@/server/tenancy';
import { rescanAction } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Problem card' };

export default async function ScanPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ msg?: string }>;
}) {
  if (!getEnv().PROBLEM_SCAN_ENABLED) notFound();
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  const { id } = await params;
  const { msg } = await searchParams;
  const data = await withPlatform({ userId: access.user.id, role: access.role }, async (tx) => {
    const row = await store.getScan(tx, id);
    if (!row) return null;
    const withRank = await store.cardWithRank(tx, id);
    return { row, card: withRank?.card ?? null };
  });
  if (!data) notFound();
  const { row, card } = data;
  const findings = row.findings as unknown as Findings;
  const signals = row.signals as Record<
    string,
    { status?: string; note?: string; checkedAt?: string }
  >;
  return (
    <PageContainer>
      <div className='space-y-6'>
        <Link className='text-sm underline' href='/admin/problem-scan'>
          Back to problem scan
        </Link>
        {msg ? (
          <p role='status' className='rounded-md border border-black/15 bg-neutral-50 p-3 text-sm'>
            {msg}
          </p>
        ) : null}
        {row.status === 'failed' ? (
          <p role='alert' className='rounded-md border border-red-300 bg-red-50 p-3 text-sm'>
            The scan failed: {row.error}
          </p>
        ) : null}
        {card ? (
          <ProblemCardView card={card} demoGeneratorOn={getEnv().DEMO_GENERATOR_ENABLED} />
        ) : null}
        {row.prospectId ? (
          <p className='text-sm'>
            Saved on prospect record <code>{row.prospectId}</code>.
          </p>
        ) : null}
        <form action={rescanAction}>
          <input type='hidden' name='id' value={row.id} />
          <button className='rounded-md border border-black/30 px-3 py-1.5 text-sm font-medium'>
            Scan again (public reads only)
          </button>
        </form>
        {row.status === 'done' ? (
          <section>
            <h2 className='mb-2 font-semibold'>All 14 problems</h2>
            <table className='w-full text-left text-sm'>
              <thead>
                <tr className='text-neutral-500'>
                  <th className='py-1'>Problem</th>
                  <th>Found</th>
                  <th>Severity</th>
                  <th>Evidence</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {PROBLEM_IDS.map((pid) => {
                  const f = findings[pid];
                  return (
                    <tr key={pid} className='border-t border-black/10 align-top'>
                      <td className='py-1.5'>
                        {pid} {problemName(pid)}
                      </td>
                      <td>{f.found}</td>
                      <td>{f.severity}</td>
                      <td>{f.strength}</td>
                      <td>{f.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <h2 className='mb-2 mt-6 font-semibold'>Collectors</h2>
            <ul className='space-y-1 text-sm'>
              {Object.entries(signals).map(([k, s]) => (
                <li key={k}>
                  {k}: {s.status} ({s.checkedAt}){s.note ? `, ${s.note}` : ''}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </PageContainer>
  );
}
