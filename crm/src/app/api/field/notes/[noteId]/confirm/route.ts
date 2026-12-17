import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApi } from '@/server/security/with-api';
import { fieldScope } from '@/server/field/route-helpers';
import { confirmVoiceNote } from '@/server/field';
import { parseInput, parseJsonBody } from '@/server/validation';

export const dynamic = 'force-dynamic';

export const POST = withApi(
  async (request, { params }: { params: Promise<{ noteId: string }> }) => {
    const ctx = await fieldScope(request.headers, { write: true });
    const { noteId } = await params;
    const { body } = await parseJsonBody(request, z.strictObject({ body: z.string().max(10_000) }));
    const note = await confirmVoiceNote(ctx, {
      noteId: parseInput(z.uuid(), noteId),
      body
    });
    return NextResponse.json({ ok: true, note: { id: note.id, kind: note.kind } });
  }
);
