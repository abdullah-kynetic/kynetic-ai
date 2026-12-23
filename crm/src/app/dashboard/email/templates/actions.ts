'use server';

import { starter, STARTERS, type StarterKey } from '@/server/email/starters';
import type { TemplateKind, TemplateProblem } from '@/server/email/template-blocks';
import {
  archiveTemplate,
  CONFLICT_MESSAGE,
  listTemplates,
  renderPreview,
  saveTemplate,
  sendTestEmail,
  TemplateError,
  type PreviewInput,
  type PreviewResult
} from '@/server/email/templates';
import { getStorage } from '@/server/adapters/storage';
import { getEnv } from '@/server/env';
import { ValidationError } from '@/server/errors';
import { uploadEmailImage } from '@/server/email/template-images';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { templatePageContext } from './shared';

// SPEC-6-05 section 5. The editor calls these from the page. Nothing here sends to customers: the only
// send is the test, which goes to the signed-in person's own address on the system stream.

const LIST = '/dashboard/email/templates';

async function editor() {
  const page = await templatePageContext();
  if (page.kind !== 'ok' || !page.canEdit) return null;
  return page;
}

const SAVE_FAILED = 'Could not save. Your changes are kept on this page.';

/** Uniqueness check on the name index raised by Postgres when a rename collides. */
function isNameTaken(err: unknown): boolean {
  const e = err as {
    code?: string;
    constraint_name?: string;
    cause?: unknown;
  } | null;
  const hit = (x: typeof e) => x?.code === '23505';
  return hit(e) || hit((e?.cause ?? null) as typeof e);
}

export type SaveResult =
  | { ok: true; version: number; savedAt: string }
  | {
      ok: false;
      message: string;
      detail?: string;
      problems: TemplateProblem[];
      conflict: boolean;
    };

export type SaveInput = {
  id: string;
  version: number;
  name: string;
  kind: TemplateKind;
  subject: string;
  preheader: string;
  blocks: unknown;
};

export async function saveTemplateAction(input: SaveInput): Promise<SaveResult> {
  const page = await editor();
  if (!page)
    return {
      ok: false,
      message: SAVE_FAILED,
      detail: 'Only the account owner can change templates.',
      problems: [],
      conflict: false
    };
  try {
    const row = await saveTemplate(page.ctx, {
      id: input.id,
      version: input.version,
      name: input.name,
      kind: input.kind,
      subject: input.subject,
      preheader: input.preheader.trim() ? input.preheader : null,
      blocks: input.blocks
    });
    revalidatePath(LIST);
    return { ok: true, version: row.version, savedAt: row.updatedAt };
  } catch (err) {
    if (err instanceof TemplateError) {
      return {
        ok: false,
        message: err.code === 'CONFLICT' ? CONFLICT_MESSAGE : SAVE_FAILED,
        detail: err.code === 'CONFLICT' ? undefined : err.message,
        problems: err.problems,
        conflict: err.code === 'CONFLICT'
      };
    }
    if (isNameTaken(err))
      return {
        ok: false,
        message: SAVE_FAILED,
        detail: 'A template with this name exists.',
        problems: [],
        conflict: false
      };
    return { ok: false, message: SAVE_FAILED, problems: [], conflict: false };
  }
}

export async function previewTemplateAction(input: PreviewInput): Promise<PreviewResult> {
  const page = await templatePageContext();
  if (page.kind !== 'ok')
    return {
      ok: false,
      problems: [{ code: 'invalid', message: 'Sign in again to preview.' }]
    };
  return renderPreview(page.ctx, input);
}

export async function sendTestTemplateAction(
  id: string
): Promise<{ ok: boolean; message: string }> {
  const page = await editor();
  if (!page) return { ok: false, message: 'Only the account owner can send a test.' };
  try {
    const { to } = await sendTestEmail(page.ctx, id);
    return { ok: true, message: `Test email sent to ${to}.` };
  } catch (err) {
    if (err instanceof TemplateError) return { ok: false, message: err.message };
    return { ok: false, message: 'The test did not send. Try again.' };
  }
}

function freeName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
  return `${base} ${Date.now()}`;
}

export async function createFromStarterAction(key: StarterKey): Promise<void> {
  const page = await editor();
  if (!page) redirect(LIST);
  if (!STARTERS.some((s) => s.key === key)) redirect(LIST);
  let target: string;
  try {
    const s = starter(key);
    const taken = new Set((await listTemplates(page.ctx)).map((t) => t.name));
    const row = await saveTemplate(page.ctx, {
      name: freeName(s.name, taken),
      kind: 'marketing',
      subject: s.subject,
      preheader: s.preheader,
      blocks: s.blocks
    });
    target = `${LIST}/${row.id}`;
  } catch (err) {
    const message = err instanceof TemplateError ? err.message : 'That did not work. Try again.';
    target = `${LIST}?error=${encodeURIComponent(message)}`;
  }
  revalidatePath(LIST);
  redirect(target);
}

export async function archiveTemplateAction(id: string): Promise<void> {
  const page = await editor();
  if (!page) redirect(LIST);
  let target = `${LIST}?saved=archived`;
  try {
    await archiveTemplate(page.ctx, id);
  } catch (err) {
    const message = err instanceof TemplateError ? err.message : 'That did not work. Try again.';
    target = `${LIST}?error=${encodeURIComponent(message)}`;
  }
  revalidatePath(LIST);
  redirect(target);
}

const UPLOAD_MESSAGES: Record<string, string> = {
  empty: 'That file is empty.',
  too_big: 'That image is over 2 MB. Use a smaller one.',
  unsupported_type: 'Use a PNG, JPEG or WebP image.',
  mime_mismatch: 'The file does not match its type. Use a PNG, JPEG or WebP image.'
};

/** SPEC-6-05-A12: upload an image for an image block. Returns the https address to put in the block. */
export async function uploadTemplateImageAction(
  form: FormData
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const page = await editor();
  if (!page) return { ok: false, message: 'Only the account owner can upload images.' };
  const file = form.get('image');
  if (!(file instanceof File)) return { ok: false, message: 'Choose an image to upload.' };
  try {
    const r = await uploadEmailImage(
      getStorage(),
      page.ctx.tenantId,
      {
        name: file.name,
        type: file.type,
        bytes: new Uint8Array(await file.arrayBuffer())
      },
      getEnv().APP_BASE_URL
    );
    return { ok: true, url: r.url };
  } catch (err) {
    if (err instanceof ValidationError) {
      const code = err.fieldErrors?.image?.[0] ?? '';
      return {
        ok: false,
        message: UPLOAD_MESSAGES[code] ?? 'Could not upload that image.'
      };
    }
    return { ok: false, message: 'Could not upload that image. Try again.' };
  }
}
