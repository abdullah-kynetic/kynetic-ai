import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { formFiles, formSubmissions, formVersions, forms, tenants } from '../db/schema';
import { AppError } from '../errors';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { saveFormDraft } from './builder';
import { formDefinitionSchema, publishProblems, type FormDefinition } from './definition';
import { listFormSubmissions, replayFormSubmission, SUBMISSION_STATUSES } from './submissions';
import { listConsentWordings } from './wording';

// SPEC-5-01 section 10 and SPEC-5-03 section 10: what the portal's Forms and Submissions screens read.
// Everything runs as the signed-in member, so row level security decides which rows exist.

/** The starting point offered on an empty Forms screen. */
export const REMODELER_LEAD_TEMPLATE = {
  fields: [
    { key: 'name', type: 'text', label: 'Your name', required: true, mapsTo: 'firstName' },
    { key: 'phone', type: 'phone', label: 'Phone', required: true, mapsTo: 'phone' },
    { key: 'email', type: 'email', label: 'Email', mapsTo: 'email' },
    {
      key: 'project',
      type: 'select',
      label: 'What is the project?',
      mapsTo: 'projectType',
      options: [
        { value: 'kitchen', label: 'Kitchen' },
        { value: 'bathroom', label: 'Bathroom' },
        { value: 'addition', label: 'Addition' },
        { value: 'other', label: 'Something else' }
      ]
    },
    { key: 'city', type: 'text', label: 'City', mapsTo: 'address.city' },
    { key: 'details', type: 'textarea', label: 'Tell us about it', mapsTo: 'message' }
  ],
  logic: [],
  consent: { blocks: [] },
  antispam: { minFillSeconds: 3, challenge: 'off' }
} as const;

export { publishProblemText } from '@/lib/forms/messages';

export function canEditForms(role: TenantContextInput['role']): boolean {
  return role === 'owner' || role === 'admin';
}

async function tenantSlug(tx: Parameters<Parameters<typeof withTenant>[1]>[0], tenantId: string) {
  const [t] = await tx
    .select({ slug: tenants.slug })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return t?.slug ?? null;
}

export type FormListRow = {
  id: string;
  slug: string;
  name: string;
  status: string;
  publishedVersion: number | null;
  draftVersion: number | null;
  submissions30d: number;
  updatedAt: Date;
};

export async function listForms(
  ctx: TenantContextInput,
  opts: { db?: Db; now?: Date } = {}
): Promise<{ tenantSlug: string | null; rows: FormListRow[] }> {
  await requireModule(ctx, 'forms', opts);
  const since = new Date((opts.now ?? new Date()).getTime() - 30 * 86_400_000).toISOString();
  return withTenant(
    ctx,
    async (tx) => {
      const list = await tx
        .select()
        .from(forms)
        .where(isNull(forms.archivedAt))
        .orderBy(desc(forms.updatedAt));
      const ids = list.map((f) => f.id);
      const versions = ids.length
        ? await tx
            .select({
              formId: formVersions.formId,
              id: formVersions.id,
              version: formVersions.version,
              publishedAt: formVersions.publishedAt
            })
            .from(formVersions)
            .where(inArray(formVersions.formId, ids))
        : [];
      const counts = ids.length
        ? await tx
            .select({ formId: formSubmissions.formId, n: sql<number>`count(*)::int` })
            .from(formSubmissions)
            .where(and(inArray(formSubmissions.formId, ids), gte(formSubmissions.createdAt, since)))
            .groupBy(formSubmissions.formId)
        : [];
      const rows = list.map((f) => {
        const mine = versions.filter((v) => v.formId === f.id);
        const live = mine.find((v) => v.id === f.publishedVersionId);
        const draft = mine
          .filter((v) => !v.publishedAt)
          .toSorted((a, b) => b.version - a.version)[0];
        return {
          id: f.id,
          slug: f.slug,
          name: f.name,
          status: f.status,
          publishedVersion: live?.version ?? null,
          draftVersion: draft?.version ?? null,
          submissions30d: counts.find((c) => c.formId === f.id)?.n ?? 0,
          updatedAt: new Date(f.updatedAt)
        };
      });
      return { tenantSlug: await tenantSlug(tx, ctx.tenantId), rows };
    },
    opts
  );
}

export type FormEditorData = {
  tenantSlug: string | null;
  form: {
    id: string;
    slug: string;
    name: string;
    status: string;
    successMessage: string;
    allowedEmbedOrigins: string[];
  };
  version: number;
  isDraft: boolean;
  publishedVersion: number | null;
  definition: FormDefinition;
  problems: string[];
  wordings: { key: string; channel: string; version: number; text: string }[];
};

export async function getFormEditor(
  ctx: TenantContextInput,
  formId: string,
  opts: { db?: Db } = {}
): Promise<FormEditorData> {
  await requireModule(ctx, 'forms', opts);
  if (!/^[0-9a-f-]{36}$/i.test(formId)) throw new AppError('NOT_FOUND');
  const data = await withTenant(
    ctx,
    async (tx) => {
      const [form] = await tx
        .select()
        .from(forms)
        .where(and(eq(forms.id, formId), isNull(forms.archivedAt)))
        .limit(1);
      if (!form) throw new AppError('NOT_FOUND');
      const versions = await tx
        .select()
        .from(formVersions)
        .where(eq(formVersions.formId, form.id))
        .orderBy(desc(formVersions.version));
      const latest = versions[0];
      if (!latest) throw new AppError('NOT_FOUND');
      const live = versions.find((v) => v.id === form.publishedVersionId);
      return { form, latest, live, tenantSlug: await tenantSlug(tx, ctx.tenantId) };
    },
    opts
  );
  const definition = formDefinitionSchema.parse(data.latest.definition);
  const all = await listConsentWordings(ctx, {}, opts);
  const latestByKey = new Map<string, (typeof all)[number]>();
  for (const w of all) if (!latestByKey.has(w.key)) latestByKey.set(w.key, w);
  return {
    tenantSlug: data.tenantSlug,
    form: {
      id: data.form.id,
      slug: data.form.slug,
      name: data.form.name,
      status: data.form.status,
      successMessage: data.form.successMessage,
      allowedEmbedOrigins: data.form.allowedEmbedOrigins
    },
    version: data.latest.version,
    isDraft: !data.latest.publishedAt,
    publishedVersion: data.live?.version ?? null,
    definition,
    problems: publishProblems(definition),
    wordings: [...latestByKey.values()].map((w) => ({
      key: w.key,
      channel: w.channel,
      version: w.version,
      text: w.text
    }))
  };
}

function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return s.length >= 3 ? s : `form-${s}`.replace(/-+$/, '') || 'form';
}

/** Makes a new form from the remodeler lead template, with a slug that is free in this business. */
export async function createFormFromTemplate(
  ctx: TenantContextInput,
  input: { name: string },
  opts: { db?: Db } = {}
): Promise<{ formId: string }> {
  if (!canEditForms(ctx.role)) throw new AppError('FORBIDDEN');
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new AppError('VALIDATION_FAILED', { fieldErrors: { name: ['required'] } });
  await requireModule(ctx, 'forms', opts);
  const base = slugify(name);
  const taken = await withTenant(
    ctx,
    async (tx) =>
      new Set(
        (
          await tx
            .select({ slug: forms.slug })
            .from(forms)
            .where(and(isNull(forms.archivedAt), sql`${forms.slug} like ${`${base}%`}`))
        ).map((r) => r.slug)
      ),
    opts
  );
  let slug = base.length < 3 ? 'form' : base;
  for (let i = 2; taken.has(slug); i++) slug = `${base.slice(0, 55)}-${i}`;
  const { formId } = await saveFormDraft(
    ctx,
    { slug, name, definition: REMODELER_LEAD_TEMPLATE },
    opts
  );
  return { formId };
}

const text = (v: unknown) => (typeof v === 'string' && v ? v : null);

export type SubmissionRow = {
  id: string;
  status: (typeof SUBMISSION_STATUSES)[number];
  createdAt: Date;
  name: string | null;
  phone: string | null;
  email: string | null;
  contactId: string | null;
  errorCode: string | null;
  files: { id: string; name: string | null; scanStatus: string; purged: boolean }[];
};

/** Newest first, 50 a page. `before` is the last row's time for the next page. */
export async function listSubmissionsForForm(
  ctx: TenantContextInput,
  formId: string,
  filter: { status?: string; before?: string } = {},
  opts: { db?: Db } = {}
): Promise<{ formName: string; rows: SubmissionRow[]; hasMore: boolean }> {
  await requireModule(ctx, 'forms', opts);
  if (!/^[0-9a-f-]{36}$/i.test(formId)) throw new AppError('NOT_FOUND');
  const status = (SUBMISSION_STATUSES as readonly string[]).includes(filter.status ?? '')
    ? (filter.status as SubmissionRow['status'])
    : undefined;
  return withTenant(
    ctx,
    async (tx) => {
      const [form] = await tx
        .select({ name: forms.name })
        .from(forms)
        .where(eq(forms.id, formId))
        .limit(1);
      if (!form) throw new AppError('NOT_FOUND');
      const list = await listFormSubmissions(tx, {
        formId,
        status,
        before:
          filter.before && !Number.isNaN(Date.parse(filter.before)) ? filter.before : undefined,
        limit: 51
      });
      const page = list.slice(0, 50);
      const ids = page.map((r) => r.id);
      const files = ids.length
        ? await tx
            .select({
              id: formFiles.id,
              submissionId: formFiles.submissionId,
              name: formFiles.originalName,
              scanStatus: formFiles.scanStatus,
              purgedAt: formFiles.purgedAt
            })
            .from(formFiles)
            .where(inArray(formFiles.submissionId, ids))
            .orderBy(formFiles.createdAt)
        : [];
      return {
        formName: form.name,
        hasMore: list.length > 50,
        rows: page.map((r) => {
          const values = (r.values ?? {}) as Record<string, unknown>;
          return {
            id: r.id,
            status: r.status as SubmissionRow['status'],
            createdAt: new Date(r.createdAt),
            name: text(values.name) ?? text(values.firstName),
            phone: text(values.phone),
            email: text(values.email),
            contactId: r.contactId,
            errorCode: r.errorCode,
            files: files
              .filter((f) => f.submissionId === r.id)
              .map((f) => ({
                id: f.id,
                name: f.name,
                scanStatus: f.scanStatus,
                purged: f.purgedAt !== null
              }))
          };
        })
      };
    },
    opts
  );
}

/** Portal replay of a failed submission (owner and admin). */
export async function replaySubmission(
  ctx: TenantContextInput,
  submissionId: string,
  opts: { db?: Db } = {}
) {
  if (!canEditForms(ctx.role)) throw new AppError('FORBIDDEN');
  await requireModule(ctx, 'forms', opts);
  return withTenant(ctx, (tx) => replayFormSubmission(tx, submissionId), opts);
}
