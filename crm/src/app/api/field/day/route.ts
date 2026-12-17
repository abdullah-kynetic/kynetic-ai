import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { fieldScope } from '@/server/field/route-helpers';
import { getVisitsForDay } from '@/server/pwa/read-models';
import { ValidationError } from '@/server/errors';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request) => {
  const ctx = await fieldScope(request.headers);
  const date = new URL(request.url).searchParams.get('date') ?? undefined;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError({ date: ['invalid'] });
  return NextResponse.json(await getVisitsForDay(ctx, date), {
    headers: { 'Cache-Control': 'private, no-store' }
  });
});
