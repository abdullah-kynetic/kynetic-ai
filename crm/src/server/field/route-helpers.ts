import { getDb } from '../db/client';
import { clientUserScope } from '../pwa/scope';
import { enforceRateLimit, RATE_LIMITS } from '../security/rate-limit';
import { ValidationError } from '../errors';
import { requireFieldMode } from './service';

/** Signed-in owner or staff, field mode on, and for writes the 60 per minute per user limit. */
export async function fieldScope(headers: Headers, opts: { write?: boolean } = {}) {
  const ctx = await clientUserScope(headers, opts.write ? 'tenant_data.write' : 'tenant_data.read');
  await requireFieldMode(ctx);
  if (opts.write) await enforceRateLimit(getDb(), RATE_LIMITS.fieldWrite, ctx.userId);
  return ctx;
}

/** A body of raw bytes with a hard cap, read without trusting content-length alone. */
export async function readBytes(request: Request, max: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > max) throw new ValidationError({ '': ['too_big'] });
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > max) throw new ValidationError({ '': ['too_big'] });
  return bytes;
}
