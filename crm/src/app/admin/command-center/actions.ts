'use server';

import { revalidatePath } from 'next/cache';
import { asAdmin } from '@/server/command-center/access';
import { issueAgentToken, revokeAgentToken } from '@/server/command-center/agent-auth';
import {
  completeTask,
  createTask,
  createTemplate,
  deleteTask,
  deleteTemplate,
  reorderTasks,
  updateTask,
  updateTemplate
} from '@/server/command-center/service';
import { HORIZONS, type Horizon } from '@/server/command-center/types';
import { AppError } from '@/server/errors';
import { commandCenterCaller } from './caller';

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };

function fail(error: unknown, fallback: string): { ok: false; message: string } {
  if (error instanceof AppError) {
    if (error.code === 'VALIDATION_FAILED' || error.code === 'CONFLICT')
      return { ok: false, message: error.message };
    if (error.code === 'FORBIDDEN')
      return { ok: false, message: 'Only the portal owner can do that.' };
    if (error.code === 'NOT_FOUND') return { ok: false, message: 'That item no longer exists.' };
  }
  return { ok: false, message: fallback };
}

async function run<T>(fallback: string, fn: () => Promise<T>): Promise<Result<{ value: T }>> {
  try {
    const value = await fn();
    revalidatePath('/admin/command-center', 'layout');
    return { ok: true, value };
  } catch (error) {
    return fail(error, fallback);
  }
}

export async function createTaskAction(input: unknown) {
  const caller = await commandCenterCaller();
  return run('The task could not be added.', () =>
    asAdmin(caller, (tx, tenantId, actor) => createTask(tx, tenantId, actor, input))
  );
}

export async function updateTaskAction(id: string, input: unknown) {
  const caller = await commandCenterCaller();
  return run('The task could not be saved.', () =>
    asAdmin(caller, (tx, tenantId, actor) => updateTask(tx, tenantId, actor, id, input))
  );
}

export async function completeTaskAction(id: string, done: boolean) {
  const caller = await commandCenterCaller();
  return run('The task could not be updated.', () =>
    asAdmin(caller, (tx, tenantId, actor) =>
      done
        ? completeTask(tx, tenantId, actor, id)
        : updateTask(tx, tenantId, actor, id, { status: 'open' })
    )
  );
}

export async function deleteTaskAction(id: string) {
  const caller = await commandCenterCaller();
  return run('The task could not be removed.', () =>
    asAdmin(caller, (tx, tenantId, actor) => deleteTask(tx, tenantId, actor, id))
  );
}

export async function reorderTasksAction(horizon: string, ids: string[]) {
  const caller = await commandCenterCaller();
  if (!(HORIZONS as readonly string[]).includes(horizon))
    return { ok: false as const, message: 'Unknown list.' };
  return run('The order could not be saved.', () =>
    asAdmin(caller, (tx, tenantId, actor) =>
      reorderTasks(tx, tenantId, actor, horizon as Horizon, ids)
    )
  );
}

export async function createTemplateAction(input: unknown) {
  const caller = await commandCenterCaller();
  return run('The repeating task could not be added.', () =>
    asAdmin(caller, (tx, tenantId, actor) => createTemplate(tx, tenantId, actor, input))
  );
}

export async function updateTemplateAction(id: string, input: unknown) {
  const caller = await commandCenterCaller();
  return run('The repeating task could not be saved.', () =>
    asAdmin(caller, (tx, tenantId, actor) => updateTemplate(tx, tenantId, actor, id, input))
  );
}

export async function deleteTemplateAction(id: string) {
  const caller = await commandCenterCaller();
  return run('The repeating task could not be stopped.', () =>
    asAdmin(caller, (tx, tenantId, actor) => deleteTemplate(tx, tenantId, actor, id))
  );
}

/** Returns the raw token once. It is shown on screen and never stored or logged. */
export async function issueAgentTokenAction(agentName: string) {
  const caller = await commandCenterCaller();
  try {
    const issued = await issueAgentToken(caller, agentName);
    revalidatePath('/admin/command-center/agents');
    return { ok: true as const, id: issued.id, token: issued.token };
  } catch (error) {
    return fail(error, 'The token could not be issued.');
  }
}

export async function revokeAgentTokenAction(id: string) {
  const caller = await commandCenterCaller();
  try {
    await revokeAgentToken(caller, id);
    revalidatePath('/admin/command-center/agents');
    return { ok: true as const };
  } catch (error) {
    return fail(error, 'The token could not be revoked.');
  }
}
