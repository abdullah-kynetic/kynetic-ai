import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { missedCallTextbacks } from '../db/schema';
import { parseCallerChoice, type CallerChoice } from '../automations/message-rules';

const CHOICE_WINDOW_MS = 24 * 3_600_000;

/**
 * Called when a text comes in from a known contact. If the contact was just sent a missed-call text
 * and has not chosen yet, a clear reply (TEXT, MESSAGE or CALL) is recorded as their choice. A reply
 * of "CALL" also flags the call for a person. Record only: no AI voice or text behavior changes.
 */
export async function recordCallerChoiceFromReply(
  tx: Tx,
  contactId: string,
  body: string,
  now: Date = new Date()
): Promise<CallerChoice | null> {
  const choice = parseCallerChoice(body);
  if (!choice) return null;
  const [row] = await tx
    .select({ id: missedCallTextbacks.id })
    .from(missedCallTextbacks)
    .where(
      and(
        eq(missedCallTextbacks.contactId, contactId),
        eq(missedCallTextbacks.status, 'sent'),
        isNull(missedCallTextbacks.callerChoice),
        gte(missedCallTextbacks.createdAt, new Date(now.getTime() - CHOICE_WINDOW_MS).toISOString())
      )
    )
    .orderBy(desc(missedCallTextbacks.createdAt))
    .limit(1);
  if (!row) return null;
  await tx
    .update(missedCallTextbacks)
    .set({ callerChoice: choice, ...(choice === 'team' ? { flaggedForPerson: true } : {}) })
    .where(eq(missedCallTextbacks.id, row.id));
  return choice;
}
