import { NextResponse } from 'next/server';
import { moveCollectionCase } from '@/server/collections';
import { AppError } from '@/server/errors';
import { idParam, moneyScope, noStore } from '@/server/money/api';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';
const MOVES = ['pause', 'dispute', 'resume', 'close'] as const;

// SPEC-3-09. Owner only: pause, dispute, resume or close a case. Pause, dispute and close cancel waiting reminders.
export const POST = withApi(
  async (request, { params }: { params: Promise<{ id: string; move: string }> }) => {
    const { ctx } = await moneyScope(request, { write: true });
    const { id, move } = await params;
    if (!(MOVES as readonly string[]).includes(move)) throw new AppError('NOT_FOUND');
    const data = await moveCollectionCase(ctx, idParam(id), move as (typeof MOVES)[number]);
    return NextResponse.json({ ok: true, data }, { headers: noStore });
  }
);
