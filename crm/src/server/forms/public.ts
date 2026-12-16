import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { getEnv } from '../env';
import { withSystem } from '../tenancy';
import { formDefinitionSchema, type FormDefinition } from './definition';

// SPEC-5-01 public side. Browsers reach form data only through the public_form() database function.

export type PublicWording = {
  id: string;
  key: string;
  version: number;
  channel: 'phone_call' | 'sms' | 'email';
  text: string;
  textSha256: string;
};
export type PublicForm = {
  tenantId: string;
  formId: string;
  slug: string;
  name: string;
  successMessage: string;
  redirectUrl: string | null;
  allowedEmbedOrigins: string[];
  versionId: string;
  version: number;
  definition: FormDefinition;
  wordings: PublicWording[];
};

type Row = {
  tenant_id: string;
  form_id: string;
  slug: string;
  name: string;
  success_message: string;
  redirect_url: string | null;
  allowed_embed_origins: string[];
  version_id: string;
  version: number;
  definition: unknown;
  wordings: PublicWording[];
};

export function formsPublicEnabled(): boolean {
  return getEnv().FORMS_PUBLIC_ENABLED === true;
}

/** Null for unknown, draft, archived, suspended or module-off forms, so the page cannot tell them apart. */
export async function loadPublicForm(
  by: { formId?: string; tenantSlug?: string; formSlug?: string },
  opts: { db?: Db } = {}
): Promise<PublicForm | null> {
  const rows = (await withSystem(
    (tx) =>
      tx.execute(
        sql`select * from public_form(${by.formId ?? null}::uuid, ${by.tenantSlug ?? ''}, ${by.formSlug ?? ''})`
      ),
    opts
  )) as unknown as Row[];
  const r = rows[0];
  if (!r) return null;
  const definition = formDefinitionSchema.safeParse(r.definition);
  if (!definition.success) return null;
  return {
    tenantId: r.tenant_id,
    formId: r.form_id,
    slug: r.slug,
    name: r.name,
    successMessage: r.success_message,
    redirectUrl: r.redirect_url,
    allowedEmbedOrigins: r.allowed_embed_origins,
    versionId: r.version_id,
    version: r.version,
    definition: definition.data,
    wordings: r.wordings
  };
}

// The `_t` render token proves when the page was loaded (fill-time check) without a database row.
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const secret = () => getEnv().BETTER_AUTH_SECRET;
const mac = (formId: string, ms: number) =>
  createHmac('sha256', secret()).update(`form-render:${formId}:${ms}`).digest('base64url');

export function issueRenderToken(formId: string, now: Date = new Date()): string {
  return `${now.getTime()}.${mac(formId, now.getTime())}`;
}

/** Returns the page-load time, or null for a forged, malformed or expired (over 2 hours) token. */
export function readRenderToken(formId: string, token: string | undefined, now: Date): Date | null {
  const [ms, sig] = (token ?? '').split('.');
  const t = Number(ms);
  if (!sig || !Number.isFinite(t)) return null;
  const want = Buffer.from(mac(formId, t));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (now.getTime() - t > TOKEN_TTL_MS || t > now.getTime() + 60_000) return null;
  return new Date(t);
}
