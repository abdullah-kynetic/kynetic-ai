import { asAgent } from '@/server/command-center/access';
import { withAgentAuth } from '@/server/command-center/route-auth';
import { completeTask } from '@/server/command-center/service';
import { ValidationError, errorResponse } from '@/server/errors';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

// Completing a task that is already done changes nothing and returns it.
export const POST = withAgentAuth(async (_request, agent, ctx: Ctx) => {
  try {
    const parsed = z.uuid().safeParse((await ctx.params).id);
    if (!parsed.success) throw new ValidationError({ id: ['invalid'] });
    const task = await asAgent(agent, (tx, tenantId, actor) =>
      completeTask(tx, tenantId, actor, parsed.data)
    );
    return Response.json({ ok: true, data: task }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
});
