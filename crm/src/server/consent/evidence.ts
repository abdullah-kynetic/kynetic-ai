import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import PDFDocument from 'pdfkit';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import { consents, tenants } from '../db/schema';
import { consentWordings, formVersions } from '../db/schema/forms';
import { AppError } from '../errors';
import { withTenant, type TenantContextInput } from '../tenancy';
import { uuidSchema } from '../validation';

// SPEC-5-02 A12: one page of proof that a contact gave consent, for a dispute or a carrier review.

export type ConsentEvidence = {
  consentId: string;
  contactId: string;
  channel: string;
  kind: string;
  source: string;
  capturedText: string;
  wordingSha256: string;
  capturedAtUtc: string;
  capturedAtLocal: string;
  timezone: string;
  ip: string | null;
  userAgent: string | null;
  pageUrl: string | null;
  formId: string | null;
  formVersion: number | null;
  formVersionId: string | null;
  revokedAt: string | null;
};

function localTime(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'long'
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toISOString();
  }
}

/**
 * Reads the consent row and what it points at, inside the caller's tenant transaction (RLS scopes
 * it), and writes the `consent.evidence_export` audit row. A consent in another tenant reads as
 * not found. The caller checks the role (owner or Kynetic admin).
 */
export async function loadConsentEvidence(tx: Tx, consentId: string): Promise<ConsentEvidence> {
  const id = uuidSchema.safeParse(consentId);
  if (!id.success) throw new AppError('NOT_FOUND');
  const [row] = await tx
    .select({
      consent: consents,
      formId: formVersions.formId,
      formVersion: formVersions.version,
      wordingSha256: consentWordings.textSha256,
      timezone: tenants.timezone
    })
    .from(consents)
    .leftJoin(formVersions, eq(formVersions.id, consents.formVersionId))
    .leftJoin(consentWordings, eq(consentWordings.id, consents.wordingId))
    .leftJoin(tenants, eq(tenants.id, consents.tenantId))
    .where(eq(consents.id, id.data))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND');
  const c = row.consent;
  const capturedText = c.capturedText ?? '';
  const capturedAt = new Date(c.capturedAt).toISOString();
  const timezone = row.timezone ?? 'UTC';
  const evidence: ConsentEvidence = {
    consentId: c.id,
    contactId: c.contactId,
    channel: c.channel,
    kind: c.kind,
    source: c.source,
    capturedText,
    // The stored wording hash when the consent came from a wording; otherwise the hash of the text kept.
    wordingSha256:
      row.wordingSha256 || createHash('sha256').update(capturedText, 'utf8').digest('hex'),
    capturedAtUtc: capturedAt,
    capturedAtLocal: localTime(capturedAt, timezone),
    timezone,
    ip: c.ip ?? null,
    userAgent: c.userAgent ?? null,
    pageUrl: c.pageUrl ?? null,
    formId: row.formId ?? null,
    formVersion: row.formVersion ?? null,
    formVersionId: c.formVersionId ?? null,
    revokedAt: c.revokedAt ? new Date(c.revokedAt).toISOString() : null
  };
  await audit(tx, {
    action: 'consent.evidence_export',
    entity: 'consent',
    entityId: c.id,
    after: { contactId: c.contactId, channel: c.channel }
  });
  return evidence;
}

function line(doc: PDFKit.PDFDocument, label: string, value: string | number | null) {
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#111111').text(`${label}: `, {
    continued: true
  });
  doc
    .font('Helvetica')
    .fillColor('#222222')
    .text(value === null || value === '' ? 'not recorded' : String(value));
}

/** One printable page. Standard fonts only, so rendering makes no network request. */
export function renderConsentEvidencePdf(e: ConsentEvidence): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      margin: 48,
      compress: false
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#111111').text('Consent record');
    doc.moveDown(0.6);
    line(doc, 'Consent id', e.consentId);
    line(doc, 'Contact id', e.contactId);
    line(doc, 'Channel', `${e.channel} (${e.kind})`);
    line(doc, 'Source', e.source);
    line(doc, 'Captured (UTC)', e.capturedAtUtc);
    line(doc, `Captured (${e.timezone})`, e.capturedAtLocal);
    line(doc, 'IP address', e.ip);
    line(doc, 'Browser', e.userAgent ? e.userAgent.slice(0, 300) : null);
    line(doc, 'Page URL', e.pageUrl ? e.pageUrl.slice(0, 500) : null);
    line(doc, 'Form id', e.formId);
    line(
      doc,
      'Form version',
      e.formVersion === null ? null : `${e.formVersion} (${e.formVersionId})`
    );
    line(doc, 'Wording SHA-256', e.wordingSha256);
    if (e.revokedAt) line(doc, 'Revoked (UTC)', e.revokedAt);
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#111111').text('Exact text shown');
    doc.moveDown(0.3);
    // Long wording stays on one page: the font shrinks to fit the space left.
    const room = doc.page.height - doc.page.margins.bottom - doc.y - 24;
    const text = e.capturedText || 'not recorded';
    let size = 10;
    doc.font('Helvetica');
    while (size > 5 && doc.fontSize(size).heightOfString(text) > room) size -= 0.5;
    doc.fillColor('#222222').text(text, { height: room, ellipsis: true });
    doc.end();
  });
}

/** The route's entry point: reads, audits and renders inside one tenant transaction. */
export async function exportConsentEvidence(
  ctx: TenantContextInput,
  consentId: string,
  opts: { db?: Db } = {}
): Promise<Uint8Array> {
  const evidence = await withTenant(ctx, (tx) => loadConsentEvidence(tx, consentId), opts);
  return renderConsentEvidencePdf(evidence);
}
