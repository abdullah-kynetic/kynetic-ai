import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApi } from '@/server/security/with-api';
import { fieldScope } from '@/server/field/route-helpers';
import { addSignoff, MAX_SIGNATURE_BYTES } from '@/server/field';
import { parseJsonBody } from '@/server/validation';

export const dynamic = 'force-dynamic';

const body = z.strictObject({
  appointmentId: z.uuid(),
  signerName: z.string().max(200),
  statementText: z.string().max(2000),
  // A drawn signature as base64 PNG, or omitted for the typed name plus "I agree" alternative.
  signaturePng: z
    .string()
    .max(Math.ceil(MAX_SIGNATURE_BYTES * 1.4))
    .optional(),
  clientUuid: z.uuid(),
  deviceCreatedAt: z.iso.datetime().optional()
});

export const POST = withApi(async (request) => {
  const ctx = await fieldScope(request.headers, { write: true });
  const { signaturePng, ...rest } = await parseJsonBody(request, body, 600_000);
  const { signoff, created } = await addSignoff(ctx, {
    ...rest,
    signaturePng: signaturePng ? new Uint8Array(Buffer.from(signaturePng, 'base64')) : null
  });
  return NextResponse.json(
    { ok: true, signoff: { id: signoff.id, signedAt: signoff.signedAt }, duplicate: !created },
    { status: created ? 201 : 200 }
  );
});
