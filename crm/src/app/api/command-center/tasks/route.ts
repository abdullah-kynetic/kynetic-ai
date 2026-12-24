import { asAgent } from '@/server/command-center/access';
import { withAgentAuth } from '@/server/command-center/route-auth';
import {
  createTask,
  listCompleted,
  listTasks,
  refillTemplates
} from '@/server/command-center/service';
import { ValidationError, errorResponse } from '@/server/errors';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };

async function jsonBody(request: Request) {
  const raw = await request.text();
  if (raw.length > 10_000) throw new ValidationError({ '': ['too_big'] });
  try {
    return JSON.parse(raw);
  } catch {
    throw new ValidationError({ '': ['invalid_json'] });
  }
}

// Open tasks in the Today, This week and This month lists. `?status=done` returns the newest completions
// instead. An agent token with the tasks scope only; every call is limited to that one task list.
export const GET = withAgentAuth(async (request, agent) => {
  try {
    const url = new URL(request.url);
    const data = await asAgent(agent, async (tx, tenantId) => {
      await refillTemplates(tx, tenantId);
      if (url.searchParams.get('status') === 'done') return { done: await listCompleted(tx) };
      return listTasks(tx);
    });
    return Response.json({ ok: true, data }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
});

export const POST = withAgentAuth(async (request, agent) => {
  try {
    const body = await jsonBody(request);
    const task = await asAgent(agent, (tx, tenantId, actor) =>
      createTask(tx, tenantId, actor, body)
    );
    return Response.json({ ok: true, data: task }, { status: 201, headers });
  } catch (error) {
    return errorResponse(error);
  }
});
