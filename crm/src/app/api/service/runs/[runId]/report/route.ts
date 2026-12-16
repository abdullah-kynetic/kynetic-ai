import { AppError, errorResponse, RateLimitedError, ValidationError } from '@/server/errors';
import { getDb } from '@/server/db/client';
import { MAX_REPORT_BYTES, reportServiceRun } from '@/server/service-api';
import { consumeRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import {
  auditService,
  idempotentResponse,
  runIdempotent,
  withServiceAuth
} from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-4-S1-04. n8n posts step reports and a finish report for one run. Steps are append-only, payloads
// are redacted before storage, and status only moves forward. Client tokens with `runs:write` only.
export const POST = withServiceAuth(
  async (request, svc, context: { params: Promise<{ runId: string }> }) => {
    try {
      if (!svc.tokenId) {
        return errorResponse(new AppError('FORBIDDEN', { message: 'Client tokens only.' }));
      }
      const limit = await consumeRateLimit(getDb(), RATE_LIMITS.serviceRunReport, svc.tenantId);
      if (!limit.allowed) return errorResponse(new RateLimitedError(limit.retryAfterSeconds));
      const { runId } = await context.params;
      const raw = await request.text();
      if (Buffer.byteLength(raw) > MAX_REPORT_BYTES) {
        throw new AppError('PAYLOAD_TOO_LARGE', { message: 'Report is over 256 KB.' });
      }
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new ValidationError({ '': ['invalid_json'] });
      }
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const data = await reportServiceRun(tx, svc, runId, json);
        await auditService(tx, svc, {
          action: 'service.run_report',
          entity: 'run',
          entityId: runId,
          after: { route: 'POST /api/service/runs/{runId}/report', status: data.status }
        });
        return { status: 200, body: { ok: true, data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'runs:write' }
);
