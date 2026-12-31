import { asAgent } from '@/server/command-center/access';
import { withAgentAuth } from '@/server/command-center/route-auth';
import { getTask, updateTask } from '@/server/command-center/service';
import { ValidationError, errorResponse } from '@/server/errors';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const idSchema = z.uuid();

type Ctx = { params: Promise<{ id: string }> };

async function taskId(ctx: Ctx) {
  const parsed = idSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new ValidationError({ id: ['invalid'] });
  return parsed.data;
}

export const GET = withAgentAuth(async (_request, agent, ctx: Ctx) => {
  try {
    const id = await taskId(ctx);
    const task = await asAgent(agent, async (tx) => (await getTask(tx, id)).view);
    return Response.json({ ok: true, data: task }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
});

// Partial update. Send `status: "done"` to complete or `status: "open"` to reopen.
export const PATCH = withAgentAuth(async (request, agent, ctx: Ctx) => {
  try {
    const id = await taskId(ctx);
    const raw = await request.text();
    if (raw.length > 10_000) throw new ValidationError({ '': ['too_big'] });
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ValidationError({ '': ['invalid_json'] });
    }
    const task = await asAgent(agent, (tx, tenantId, actor) =>
      updateTask(tx, tenantId, actor, id, body)
    );
    return Response.json({ ok: true, data: task }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
});
