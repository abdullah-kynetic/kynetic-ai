import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApi } from '@/server/security/with-api';
import { fieldScope } from '@/server/field/route-helpers';
import { addNote } from '@/server/field';
import { parseJsonBody } from '@/server/validation';

export const dynamic = 'force-dynamic';

const body = z.strictObject({
  appointmentId: z.uuid(),
  body: z.string().max(10_000),
  clientUuid: z.uuid(),
  deviceCreatedAt: z.iso.datetime().optional()
});

export const POST = withApi(async (request) => {
  const ctx = await fieldScope(request.headers, { write: true });
  const input = await parseJsonBody(request, body);
  const { note, created } = await addNote(ctx, input);
  // A duplicate client_uuid returns the original row with 200 and writes nothing.
  return NextResponse.json(
    {
      ok: true,
      note: { id: note.id, kind: note.kind, createdAt: note.createdAt },
      duplicate: !created
    },
    { status: created ? 201 : 200 }
  );
});
