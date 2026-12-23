import { createHash, randomUUID } from 'node:crypto';
import type { Db } from '../db/client';
import { getDb } from '../db/client';
import { formSubmissions } from '../db/schema';
import { AppError, RateLimitedError } from '../errors';
import { emitEvent } from '../events';
import { and, count, eq, gte, lt } from 'drizzle-orm';
import { getEnv } from '../env';
import { ATTRIBUTION_KEYS, ingestLead, leadPayloadSchema, type LeadPayload } from '../leads';
import { notify } from '../notifications';
import { consumeRateLimit, RATE_LIMITS } from '../security/rate-limit';
import { withTenant } from '../tenancy';
import { validateValues } from './definition';
import {
  assignFileIds,
  checkStorageCap,
  checkUploads,
  removeObjects,
  storeFormFiles,
  uploadsEnabled,
  UploadsPausedError,
  type UploadedFile
} from './files';
import { formsPublicEnabled, loadPublicForm, readRenderToken, type PublicForm } from './public';

// SPEC-5-03 and SPEC-5-02. The browser sends field values, ticks and attribution. Everything else is
// derived on the server: tenant (from the form row), source, external id, consent text, IP, time.

export class FormsPausedError extends Error {
  constructor() {
    super('Public forms are paused');
  }
}

export type SubmitInput = {
  formId: string;
  values: Record<string, unknown>;
  /** Wording key to ticked. Any text the browser sends alongside is never read. */
  consent?: Record<string, boolean>;
  attribution?: Record<string, unknown>;
  honeypot?: string;
  renderToken?: string;
  clientSubmissionId?: string;
  idempotencyKey?: string;
  ip: string;
  userAgent?: string;
  pageUrl?: string;
  /** SPEC-5-06. Files under the keys of the form's file fields, read by the route with hard caps. */
  files?: UploadedFile[];
};
export type SubmitResult = {
  status: 'accepted' | 'duplicate';
  successMessage: string;
  redirectUrl: string | null;
};

/** Length-capped, control characters removed, unknown keys dropped. */
export function cleanAttribution(raw: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ATTRIBUTION_KEYS) {
    const v = raw?.[k];
    if (typeof v !== 'string') continue;
    // eslint-disable-next-line no-control-regex
    const clean = v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 500);
    if (clean) out[k] = clean;
  }
  return out;
}

/** Keeps the page URL without its fragment, and its query only for utm_ keys. */
export function cleanPageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    u.hash = '';
    const names = Array.from(u.searchParams.keys());
    for (const k of names) if (!k.startsWith('utm_')) u.searchParams.delete(k);
    return u.toString().slice(0, 2000);
  } catch {
    return undefined;
  }
}

function isUnique(e: unknown): boolean {
  const c = e as { code?: string; cause?: { code?: string } } | null;
  return c?.code === '23505' || c?.cause?.code === '23505';
}

const IP_OK = /^[0-9a-f:.]+$/i;

/**
 * The lead the signed webhook would have received for the same answers. Built and checked before
 * anything is stored, so a value the intake path refuses (a Florida or Oklahoma business state, for
 * example) is a field error and never a submission stuck at `received` (SPEC-5-03-A14).
 */
function buildLead(
  form: PublicForm,
  submissionId: string,
  values: Record<string, string | string[]>,
  attribution: Record<string, string>
): { lead: LeadPayload } | { errors: Record<string, string[]> } {
  const flat = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(', ') : v);
  const lead: Record<string, unknown> = {
    externalId: submissionId,
    source: `form-${form.slug}`.slice(0, 40).replace(/-+$/, ''),
    submissionId
  };
  if (Object.keys(attribution).length) lead.attribution = attribution;
  const address: Record<string, string> = {};
  const fieldFor = new Map<string, string>();
  for (const f of form.definition.fields) {
    const v = flat(values[f.key]);
    if (!f.mapsTo || !v) continue;
    fieldFor.set(f.mapsTo, f.key);
    if (f.mapsTo.startsWith('address.')) address[f.mapsTo.slice(8)] = v;
    else lead[f.mapsTo] = v;
  }
  if (Object.keys(address).length) lead.address = address;
  const parsed = leadPayloadSchema.safeParse(lead);
  if (parsed.success) return { lead: parsed.data };
  const errors: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    const target = issue.path.map(String).join('.');
    const key = fieldFor.get(target) ?? '_form';
    const code =
      issue.message === 'unsupported_business_state' ? 'unsupported_business_state' : 'invalid';
    (errors[key] ??= []).push(code);
  }
  return { errors };
}

/** Today's submissions for the business, UTC day, counted inside its own tenant context. */
/** The cap window is one UTC day, so a row from a later day never counts against an earlier one. */
function nextUtcDay(day: Date): string {
  return new Date(day.getTime() + 86_400_000).toISOString();
}

async function overDailyCap(
  tx: Parameters<Parameters<typeof withTenant>[1]>[0],
  now: Date
): Promise<boolean> {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  const [row] = await tx
    .select({ n: count() })
    .from(formSubmissions)
    .where(
      and(
        gte(formSubmissions.createdAt, day.toISOString()),
        lt(formSubmissions.createdAt, nextUtcDay(day))
      )
    );
  return (row?.n ?? 0) >= getEnv().FORM_TENANT_DAILY_CAP;
}

export async function submitForm(
  input: SubmitInput,
  opts: { db?: Db; now?: Date } = {}
): Promise<SubmitResult> {
  if (!formsPublicEnabled()) throw new FormsPausedError();
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();

  const files = input.files ?? [];
  // SPEC-5-06-A12: with uploads off, a submission that carries files is refused; one without is not.
  if (files.length && !uploadsEnabled()) throw new UploadsPausedError();

  // 1. Per-IP cap first, before anything else is read.
  const ip = await consumeRateLimit(db, RATE_LIMITS.formSubmitIp, input.ip, now);
  if (!ip.allowed) throw new RateLimitedError(ip.retryAfterSeconds);
  if (files.length) {
    const up = await consumeRateLimit(db, RATE_LIMITS.formUploadIp, input.ip, now);
    if (!up.allowed) throw new RateLimitedError(up.retryAfterSeconds);
  }

  const form = await loadPublicForm({ formId: input.formId }, { db });
  if (!form) throw new AppError('NOT_FOUND');
  const perForm = await consumeRateLimit(db, RATE_LIMITS.formSubmitForm, form.formId, now);
  if (!perForm.allowed) throw new RateLimitedError(perForm.retryAfterSeconds);

  const ok: SubmitResult = {
    status: 'accepted',
    successMessage: form.successMessage,
    redirectUrl: form.redirectUrl
  };

  // 2. Spam defence. A bot learns nothing: these look like success and store nothing.
  const renderedAt = readRenderToken(form.formId, input.renderToken, now);
  if (!renderedAt)
    throw new AppError('VALIDATION_FAILED', {
      message: 'Please reload the page and submit again.',
      fieldErrors: { _t: ['stale_token'] }
    });
  if (input.honeypot) return ok;
  if (now.getTime() - renderedAt.getTime() < form.definition.antispam.minFillSeconds * 1000)
    return ok;

  // 3. Values against the pinned version. A file field's answer is its files, never posted text.
  const fileFields = new Set(
    form.definition.fields.filter((f) => f.type === 'file').map((f) => f.key)
  );
  const posted: Record<string, unknown> = { ...input.values };
  for (const key of fileFields) delete posted[key];
  for (const f of files) if (fileFields.has(f.fieldKey)) posted[f.fieldKey] = ['file'];
  const { values, errors } = validateValues(form.definition, posted);
  const upload = checkUploads(form.definition, files, values);
  for (const [k, list] of Object.entries(upload.errors)) (errors[k] ??= []).push(...list);
  const mapped = new Set(form.definition.fields.map((f) => f.mapsTo));
  const hasContact = form.definition.fields.some(
    (f) => (f.mapsTo === 'phone' || f.mapsTo === 'email') && values[f.key]
  );
  if (!hasContact && mapped.size && !Object.keys(errors).length)
    errors._contact = ['phone_or_email_required'];

  // 4. Consent ticks. A tick for a wording this version does not pin is refused.
  const wordingsByKey = new Map(form.wordings.map((w) => [w.key, w]));
  const grants: { wording: PublicForm['wordings'][number] }[] = [];
  for (const [key, ticked] of Object.entries(input.consent ?? {})) {
    const w = wordingsByKey.get(key);
    if (!w) {
      (errors[`consent.${key}`] ??= []).push('unknown_consent');
      continue;
    }
    if (ticked === true) grants.push({ wording: w });
  }
  if (Object.keys(errors).length) throw new AppError('VALIDATION_FAILED', { fieldErrors: errors });

  // 4b. The same lead check the signed webhook runs, before anything is stored.
  const submissionId = randomUUID();
  const attribution = cleanAttribution(input.attribution);
  const built = buildLead(form, submissionId, values, attribution);
  if ('errors' in built) throw new AppError('VALIDATION_FAILED', { fieldErrors: built.errors });
  const lead = built.lead;

  // 4c. Storage cap (SPEC-5-06-A13) before any byte is written.
  const toStore = assignFileIds(upload.checked);
  if (toStore.length)
    await checkStorageCap(
      form.tenantId,
      toStore.reduce((n, f) => n + f.bytes.byteLength, 0),
      { db, now }
    );

  const given = input.idempotencyKey ?? input.clientSubmissionId;
  if (given !== undefined && (given.length < 8 || given.length > 128))
    throw new AppError('VALIDATION_FAILED', {
      fieldErrors: { clientSubmissionId: ['length'] }
    });

  // 5. Store the submission once. A repeat key returns the same success.
  const key =
    input.idempotencyKey ??
    input.clientSubmissionId ??
    createHash('sha256')
      .update(
        `${form.formId}|${input.ip}|${JSON.stringify(values)}|${Math.floor(now.getTime() / 600_000)}`
      )
      .digest('hex');
  const validIp = IP_OK.test(input.ip) ? input.ip : null;
  const userAgent = input.userAgent?.slice(0, 300);
  const pageUrl = cleanPageUrl(input.pageUrl);
  const canRecordConsent = grants.length > 0 && !!validIp && !!pageUrl;
  const snapshot = (input.consent ? [...wordingsByKey.values()] : []).map((w) => ({
    wordingId: w.id,
    channel: w.channel,
    ticked: grants.some((g) => g.wording.id === w.id),
    textSha256: w.textSha256
  }));
  let capped = false;
  let written: string[] = [];
  try {
    await withTenant(
      { tenantId: form.tenantId, role: 'system' },
      async (tx) => {
        // 5a. Daily cap per business (OQ-5-08). The overflow is kept as `spam_dropped` so nothing is
        // lost, the visitor sees the normal success, and the owner is told once per day.
        if (await overDailyCap(tx, now)) {
          capped = true;
          const day = new Date(now);
          day.setUTCHours(0, 0, 0, 0);
          const [already] = await tx
            .select({ n: count() })
            .from(formSubmissions)
            .where(
              and(
                eq(formSubmissions.errorCode, 'tenant_cap'),
                gte(formSubmissions.createdAt, day.toISOString()),
                lt(formSubmissions.createdAt, nextUtcDay(day))
              )
            );
          await tx.insert(formSubmissions).values({
            id: submissionId,
            tenantId: form.tenantId,
            formId: form.formId,
            formVersionId: form.versionId,
            idempotencyKey: key,
            status: 'spam_dropped',
            values,
            consentSnapshot: snapshot,
            attribution,
            ip: validIp,
            userAgent,
            errorCode: 'tenant_cap',
            createdAt: now.toISOString()
          });
          if (!already?.n)
            await notify(tx, {
              type: 'action_needed',
              title: "Your forms reached today's limit",
              body: `More than ${getEnv().FORM_TENANT_DAILY_CAP} form submissions arrived today. Extra submissions are kept but not turned into leads. Ask Kynetic to raise the limit if this is real traffic.`,
              link: '/forms/submissions?status=spam_dropped'
            });
          return;
        }
        await tx.insert(formSubmissions).values({
          id: submissionId,
          tenantId: form.tenantId,
          formId: form.formId,
          formVersionId: form.versionId,
          idempotencyKey: key,
          status: grants.length > 0 && !canRecordConsent ? 'consent_error' : 'received',
          values,
          consentSnapshot: snapshot,
          attribution,
          ip: validIp,
          userAgent,
          errorCode: grants.length > 0 && !canRecordConsent ? 'consent_evidence_missing' : null,
          fileIds: toStore.map((f) => f.id),
          createdAt: now.toISOString()
        });
        // A repeat of the same key fails on the insert above, so its files are never written twice.
        if (toStore.length)
          written = (
            await storeFormFiles(tx, {
              tenantId: form.tenantId,
              formId: form.formId,
              submissionId,
              files: toStore,
              now
            })
          ).keys;
        await emitEvent(tx, {
          name: 'form.submitted',
          tenantId: form.tenantId,
          actor: { type: 'system' },
          payload: {
            submissionId,
            formId: form.formId,
            formVersionId: form.versionId,
            status: 'received'
          }
        });
      },
      { db }
    );
  } catch (e) {
    // Nothing committed, so no object may stay behind (SPEC-5-06-A5).
    if (written.length) await removeObjects(written);
    if (isUnique(e)) return { ...ok, status: 'duplicate' };
    throw e;
  }

  if (capped) return ok;

  // 6. One intake path. The consent text comes from the pinned wording, never from the browser.
  if (canRecordConsent)
    lead.formConsent = {
      ip: input.ip,
      capturedAt: now.toISOString(),
      pageUrl: pageUrl!,
      formVersionId: form.versionId,
      userAgent,
      grants: grants.map(({ wording }) => ({
        channel: wording.channel,
        wordingId: wording.id,
        capturedText: wording.text,
        wordingVersion: `${wording.key}@v${wording.version}`
      }))
    };
  await ingestLead(form.tenantId, lead, { db });
  return ok;
}
