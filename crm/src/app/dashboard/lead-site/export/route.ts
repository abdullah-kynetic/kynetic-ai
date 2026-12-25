import {
  loadProofReport,
  currentPeriod,
  proofReportCsv,
  proofReportHtml
} from '@/server/lead-sites';
import { loadShellContext } from '@/server/shell';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { cookies, headers } from 'next/headers';

export const dynamic = 'force-dynamic';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])-01$/;

// The monthly proof report as a standalone page or a CSV. Same access as the lead site screen.
export async function GET(request: Request) {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell?.tenant) return new Response('Not found', { status: 404 });
  const url = new URL(request.url);
  const p = url.searchParams.get('period');
  const period = p && PERIOD.test(p) ? p : currentPeriod();
  const report = await loadProofReport(
    { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role },
    period
  );
  if (!report) return new Response('Not found', { status: 404 });
  const csv = url.searchParams.get('format') === 'csv';
  return new Response(csv ? proofReportCsv(report) : proofReportHtml(report), {
    headers: {
      'Content-Type': csv ? 'text/csv; charset=utf-8' : 'text/html; charset=utf-8',
      'Content-Disposition': csv
        ? `attachment; filename="proof-report-${period.slice(0, 7)}.csv"`
        : 'inline',
      'Cache-Control': 'no-store'
    }
  });
}
