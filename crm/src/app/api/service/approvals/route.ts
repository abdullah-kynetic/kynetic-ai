import { errorResponse, ValidationError } from '@/server/errors';
import { requestApproval, requestApprovalSchema } from '@/server/approvals';
import {
  auditService,
  idempotentResponse,
  runIdempotent,
  withServiceAuth
} from '@/server/service-auth';
import { parseInput } from '@/server/validation';
import { withServiceTenant } from '@/server/service-auth';
import { approvals } from '@/server/db/schema';
import { desc, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

// SPEC-4-08. List approvals (status only; payloads stay in the portal).
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const status = new URL(request.url).searchParams.get('status');
      const rows = await withServiceTenant(svc, (tx) =>
        tx
          .select({
            id: approvals.id,
            kind: approvals.kind,
            summary: approvals.summary,
            status: approvals.status,
            createdAt: approvals.createdAt,
            expiresAt: approvals.expiresAt
          })
          .from(approvals)
          .where(
            status && ['pending', 'approved', 'rejected', 'expired', 'cancelled'].includes(status)
              ? eq(approvals.status, status)
              : undefined
          )
          .orderBy(desc(approvals.createdAt))
          .limit(100)
      );
      return Response.json({ ok: true, data: rows }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'approvals:read' }
);

// SPEC-4-08. n8n asks a person to approve something. A connection can request, never decide.
export const POST = withServiceAuth(
  async (request, svc) => {
    try {
      const raw = await request.text();
      if (raw.length > 40_000) throw new ValidationError({ '': ['too_big'] });
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new ValidationError({ '': ['invalid_json'] });
      }
      const input = parseInput(requestApprovalSchema, json);
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const { approval, created } = await requestApproval(tx, svc.tenantId, input);
        await auditService(tx, svc, {
          action: 'service.approval_request',
          entity: 'approval',
          entityId: approval.id,
          after: { route: 'POST /api/service/approvals', kind: approval.kind }
        });
        return {
          status: created ? 201 : 200,
          body: {
            ok: true,
            data: { id: approval.id, status: approval.status, kind: approval.kind }
          }
        };
      });
      return idempotentResponse(result);
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'approvals:write' }
);
