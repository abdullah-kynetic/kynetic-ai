import { and, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { contacts } from '../db/schema';
import { emitEvent } from '../events';

// SPEC-6-03 section 2: an unsubscribe or a suppression is an exit event for every contact holding the
// address. One event per contact; the payload carries ids only, never the address.
export async function emitAddressExit(
  tx: Tx,
  i: {
    tenantId: string;
    address: string;
    name: 'email.unsubscribed' | 'email.suppressed';
    reason: string;
    contactIds?: string[];
  }
): Promise<void> {
  const ids =
    i.contactIds ??
    (
      await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(
          and(
            isNull(contacts.deletedAt),
            sql`(${contacts.primaryEmail} = ${i.address} or ${i.address} = any(${contacts.emails}))`
          )
        )
    ).map((c) => c.id);
  for (const contactId of ids) {
    await emitEvent(tx, {
      name: i.name,
      tenantId: i.tenantId,
      actor: { type: 'system' },
      payload: { contactId, reason: i.reason }
    });
  }
}
