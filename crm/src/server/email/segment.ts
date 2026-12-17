import { and, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import { contacts, emailSuppressions } from '../db/schema';
import { maskAddress, blocksStream, type SuppressionRow } from './suppression-rules';

// SPEC-6-02 section 3: the audience of a broadcast. A validated object, never raw SQL. Resolution runs
// inside `withTenant`, so a tag, owner or stage from another tenant can only match zero rows.

const word = z.string().trim().min(1).max(80);
const when = z.iso.datetime({ offset: true }).or(z.iso.date());

export const segmentSchema = z
  .object({
    tagsAny: z.array(word).max(50).optional(),
    tagsAll: z.array(word).max(50).optional(),
    excludeTags: z.array(word).max(50).optional(),
    stageIn: z.array(word).max(30).optional(),
    ownerIn: z.array(z.uuid()).max(50).optional(),
    lastContactBefore: when.optional(),
    lastContactAfter: when.optional()
  })
  .strict();
export type Segment = z.infer<typeof segmentSchema>;

export type SegmentContact = {
  id: string;
  address: string;
  firstName: string;
};

const arr = (xs: string[]) =>
  sql`ARRAY[${sql.join(
    xs.map((x) => sql`${x}`),
    sql`, `
  )}]::text[]`;

function filters(seg: Segment): SQL[] {
  const w: SQL[] = [
    isNull(contacts.deletedAt),
    isNull(contacts.mergedIntoId),
    isNotNull(contacts.primaryEmail),
    sql`btrim(${contacts.primaryEmail}) <> ''`
  ];
  if (seg.tagsAny?.length) w.push(sql`${contacts.tags} && ${arr(seg.tagsAny)}`);
  if (seg.tagsAll?.length) w.push(sql`${contacts.tags} @> ${arr(seg.tagsAll)}`);
  if (seg.excludeTags?.length) w.push(sql`NOT (${contacts.tags} && ${arr(seg.excludeTags)})`);
  if (seg.stageIn?.length) w.push(sql`${contacts.status} = ANY(${arr(seg.stageIn)})`);
  if (seg.ownerIn?.length) {
    w.push(
      sql`${contacts.ownerId} = ANY(${sql`ARRAY[${sql.join(
        seg.ownerIn.map((x) => sql`${x}::uuid`),
        sql`, `
      )}]::uuid[]`})`
    );
  }
  const last = sql`(select max(a.occurred_at) from activities a where a.contact_id = ${contacts.id} and a.type <> 'system')`;
  if (seg.lastContactBefore)
    w.push(sql`(${last} is null or ${last} < ${seg.lastContactBefore}::timestamptz)`);
  if (seg.lastContactAfter) w.push(sql`${last} > ${seg.lastContactAfter}::timestamptz`);
  return w;
}

/** The latest email consent row says yes: not an opt-out or DNC and not revoked. The gate re-checks at send time. */
const consented = sql`coalesce((
  select c.kind not in ('opt_out','dnc') and c.revoked_at is null
  from consents c where c.contact_id = ${contacts.id} and c.channel = 'email'
  order by c.captured_at desc limit 1), false)`;

export type SegmentResolution = {
  contacts: SegmentContact[];
  excludedBy: { suppressed: number; noConsent: number };
};

/** Everyone the segment matches who has an email and recorded email consent and is not suppressed for marketing. */
export async function resolveSegment(tx: Tx, seg: Segment): Promise<SegmentResolution> {
  const rows = await tx
    .select({
      id: contacts.id,
      email: contacts.primaryEmail,
      firstName: contacts.firstName,
      ok: sql<boolean>`${consented}`
    })
    .from(contacts)
    .where(and(...filters(seg)))
    .orderBy(contacts.createdAt, contacts.id);
  const sup = await tx
    .select({
      address: emailSuppressions.address,
      scope: emailSuppressions.scope,
      reason: emailSuppressions.reason
    })
    .from(emailSuppressions); // RLS limits this to the tenant
  const blocked = new Set(
    sup.filter((s) => blocksStream(s as SuppressionRow, 'marketing')).map((s) => s.address)
  );
  const out: SegmentContact[] = [];
  const seen = new Set<string>();
  const excludedBy = { suppressed: 0, noConsent: 0 };
  for (const r of rows) {
    const address = r.email!.trim().toLowerCase();
    if (!r.ok) {
      excludedBy.noConsent += 1;
      continue;
    }
    if (blocked.has(address)) {
      excludedBy.suppressed += 1;
      continue;
    }
    if (seen.has(address)) continue; // one email per address, even when two contacts share it
    seen.add(address);
    out.push({ id: r.id, address, firstName: r.firstName });
  }
  return { contacts: out, excludedBy };
}

/** The author's preview: a count, five masked samples and why people were left out (counts only). */
export async function previewSegmentIn(tx: Tx, seg: Segment) {
  const r = await resolveSegment(tx, seg);
  return {
    count: r.contacts.length,
    sample: r.contacts.slice(0, 5).map((c) => maskAddress(c.address)),
    excludedBy: r.excludedBy
  };
}
