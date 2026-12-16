import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Db, Tx } from '../db/client';
import { appointments, fieldNotes, fieldPhotos, fieldSignoffs } from '../db/schema';
import { audit } from '../audit';
import { recordActivity } from '../activity';
import { emitEvent } from '../events';
import { AppError, ValidationError } from '../errors';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { getStorage, mintSignedUrl, tenantKey } from '../adapters/storage';
import { getSpeech } from '../adapters/speech';
import { ProviderError } from '../adapters/errors';
import { getEnv } from '../env';
import { sniffPhotoType, stripPhotoMetadata } from './exif';

// SPEC-6-08. Notes, photos and a customer sign-off captured on a phone. Every write carries a device
// made client_uuid, so a retried or doubled sync returns the original row and creates nothing new.
// Field mode sends nothing: it records rows and emits ids-only events. Customer messages go through the gate.

export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
export const MAX_SIGNATURE_BYTES = 300 * 1024;
export const MAX_VOICE_BYTES = 5 * 1024 * 1024;
export const NOT_ASSIGNED = 'You are not assigned to this visit.';
export const FIELD_OFF = 'Field mode is not on for your account.';

type Opts = { db?: Db; tx?: Tx };
type FieldCtx = TenantContextInput & { userId: string };

const run = <T>(ctx: TenantContextInput, opts: Opts, fn: (tx: Tx) => Promise<T>) =>
  opts.tx ? fn(opts.tx) : withTenant(ctx, fn, { db: opts.db });

/** Flag and module gate. Throws MODULE_DISABLED with the copy the screens show. */
export async function requireFieldMode(ctx: TenantContextInput, opts: Opts = {}) {
  if (!getEnv().FIELD_MODE_ENABLED) throw new AppError('MODULE_DISABLED', { message: FIELD_OFF });
  try {
    await requireModule(ctx, 'field_mode', opts);
  } catch {
    throw new AppError('MODULE_DISABLED', { message: FIELD_OFF });
  }
}

/** The appointment the person may work on: owners any visit, staff only visits on their own calendar. */
async function loadVisit(tx: Tx, ctx: FieldCtx, appointmentId: string) {
  const [row] = await tx
    .select({
      id: appointments.id,
      contactId: appointments.contactId,
      calendarUserId: sql<
        string | null
      >`(select r.user_id from resources r where r.id = ${appointments.resourceId})`
    })
    .from(appointments)
    .where(eq(appointments.id, appointmentId))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND');
  if (ctx.role !== 'owner' && row.calendarUserId !== ctx.userId)
    throw new AppError('FORBIDDEN', { message: NOT_ASSIGNED });
  return row;
}

const textLimit = (value: string, max: number, field: string) => {
  const v = value.trim();
  if (!v) throw new ValidationError({ [field]: ['required'] });
  if (v.length > max) throw new ValidationError({ [field]: ['too_big'] });
  return v;
};

export type FieldNote = typeof fieldNotes.$inferSelect;

async function existingNote(tx: Tx, clientUuid: string) {
  const [row] = await tx.select().from(fieldNotes).where(eq(fieldNotes.clientUuid, clientUuid));
  return row;
}

export async function addNote(
  ctx: FieldCtx,
  input: { appointmentId: string; body: string; clientUuid: string; deviceCreatedAt?: string },
  opts: Opts = {}
): Promise<{ note: FieldNote; created: boolean }> {
  await requireFieldMode(ctx, opts);
  return run(ctx, opts, async (tx) => {
    const dup = await existingNote(tx, input.clientUuid);
    if (dup) return { note: dup, created: false };
    const visit = await loadVisit(tx, ctx, input.appointmentId);
    const body = textLimit(input.body, 10_000, 'body');
    const [row] = await tx
      .insert(fieldNotes)
      .values({
        tenantId: sql`app_tenant_id()`,
        appointmentId: visit.id,
        contactId: visit.contactId,
        authorUserId: ctx.userId,
        kind: 'typed',
        body,
        clientUuid: input.clientUuid,
        deviceCreatedAt: input.deviceCreatedAt ?? null
      })
      .onConflictDoNothing({ target: [fieldNotes.tenantId, fieldNotes.clientUuid] })
      .returning();
    if (!row) return { note: (await existingNote(tx, input.clientUuid))!, created: false };
    await afterNote(tx, ctx, row);
    return { note: row, created: true };
  });
}

async function afterNote(tx: Tx, ctx: FieldCtx, note: FieldNote) {
  await recordActivity(tx, {
    contactId: note.contactId,
    type: 'note',
    refTable: 'field_notes',
    refId: note.id,
    summary: 'Field note added',
    actor: { type: 'user', id: ctx.userId }
  });
  await emitEvent(tx, {
    name: 'field.note_added',
    tenantId: ctx.tenantId,
    actor: { type: 'user', id: ctx.userId },
    payload: { noteId: note.id, appointmentId: note.appointmentId }
  });
}

/** A dictated note stays a draft the tech must confirm. Drafts emit no event and are hidden from reports. */
export async function recordVoiceDraft(
  ctx: FieldCtx,
  input: {
    appointmentId: string;
    audio: Uint8Array;
    mime: string;
    clientUuid: string;
    deviceCreatedAt?: string;
  },
  opts: Opts = {}
): Promise<{ note: FieldNote; created: boolean }> {
  await requireFieldMode(ctx, opts);
  if (!getEnv().FIELD_VOICE_ENABLED)
    throw new AppError('MODULE_DISABLED', { message: 'Voice is unavailable. Type your note.' });
  if (input.audio.byteLength > MAX_VOICE_BYTES) throw new AppError('PAYLOAD_TOO_LARGE');
  const dup = await run(ctx, opts, (tx) => existingNote(tx, input.clientUuid));
  if (dup) return { note: dup, created: false };
  await run(ctx, opts, (tx) => loadVisit(tx, ctx, input.appointmentId));
  let text: string;
  try {
    text = (await getSpeech().transcribe(input.audio, input.mime)).text;
  } catch (err) {
    if (err instanceof ProviderError)
      throw new AppError('PROVIDER_ERROR', { message: 'Voice is unavailable. Type your note.' });
    throw err;
  }
  // The audio is never stored: the transcript is the draft, so there is nothing to delete later.
  return run(ctx, opts, async (tx) => {
    const visit = await loadVisit(tx, ctx, input.appointmentId);
    const [row] = await tx
      .insert(fieldNotes)
      .values({
        tenantId: sql`app_tenant_id()`,
        appointmentId: visit.id,
        contactId: visit.contactId,
        authorUserId: ctx.userId,
        kind: 'voice_draft',
        body: textLimit(text || ' ', 10_000, 'body'),
        clientUuid: input.clientUuid,
        deviceCreatedAt: input.deviceCreatedAt ?? null
      })
      .onConflictDoNothing({ target: [fieldNotes.tenantId, fieldNotes.clientUuid] })
      .returning();
    if (!row) return { note: (await existingNote(tx, input.clientUuid))!, created: false };
    return { note: row, created: true };
  });
}

/** The tech reviews and edits the transcript, then confirms it. Only then does it count. */
export async function confirmVoiceNote(
  ctx: FieldCtx,
  input: { noteId: string; body: string },
  opts: Opts = {}
): Promise<FieldNote> {
  await requireFieldMode(ctx, opts);
  return run(ctx, opts, async (tx) => {
    const [note] = await tx.select().from(fieldNotes).where(eq(fieldNotes.id, input.noteId));
    if (!note) throw new AppError('NOT_FOUND');
    await loadVisit(tx, ctx, note.appointmentId);
    if (note.kind === 'voice_confirmed') return note;
    if (note.kind !== 'voice_draft') throw new AppError('CONFLICT');
    if (ctx.role !== 'owner' && note.authorUserId !== ctx.userId)
      throw new AppError('FORBIDDEN', { message: NOT_ASSIGNED });
    const [row] = await tx
      .update(fieldNotes)
      .set({ kind: 'voice_confirmed', body: textLimit(input.body, 10_000, 'body') })
      .where(and(eq(fieldNotes.id, note.id), eq(fieldNotes.kind, 'voice_draft')))
      .returning();
    if (!row) return (await tx.select().from(fieldNotes).where(eq(fieldNotes.id, note.id)))[0]!;
    await afterNote(tx, ctx, row);
    return row;
  });
}

/** Notes that count: typed and confirmed. Unconfirmed drafts never reach recipes or reports. */
export async function listConfirmedNotes(
  ctx: TenantContextInput,
  appointmentId: string,
  opts: Opts = {}
): Promise<FieldNote[]> {
  return run(ctx, opts, (tx) =>
    tx
      .select()
      .from(fieldNotes)
      .where(and(eq(fieldNotes.appointmentId, appointmentId), ne(fieldNotes.kind, 'voice_draft')))
      .orderBy(asc(fieldNotes.createdAt))
  );
}

export type FieldPhoto = typeof fieldPhotos.$inferSelect;

export async function addPhoto(
  ctx: FieldCtx,
  input: {
    appointmentId: string;
    bytes: Uint8Array;
    contentType: string;
    caption?: string | null;
    takenAt?: string | null;
    clientUuid: string;
  },
  opts: Opts = {}
): Promise<{ photo: FieldPhoto; created: boolean }> {
  await requireFieldMode(ctx, opts);
  const find = (tx: Tx) =>
    tx.select().from(fieldPhotos).where(eq(fieldPhotos.clientUuid, input.clientUuid));
  const dup = (await run(ctx, opts, find))[0];
  if (dup) return { photo: dup, created: false };
  if (input.bytes.byteLength > MAX_PHOTO_BYTES)
    throw new AppError('PAYLOAD_TOO_LARGE', {
      message: 'That photo is over 15 MB. Retake it smaller.'
    });
  const sniffed = sniffPhotoType(input.bytes);
  if (!sniffed || sniffed !== input.contentType)
    throw new ValidationError({ contentType: ['unsupported_type'] });
  await run(ctx, opts, (tx) => loadVisit(tx, ctx, input.appointmentId));
  const clean = stripPhotoMetadata(input.bytes, sniffed);
  const ext = sniffed === 'image/jpeg' ? 'jpg' : sniffed === 'image/png' ? 'png' : 'webp';
  const key = tenantKey(ctx.tenantId, 'field', input.appointmentId, `${input.clientUuid}.${ext}`);
  await getStorage().put(key, clean, { contentType: sniffed });
  return run(ctx, opts, async (tx) => {
    const visit = await loadVisit(tx, ctx, input.appointmentId);
    const [row] = await tx
      .insert(fieldPhotos)
      .values({
        tenantId: sql`app_tenant_id()`,
        appointmentId: visit.id,
        contactId: visit.contactId,
        authorUserId: ctx.userId,
        storageKey: key,
        contentType: sniffed,
        bytes: clean.byteLength,
        caption: input.caption?.trim().slice(0, 500) || null,
        takenAt: input.takenAt ?? null,
        clientUuid: input.clientUuid
      })
      .onConflictDoNothing({ target: [fieldPhotos.tenantId, fieldPhotos.clientUuid] })
      .returning();
    if (!row) return { photo: (await find(tx))[0]!, created: false };
    await recordActivity(tx, {
      contactId: row.contactId,
      type: 'note',
      refTable: 'field_photos',
      refId: row.id,
      summary: 'Field photo added',
      actor: { type: 'user', id: ctx.userId }
    });
    await emitEvent(tx, {
      name: 'field.photo_added',
      tenantId: ctx.tenantId,
      actor: { type: 'user', id: ctx.userId },
      payload: { photoId: row.id, appointmentId: row.appointmentId }
    });
    return { photo: row, created: true };
  });
}

export type FieldSignoff = typeof fieldSignoffs.$inferSelect;

/** The words shown at signing are stored exactly. This is evidence the visit was completed, not a contract. */
export async function addSignoff(
  ctx: FieldCtx,
  input: {
    appointmentId: string;
    signerName: string;
    statementText: string;
    signaturePng?: Uint8Array | null;
    clientUuid: string;
    deviceCreatedAt?: string;
  },
  opts: Opts = {}
): Promise<{ signoff: FieldSignoff; created: boolean }> {
  await requireFieldMode(ctx, opts);
  const find = (tx: Tx) =>
    tx.select().from(fieldSignoffs).where(eq(fieldSignoffs.clientUuid, input.clientUuid));
  const dup = (await run(ctx, opts, find))[0];
  if (dup) return { signoff: dup, created: false };
  const signerName = textLimit(input.signerName, 200, 'signerName');
  const statementText = textLimit(input.statementText, 2000, 'statementText');
  if (input.signaturePng) {
    if (input.signaturePng.byteLength > MAX_SIGNATURE_BYTES)
      throw new AppError('PAYLOAD_TOO_LARGE');
    if (sniffPhotoType(input.signaturePng) !== 'image/png')
      throw new ValidationError({ signaturePng: ['unsupported_type'] });
  }
  await run(ctx, opts, (tx) => loadVisit(tx, ctx, input.appointmentId));
  let signatureKey: string | null = null;
  if (input.signaturePng) {
    signatureKey = tenantKey(ctx.tenantId, 'field', input.appointmentId, `sig-${randomUUID()}.png`);
    await getStorage().put(signatureKey, input.signaturePng, { contentType: 'image/png' });
  }
  return run(ctx, opts, async (tx) => {
    const visit = await loadVisit(tx, ctx, input.appointmentId);
    const [row] = await tx
      .insert(fieldSignoffs)
      .values({
        tenantId: sql`app_tenant_id()`,
        appointmentId: visit.id,
        contactId: visit.contactId,
        authorUserId: ctx.userId,
        signerName,
        signatureKey,
        statementText,
        deviceCreatedAt: input.deviceCreatedAt ?? null,
        clientUuid: input.clientUuid
      })
      .onConflictDoNothing({ target: [fieldSignoffs.tenantId, fieldSignoffs.clientUuid] })
      .returning();
    if (!row) return { signoff: (await find(tx))[0]!, created: false };
    await audit(tx, { action: 'field.signoff', entity: 'field_signoffs', entityId: row.id });
    await recordActivity(tx, {
      contactId: row.contactId,
      type: 'appointment',
      refTable: 'field_signoffs',
      refId: row.id,
      summary: 'Customer signed off the visit',
      actor: { type: 'user', id: ctx.userId }
    });
    // Once per sign-off. No send happens here: a thank-you or review request goes through the gate.
    await emitEvent(tx, {
      name: 'field.signed_off',
      tenantId: ctx.tenantId,
      actor: { type: 'user', id: ctx.userId },
      payload: { signoffId: row.id, appointmentId: row.appointmentId }
    });
    return { signoff: row, created: true };
  });
}

export type FieldVisitDetail = {
  notes: { id: string; kind: string; body: string; createdAt: string }[];
  photos: { id: string; caption: string | null; url: string; createdAt: string }[];
  signoffs: { id: string; signerName: string; statementText: string; signedAt: string }[];
};

/** What the appointment screen shows. Photos come back as five minute signed links. */
export async function getVisitDetail(
  ctx: FieldCtx,
  appointmentId: string,
  opts: Opts = {}
): Promise<FieldVisitDetail> {
  await requireFieldMode(ctx, opts);
  const data = await run(ctx, opts, async (tx) => {
    await loadVisit(tx, ctx, appointmentId);
    const notes = await tx
      .select()
      .from(fieldNotes)
      .where(eq(fieldNotes.appointmentId, appointmentId))
      .orderBy(asc(fieldNotes.createdAt));
    const photos = await tx
      .select()
      .from(fieldPhotos)
      .where(eq(fieldPhotos.appointmentId, appointmentId))
      .orderBy(asc(fieldPhotos.createdAt));
    const signoffs = await tx
      .select()
      .from(fieldSignoffs)
      .where(eq(fieldSignoffs.appointmentId, appointmentId))
      .orderBy(asc(fieldSignoffs.createdAt));
    return { notes, photos, signoffs };
  });
  // Storage is only needed to sign photo links, so a visit with no photos works without it.
  const storage = data.photos.length ? getStorage() : null;
  return {
    notes: data.notes
      .filter((n) => n.kind !== 'voice_draft' || n.authorUserId === ctx.userId)
      .map((n) => ({ id: n.id, kind: n.kind, body: n.body, createdAt: n.createdAt })),
    photos: await Promise.all(
      data.photos.map(async (p) => ({
        id: p.id,
        caption: p.caption,
        createdAt: p.createdAt,
        url: await mintSignedUrl(storage!, ctx.tenantId, p.storageKey)
      }))
    ),
    signoffs: data.signoffs.map((s) => ({
      id: s.id,
      signerName: s.signerName,
      statementText: s.statementText,
      signedAt: s.signedAt
    }))
  };
}
