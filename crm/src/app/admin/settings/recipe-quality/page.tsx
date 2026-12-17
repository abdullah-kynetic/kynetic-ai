import { headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/states';
import { decideAdminAccess } from '@/server/admin';
import {
  recipeQualityView,
  type RecipeQualityReport,
  type RecipeQualityRow
} from '@/server/agents';
import { approveAction, revokeAction } from './actions';

export const metadata = { title: 'Recipe quality' };
export const dynamic = 'force-dynamic';

// SPEC-4-09 section 10: per recipe version, its evaluation reports (pass rate, failed cases with
// reasons, model, date) and its approval, with Approve and Revoke for Kynetic admins.

const ERRORS: Record<string, string> = {
  forbidden: 'Only a Kynetic admin can approve or revoke a recipe.',
  below_threshold: 'This version did not pass its evaluation and cannot be approved.',
  stale_report: 'The recipe or its model changed since this report. Run the evaluation again.',
  report_mismatch: 'That report is for another recipe version.',
  unknown_recipe: 'No such recipe version.',
  not_found: 'No such evaluation report.',
  failed: 'That did not work. Try again.'
};
const SAVED: Record<string, string> = {
  approved: 'Recipe version approved. New runs may use it.',
  revoked: 'Approval revoked. New runs of this version stop at once.'
};

const pct = (r: number) => `${Math.round(r * 1000) / 10}%`;
const day = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));

function ApprovalBadge({ row }: { row: RecipeQualityRow }) {
  if (row.approval.state === 'approved')
    return <Badge variant='success'>Approved {day(row.approval.at)}</Badge>;
  if (row.approval.state === 'revoked')
    return <Badge variant='error'>Revoked {day(row.approval.at)}</Badge>;
  return <Badge variant='neutral'>Not approved</Badge>;
}

function ReportCard({
  row,
  report,
  canDecide
}: {
  row: RecipeQualityRow;
  report: RecipeQualityReport;
  canDecide: boolean;
}) {
  const passing = report.complete && report.passedThreshold;
  const approvable = canDecide && passing && report.current;
  return (
    <li className='flex flex-col gap-2 rounded-md border p-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='font-medium'>
          {pct(report.rate)} passed ({report.passed} of {report.total}), needs{' '}
          {pct(report.threshold)}
        </p>
        <Badge variant={passing ? 'success' : 'error'}>
          {!report.complete ? 'Incomplete' : passing ? 'Passing' : 'Failing'}
        </Badge>
      </div>
      <p className='text-muted-foreground text-sm break-words'>
        Model {report.model}, run {day(report.createdAt)}
        {report.current ? '' : '. Out of date: the prompt, tools or model changed since.'}
      </p>
      {report.failed.length ? (
        <details>
          <summary className='min-h-11 cursor-pointer py-2 text-sm font-medium'>
            {report.failed.length} failed {report.failed.length === 1 ? 'case' : 'cases'}
          </summary>
          <ul className='flex flex-col gap-1 text-sm'>
            {report.failed.map((f) => (
              <li key={f.id} className='break-words'>
                <span className='font-medium'>{f.id}:</span>{' '}
                {f.reasons.length ? f.reasons.join('; ') : 'no reason recorded'}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {approvable && row.approval.state !== 'approved' ? (
        <form action={approveAction}>
          <input type='hidden' name='recipeKey' value={row.key} />
          <input type='hidden' name='recipeVersion' value={row.version} />
          <input type='hidden' name='reportId' value={report.id} />
          <Button type='submit'>Approve this version</Button>
        </form>
      ) : null}
    </li>
  );
}

export default async function RecipeQualityPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  const query = await searchParams;
  const canDecide = access.role === 'admin';
  const rows = await recipeQualityView({ userId: access.user.id, role: access.role });

  return (
    <PageContainer
      pageTitle='Recipe quality'
      pageDescription='How each AI recipe did on its test cases, and whether it is approved to run'
    >
      {query.error && ERRORS[query.error] ? (
        <p
          role='alert'
          className='border-destructive text-destructive mb-4 rounded-[var(--radius-card)] border p-3 text-sm'
        >
          {ERRORS[query.error]}
        </p>
      ) : null}
      {query.saved && SAVED[query.saved] ? (
        <p role='status' className='mb-4 rounded-[var(--radius-card)] border p-3 text-sm'>
          {SAVED[query.saved]}
        </p>
      ) : null}
      {!canDecide ? (
        <p role='status' className='mb-4 rounded-[var(--radius-card)] border p-3 text-sm'>
          You can look. Only a Kynetic admin can approve or revoke a recipe.
        </p>
      ) : null}
      <div className='flex flex-col gap-6'>
        {rows.map((row) => (
          <section
            key={`${row.key}-${row.version}`}
            aria-label={`${row.label}, version ${row.version}`}
            className='bg-card flex flex-col gap-3 rounded-[var(--radius-card)] border p-4 md:p-6'
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h2 className='text-lg font-semibold'>
                {row.label}, version {row.version}
              </h2>
              <ApprovalBadge row={row} />
            </div>
            <p className='text-sm break-words'>
              {row.model ? `Model now: ${row.model}` : 'No model chosen yet, so it cannot run.'}
            </p>
            {row.reports.length === 0 ? (
              <EmptyState
                title='No report yet'
                description='Not approved. Run the evaluation for this version first.'
              />
            ) : (
              <ul className='flex flex-col gap-2' aria-label='Evaluation reports, newest first'>
                {row.reports.map((r) => (
                  <ReportCard key={r.id} row={row} report={r} canDecide={canDecide} />
                ))}
              </ul>
            )}
            {canDecide && row.approval.state === 'approved' ? (
              <form action={revokeAction}>
                <input type='hidden' name='recipeKey' value={row.key} />
                <input type='hidden' name='recipeVersion' value={row.version} />
                <Button type='submit' variant='destructive'>
                  Revoke approval
                </Button>
              </form>
            ) : null}
          </section>
        ))}
      </div>
    </PageContainer>
  );
}
