import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApi } from '@/server/security/with-api';
import { fieldScope } from '@/server/field/route-helpers';
import { getVisitDetail } from '@/server/field';
import { parseInput } from '@/server/validation';

export const dynamic = 'force-dynamic';

export const GET = withApi(
  async (request, { params }: { params: Promise<{ appointmentId: string }> }) => {
    const ctx = await fieldScope(request.headers);
    const { appointmentId } = await params;
    const detail = await getVisitDetail(ctx, parseInput(z.uuid(), appointmentId));
    return NextResponse.json(detail, { headers: { 'Cache-Control': 'private, no-store' } });
  }
);
