'use server';

import { AppError, errorBody, toErrorResult, type ErrorBody } from '@/server/errors';
import {
  createFormFromTemplate,
  publishForm,
  replaySubmission,
  saveFormDraft
} from '@/server/forms';
import { ModuleDisabledError } from '@/server/modules';
import { loadShellContext } from '@/server/shell';
import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';

// SPEC-5-01 and SPEC-5-03: the Forms screens' writes. The server functions check the role and module.

async function context() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) throw new AppError('UNAUTHENTICATED');
  if (!shell.tenant) throw new AppError('FORBIDDEN');
  return { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
}

function failure(err: unknown): ErrorBody {
  if (err instanceof ModuleDisabledError) return errorBody('MODULE_DISABLED');
  return toErrorResult(err).body;
}

export type CreateFormResult = { ok: true; formId: string } | ErrorBody;

export async function createFormAction(name: string): Promise<CreateFormResult> {
  try {
    const { formId } = await createFormFromTemplate(await context(), { name });
    revalidatePath('/dashboard/leads/forms');
    return { ok: true, formId };
  } catch (err) {
    return failure(err);
  }
}

export type SaveFormInput = {
  formId: string;
  name: string;
  successMessage: string;
  allowedEmbedOrigins: string[];
  definition: unknown;
};
export type SaveFormResult = { ok: true; version: number } | ErrorBody;

export async function saveFormAction(input: SaveFormInput): Promise<SaveFormResult> {
  try {
    const r = await saveFormDraft(await context(), {
      formId: input.formId,
      name: input.name,
      successMessage: input.successMessage,
      allowedEmbedOrigins: input.allowedEmbedOrigins,
      definition: input.definition
    });
    revalidatePath(`/dashboard/leads/forms/${input.formId}`);
    return { ok: true, version: r.version };
  } catch (err) {
    return failure(err);
  }
}

export type PublishFormResult = { ok: true; version: number } | ErrorBody;

/** Saves the draft first, then publishes that version, so what is on screen is what goes live. */
export async function saveAndPublishFormAction(input: SaveFormInput): Promise<PublishFormResult> {
  const saved = await saveFormAction(input);
  if (!saved.ok) return saved;
  try {
    const r = await publishForm(await context(), {
      formId: input.formId,
      expectedVersion: saved.version
    });
    revalidatePath('/dashboard/leads/forms');
    revalidatePath(`/dashboard/leads/forms/${input.formId}`);
    return { ok: true, version: r.version };
  } catch (err) {
    return failure(err);
  }
}

export type ReplayResult = { ok: true } | ErrorBody;

export async function replaySubmissionAction(
  formId: string,
  submissionId: string
): Promise<ReplayResult> {
  try {
    await replaySubmission(await context(), submissionId);
    revalidatePath(`/dashboard/leads/forms/${formId}/submissions`);
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}
