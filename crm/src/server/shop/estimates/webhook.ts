import { randomBytes } from 'node:crypto';
import { getDb, getWorkerDb, type Db } from '../../db/client';
import { AppError, errorResponse, RateLimitedError } from '../../errors';
import { LEAD_WEBHOOK_IP_RULE } from '../../leads';
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyLeadSignature } from '../../leads/signature';
import { ModuleDisabledError, moduleDisabledResponse } from '../../modules';
import { readTenantSecret, writeTenantSecret } from '../../secrets';
import { clientIp } from '../../security/with-api';
import { consumeRateLimit } from '../../security/rate-limit';
import { parseInput } from '../../validation';
import { ESTIMATE_BODY_MAX_BYTES, estimatePayloadSchema } from './schema';
import { estimateIntakeEnabled, ingestEstimate } from './ingest';

// `POST /api/hooks/estimates/:tenantKey`. Same signing scheme as the lead webhook (HMAC-SHA256 over
// `${timestamp}.${rawBody}`), with its own secret so a lead secret never opens estimate intake.

export const ESTIMATE_SECRET = {
  provider: 'estimate_intake',
  name: 'signing_secret'
} as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function issueEstimateWebhookSecret(
  tenantId: string,
  opts: { db?: Db } = {}
): Promise<string> {
  const secret = randomBytes(32).toString('base64url');
  await writeTenantSecret(opts.db ?? getWorkerDb(), { tenantId, ...ESTIMATE_SECRET }, secret);
  return secret;
}

async function readCappedBody(request: Request, maxBytes: number): Promise<string> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new AppError('VALIDATION_FAILED');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function handleEstimateIntake(
  request: Request,
  tenantKey: string,
  opts: { db?: Db; workerDb?: Db; now?: Date; enabled?: boolean } = {}
): Promise<Response> {
  // Flag off: indistinguishable from a route that does not exist.
  if (!(opts.enabled ?? estimateIntakeEnabled())) throw new AppError('NOT_FOUND');
  const db = opts.db ?? getDb();
  const workerDb = opts.workerDb ?? getWorkerDb();
  const now = opts.now ?? new Date();

  const ip = await consumeRateLimit(db, LEAD_WEBHOOK_IP_RULE, clientIp(request), now);
  if (!ip.allowed) throw new RateLimitedError(ip.retryAfterSeconds);

  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > ESTIMATE_BODY_MAX_BYTES) throw new AppError('VALIDATION_FAILED');
  const rawBody = await readCappedBody(request, ESTIMATE_BODY_MAX_BYTES);

  const tenantId = UUID.test(tenantKey) ? tenantKey.toLowerCase() : null;
  const secret = tenantId
    ? await readTenantSecret(workerDb, { tenantId, ...ESTIMATE_SECRET })
    : null;
  const verified = verifyLeadSignature({
    secret: secret ?? randomBytes(32).toString('base64url'),
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
    rawBody,
    now
  });
  if (!tenantId || !secret || !verified)
    throw new AppError('UNAUTHENTICATED', { message: 'Invalid signature.' });

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw new AppError('VALIDATION_FAILED', {
      fieldErrors: { '': ['invalid_json'] }
    });
  }
  const estimate = parseInput(estimatePayloadSchema, json);
  try {
    const r = await ingestEstimate({ tenantId, role: 'system' }, estimate, {
      db: workerDb,
      now,
      enabled: true
    });
    return Response.json(
      {
        ok: true,
        data: { status: r.created ? 'created' : 'updated', dealId: r.dealId }
      },
      { status: 200 }
    );
  } catch (e) {
    if (e instanceof ModuleDisabledError) return moduleDisabledResponse(e);
    throw e;
  }
}

export async function estimateIntakeResponse(
  request: Request,
  tenantKey: string
): Promise<Response> {
  try {
    return await handleEstimateIntake(request, tenantKey);
  } catch (e) {
    return errorResponse(e);
  }
}
