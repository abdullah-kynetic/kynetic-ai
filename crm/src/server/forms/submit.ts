import { createHash, randomUUID } from 'node:crypto';
import type { Db } from '../db/client';
import { getDb } from '../db/client';
import { formSubmissions } from '../db/schema';
import { AppError, RateLimitedError } from '../errors';
import { emitEvent } from '../events';
import { ingestLead, leadPayloadSchema, type LeadPayload } from '../leads';
import { consumeRateLimit, RATE_LIMITS } from '../security/rate-limit';
import { withTenant } from '../tenancy';
import { validateValues } from './definition';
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
};
export type SubmitResult = {
  status: 'accepted' | 'duplicate';
  successMessage: string;
  redirectUrl: string | null;
};

const ATTRIBUTION_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'referrer',
  'landingUrl',
  'pageUrl'
] as const;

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

function buildLead(
  form: PublicForm,
  submissionId: string,
  values: Record<string, string | string[]>
): LeadPayload {
  const flat = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(', ') : v);
  const lead: Record<string, unknown> = {
    externalId: submissionId,
    source: `form-${form.slug}`.slice(0, 40).replace(/-+$/, ''),
    submissionId
  };
  const address: Record<string, string> = {};
  for (const f of form.definition.fields) {
    const v = flat(values[f.key]);
    if (!f.mapsTo || !v) continue;
    if (f.mapsTo.startsWith('address.')) address[f.mapsTo.slice(8)] = v;
    else lead[f.mapsTo] = v;
  }
  if (Object.keys(address).length) lead.address = address;
  return leadPayloadSchema.parse(lead);
}

export async function submitForm(
  input: SubmitInput,
  opts: { db?: Db; now?: Date } = {}
): Promise<SubmitResult> {
  if (!formsPublicEnabled()) throw new FormsPausedError();
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();

  // 1. Per-IP cap first, before anything else is read.
  const ip = await consumeRateLimit(db, RATE_LIMITS.formSubmitIp, input.ip, now);
  if (!ip.allowed) throw new RateLimitedError(ip.retryAfterSeconds);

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
    throw new AppError('VALIDATION_FAILED', { fieldErrors: { _t: ['stale_token'] } });
  if (input.honeypot) return ok;
  if (now.getTime() - renderedAt.getTime() < form.definition.antispam.minFillSeconds * 1000)
    return ok;

  // 3. Values against the pinned version.
  const { values, errors } = validateValues(form.definition, input.values);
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

  const given = input.idempotencyKey ?? input.clientSubmissionId;
  if (given !== undefined && (given.length < 8 || given.length > 128))
    throw new AppError('VALIDATION_FAILED', { fieldErrors: { clientSubmissionId: ['length'] } });

  // 5. Store the submission once. A repeat key returns the same success.
  const submissionId = randomUUID();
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
  try {
    await withTenant(
      { tenantId: form.tenantId, role: 'system' },
      async (tx) => {
        await tx.insert(formSubmissions).values({
          id: submissionId,
          tenantId: form.tenantId,
          formId: form.formId,
          formVersionId: form.versionId,
          idempotencyKey: key,
          status: grants.length > 0 && !canRecordConsent ? 'consent_error' : 'received',
          values,
          consentSnapshot: snapshot,
          attribution: cleanAttribution(input.attribution),
          ip: validIp,
          userAgent,
          errorCode: grants.length > 0 && !canRecordConsent ? 'consent_evidence_missing' : null
        });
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
    if (isUnique(e)) return { ...ok, status: 'duplicate' };
    throw e;
  }

  // 6. One intake path. The consent text comes from the pinned wording, never from the browser.
  const lead = buildLead(form, submissionId, values);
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
