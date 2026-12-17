/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- scrollable table regions must be keyboard focusable (WCAG 2.1.1) */
import { headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { decideAdminAccess } from '@/server/admin';
import { platformCopy, storageReport, type StorageRow } from '@/server/platform';
import { isViewingAs } from '../../view-as-guard';
import { bytesLabel } from '../health/format';

export const dynamic = 'force-dynamic';

// SPEC-7-08 A4/A5: the nightly size snapshot per client, as of a date, with a CSV download.

export default async function DbSizePage({
  searchParams
}: {
  searchParams: Promise<{ asOf?: string }>;
}) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const { asOf } = await searchParams;
  let report: { asOf: string | null; enabled: boolean; rows: StorageRow[] } | null = null;
  let badDate = false;
  try {
    report = await storageReport({ userId: access.user.id, role: access.role }, asOf);
  } catch (error) {
    badDate = Boolean(asOf);
    report = null;
    if (!badDate) throw error;
  }
  const totals = (report?.rows ?? []).filter((row) => row.table === '_total');
  const exportHref = `/api/admin/platform/storage/export${report?.asOf ? `?asOf=${report.asOf}` : ''}`;
  return (
    <div className='grid gap-4'>
      <PageHeader
        title='Database size'
        description='Rows and approximate bytes per client from the nightly snapshot.'
        actions={
          <a className='min-h-11 rounded border px-3 py-2 text-sm' href={exportHref}>
            Download CSV
          </a>
        }
      />
      {report && !report.enabled && <p role='status'>{platformCopy('snapshotsOff')}</p>}
      <form className='flex flex-wrap items-end gap-3' method='get'>
        <label className='grid gap-1 text-sm'>
          As of
          <input
            className='min-h-11 rounded border px-3'
            type='date'
            name='asOf'
            defaultValue={report?.asOf ?? ''}
          />
        </label>
        <button className='min-h-11 rounded border px-3' type='submit'>
          Show
        </button>
      </form>
      {badDate ? (
        <p role='alert'>Pick a real date. Nothing was changed.</p>
      ) : totals.length === 0 ? (
        <p>No size snapshot yet.</p>
      ) : (
        <div
          className='overflow-x-auto rounded border'
          tabIndex={0}
          role='region'
          aria-label='Database size per client'
        >
          <table className='w-full text-sm'>
            <thead>
              <tr className='text-left'>
                <th className='p-2'>Client</th>
                <th className='p-2'>Taken</th>
                <th className='p-2'>Rows</th>
                <th className='p-2'>Database</th>
                <th className='p-2'>Files</th>
              </tr>
            </thead>
            <tbody>
              {totals.map((row) => (
                <tr key={row.tenantId} className='border-t'>
                  <td className='p-2'>{row.tenantName}</td>
                  <td className='p-2'>{row.takenAt.slice(0, 10)}</td>
                  <td className='p-2'>{row.rows}</td>
                  <td className='p-2'>{bytesLabel(row.approxBytes)}</td>
                  <td className='p-2'>
                    {row.storageBytes === null ? 'unknown' : bytesLabel(row.storageBytes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
