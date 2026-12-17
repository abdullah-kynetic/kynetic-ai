import { and, inArray, isNotNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { invoices } from '../db/schema';
import { subscribe } from '../events';
import { registerWorker, scheduleRecurring } from '../jobs';
import { listScheduledTenants } from '../schedules';
import { withTenant } from '../tenancy';
import { runQuoteExpiry } from '../quotes/expire';
import { sendFirstReminder, sendReceipt } from './send';
import { registerScheduleSubscribers, runDateTriggers } from './schedules';

// SPEC-3-04 section 7, SPEC-3-05 sections 6-7, SPEC-3-06 section 4. One daily sweep covers quote
// expiry, date-triggered milestones and the opt-in first reminder. Receipts follow the payment event.
// Every send inside goes through the gate and is off unless INVOICES_SEND_ENABLED.

export const MONEY_SWEEP_CRON = '15 * * * *';

export async function runMoneySweep(deps: { db?: Db; now?: Date } = {}) {
  const now = deps.now ?? new Date();
  const expired = await runQuoteExpiry({ db: deps.db, now });
  let due = 0;
  let reminders = 0;
  for (const t of await listScheduledTenants({ db: deps.db })) {
    due += await runDateTriggers(t.tenantId, { db: deps.db, now });
    const open = await withTenant(
      { tenantId: t.tenantId, role: 'system' },
      (tx) =>
        tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(
            and(
              inArray(invoices.status, ['sent', 'viewed', 'partially_paid']),
              isNotNull(invoices.dueOn)
            )
          ),
      { db: deps.db }
    );
    for (const inv of open) {
      if ((await sendFirstReminder(t.tenantId, inv.id, { db: deps.db, now })) === 'sent')
        reminders += 1;
    }
  }
  return { expired, due, reminders };
}

export function registerMoneySubscribers(): void {
  registerScheduleSubscribers();
  subscribe(
    'invoice.payment_recorded',
    'invoice-receipt',
    async (env) => {
      const paymentId = env.payload.paymentId;
      if (typeof paymentId !== 'string') return;
      await sendReceipt(env.tenantId, paymentId);
    },
    { module: 'invoices' }
  );
}

export async function registerMoneyWorker(): Promise<void> {
  await registerWorker('money.sweep', async () => {
    await runMoneySweep();
  });
}

export async function scheduleMoneySweep(): Promise<void> {
  await scheduleRecurring('worker', 'money.sweep', MONEY_SWEEP_CRON, {}, 'money-sweep');
}
