import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApi } from '@/server/security/with-api';
import { fieldScope, readBytes } from '@/server/field/route-helpers';
import { MAX_VOICE_BYTES, recordVoiceDraft } from '@/server/field';
import { parseSearchParams } from '@/server/validation';

export const dynamic = 'force-dynamic';

const query = z.strictObject({
  appointmentId: z.uuid(),
  clientUuid: z.uuid(),
  deviceCreatedAt: z.iso.datetime().optional()
});

// Returns an editable draft. It only counts once the tech confirms it (POST /api/field/notes/{id}/confirm).
export const POST = withApi(async (request) => {
  const ctx = await fieldScope(request.headers, { write: true });
  const q = parseSearchParams(new URL(request.url), query);
  const audio = await readBytes(request, MAX_VOICE_BYTES);
  const mime = (request.headers.get('content-type') ?? 'audio/webm').split(';')[0]!.trim();
  const { note } = await recordVoiceDraft(ctx, { ...q, audio, mime });
  return NextResponse.json({ ok: true, draft: { id: note.id, text: note.body, kind: note.kind } });
});
