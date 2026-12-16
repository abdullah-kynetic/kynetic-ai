import { errorResponse, AppError } from '@/server/errors';
import { getApproval } from '@/server/approvals';
import { withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-4-08. Read one approval's status. The payload is not returned: only the decision and its kind.
export const GET = withServiceAuth(
  async (_request, svc, context: { params: Promise<{ id: string }> }) => {
    try {
      const { id } = await context.params;
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError('NOT_FOUND');
      const a = await withServiceTenant(svc, (tx) => getApproval(tx, id));
      return Response.json(
        {
          ok: true,
          data: {
            id: a.id,
            kind: a.kind,
            status: a.status,
            decidedAt: a.decidedAt,
            decisionNote: a.decisionNote,
            editedPayload: a.editedPayload
          }
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'approvals:read' }
);
