import 'server-only';
import { NextResponse } from 'next/server';
import { exportCsv } from '@/server/data-viewer';
import { AppError, ValidationError } from '@/server/errors';
import { resolveViewerCtx, type ViewerScope } from './context';
import { parseViewerParams } from './params';

/** GET handler for the audited CSV export. Capped, role gated and watermarked in `exportCsv`. */
export async function handleExport(req: Request, scope: ViewerScope): Promise<Response> {
  const url = new URL(req.url);
  const sp: Record<string, string | string[]> = {};
  for (const k of new Set(url.searchParams.keys())) sp[k] = url.searchParams.getAll(k);
  const ctx = await resolveViewerCtx(scope, url.searchParams.get('tenant') ?? undefined);
  if (!ctx) return new NextResponse('Not signed in', { status: 401 });
  const { input } = parseViewerParams(sp);
  if (!input) return new NextResponse('Pick a table first', { status: 400 });
  try {
    const out = await exportCsv(ctx, input);
    return new NextResponse(out.csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${out.filename}"`,
        'cache-control': 'no-store'
      }
    });
  } catch (e) {
    if (e instanceof ValidationError) return new NextResponse('Invalid filters', { status: 400 });
    if (e instanceof AppError) return new NextResponse('Not allowed', { status: 403 });
    throw e;
  }
}
