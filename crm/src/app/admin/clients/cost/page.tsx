/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- scrollable table regions must be keyboard focusable (WCAG 2.1.1) */
import { headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { decideAdminAccess } from '@/server/admin';
import { AppError } from '@/server/errors';
import { costReport, listScaleRuns, type CostRow, type ScaleRun } from '@/server/platform';
import { isViewingAs } from '../../view-as-guard';
import { bytesLabel } from '../health/format';

export const dynamic = 'force-dynamic';

// SPEC-7-10 section 10: the per-client cost report for one month, read only, with the last
// load-test runs under it. A cost that depends on a missing source shows "unknown", never 0.

const UNKNOWN_HINT = 'A price or usage source is missing for this month.';

function money(cents: number | null): string {
  return cents === null ? 'unknown' : `$${(cents / 100).toFixed(2)}`;
}

function Cell({ value }: { value: string }) {
  return value === 'unknown' ? <span title={UNKNOWN_HINT}>unknown</span> : <>{value}</>;
}

function count(value: number | null): string {
  return value === null ? 'unknown' : String(value);
}

function capLabel(row: CostRow): string {
  if (row.capCents === null) return 'No cap';
  if (row.totalCostCents === null) return `${money(row.capCents)} cap`;
  return `${Math.round((row.totalCostCents / Math.max(row.capCents, 1)) * 100)}% of ${money(row.capCents)}`;
}

function CostTable({ rows }: { rows: CostRow[] }) {
  return (
    <div
      className='hidden overflow-x-auto rounded border md:block'
      tabIndex={0}
      role='region'
      aria-label='Cost per client'
    >
      <table className='w-full text-sm'>
        <thead>
          <tr className='text-left'>
            <th className='p-2'>Client</th>
            <th className='p-2'>Calls</th>
            <th className='p-2'>Minutes</th>
            <th className='p-2'>Texts</th>
            <th className='p-2'>Emails</th>
            <th className='p-2'>AI spend</th>
            <th className='p-2'>Files</th>
            <th className='p-2'>Database</th>
            <th className='p-2'>Total</th>
            <th className='p-2'>Versus cap</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.tenantId} className='border-t'>
              <td className='p-2'>{row.tenantName}</td>
              <td className='p-2'>
                <Cell value={count(row.callCount)} />
              </td>
              <td className='p-2'>
                <Cell value={count(row.callMinutes)} />
              </td>
              <td className='p-2'>
                <Cell value={count(row.smsCount)} />
              </td>
              <td className='p-2'>
                <Cell value={count(row.emailCount)} />
              </td>
              <td className='p-2'>
                <Cell value={money(row.aiCostCents)} />
              </td>
              <td className='p-2'>
                <Cell
                  value={row.storageBytes === null ? 'unknown' : bytesLabel(row.storageBytes)}
                />
              </td>
              <td className='p-2'>
                <Cell value={row.dbBytes === null ? 'unknown' : bytesLabel(row.dbBytes)} />
              </td>
              <td className='p-2'>
                <Cell value={money(row.totalCostCents)} />
              </td>
              <td className='p-2'>{capLabel(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CostCards({ rows }: { rows: CostRow[] }) {
  return (
    <ul className='grid gap-3 md:hidden' aria-label='Cost per client'>
      {rows.map((row) => (
        <li key={row.tenantId} className='rounded border p-3 text-sm'>
          <h2 className='font-medium'>{row.tenantName}</h2>
          <dl className='mt-2 grid grid-cols-2 gap-x-3 gap-y-1'>
            <dt>Calls</dt>
            <dd>
              <Cell value={count(row.callCount)} /> (<Cell value={count(row.callMinutes)} /> min)
            </dd>
            <dt>Texts</dt>
            <dd>
              <Cell value={count(row.smsCount)} />
            </dd>
            <dt>Emails</dt>
            <dd>
              <Cell value={count(row.emailCount)} />
            </dd>
            <dt>AI spend</dt>
            <dd>
              <Cell value={money(row.aiCostCents)} />
            </dd>
            <dt>Total</dt>
            <dd>
              <Cell value={money(row.totalCostCents)} />
            </dd>
            <dt>Versus cap</dt>
            <dd>{capLabel(row)}</dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

function ScaleRuns({ runs }: { runs: ScaleRun[] }) {
  return (
    <section className='grid gap-2' aria-labelledby='scale-runs-heading'>
      <h2 id='scale-runs-heading' className='text-base font-medium'>
        Load test runs
      </h2>
      {runs.length === 0 ? (
        <p>No load test has been recorded yet.</p>
      ) : (
        <ul className='grid gap-2'>
          {runs.map((run) => (
            <li key={run.id} className='rounded border p-3 text-sm'>
              <p>
                {run.runAt.slice(0, 16).replace('T', ' ')} UTC, {run.environment}, {run.scenario},{' '}
                {run.tenantCount} clients: <strong>{run.passed ? 'Passed' : 'Failed'}</strong>
              </p>
              <details>
                <summary className='min-h-11 cursor-pointer py-2'>Result details</summary>
                <pre className='overflow-x-auto text-xs whitespace-pre-wrap'>
                  {JSON.stringify(run.results, null, 2)}
                </pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function CostPage({
  searchParams
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const ctx = { userId: access.user.id, role: access.role };
  const { month } = await searchParams;
  let report: { month: string; rows: CostRow[] } | null = null;
  let badMonth = false;
  let failed = false;
  try {
    report = await costReport(ctx, month);
  } catch (error) {
    if (error instanceof AppError && error.code === 'VALIDATION_FAILED') badMonth = true;
    else failed = true;
  }
  const runs = failed ? [] : await listScaleRuns(ctx, 10).catch(() => []);
  const monthValue = report?.month.slice(0, 7) ?? month ?? '';
  const exportHref = `/api/admin/platform/cost?format=csv${monthValue ? `&month=${monthValue}` : ''}`;
  return (
    <div className='grid gap-4'>
      <PageHeader
        title='Cost and scale'
        description='What each client cost us this month, from recorded usage and size.'
        actions={
          <a className='min-h-11 rounded border px-3 py-2 text-sm' href={exportHref}>
            Download CSV
          </a>
        }
      />
      <form className='flex flex-wrap items-end gap-3' method='get'>
        <label className='grid gap-1 text-sm'>
          Month
          <input
            className='min-h-11 rounded border px-3'
            type='month'
            name='month'
            defaultValue={monthValue}
          />
        </label>
        <button className='min-h-11 rounded border px-3' type='submit'>
          Show
        </button>
      </form>
      {badMonth ? (
        <p role='alert'>Pick a real month. Nothing was changed.</p>
      ) : failed || !report ? (
        <p role='alert'>Could not load costs. Nothing was changed.</p>
      ) : report.rows.length === 0 ? (
        <p>No usage recorded for this month yet.</p>
      ) : (
        <>
          <CostTable rows={report.rows} />
          <CostCards rows={report.rows} />
        </>
      )}
      <ScaleRuns runs={runs} />
    </div>
  );
}
