import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { createInvoice, issueInvoice } from '@/server/invoices';
import { ctx, IDS } from './fixtures';
import { GATE_OPEN, LINE, newCustomer, NOON, type MoneyEnv } from './money';

// Shared by the collections tests (SPEC-3-09). Tenant A has the module on; invoices are issued at NOON
// (2026-10-26) and backdated to fall due on 2026-10-20, so they are six days overdue.

export const DUE_ON = '2026-10-20';
export const DAY = 86_400_000;

export async function enableCollections(env: MoneyEnv) {
  await env.tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled)
    values (${IDS.tenantA}, 'collections', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
}

export async function overdueInvoice(
  env: MoneyEnv,
  opts: { consent?: 'sms' | 'email' | null; total?: number } = {}
) {
  const contactId = await newCustomer(env, {
    consent: opts.consent === undefined ? 'email' : opts.consent
  });
  const inv = await createInvoice(
    ctx.ownerA(),
    { contactId, lines: [{ ...LINE, unitPriceMinor: opts.total ?? 100000 }] },
    { db: env.appDb }
  );
  const out = await issueInvoice(ctx.ownerA(), inv.invoice.id, {
    db: env.appDb,
    now: NOON,
    paymentsEnabled: true
  });
  await env.tdb.admin`update invoices set due_on = ${DUE_ON} where id = ${out.invoice.id}`;
  return out.invoice;
}

export function senders() {
  const email = new FakeEmailProvider();
  const sms = new FakeSmsProvider();
  return {
    email,
    sms,
    deps: (env: MoneyEnv, now: Date) => ({
      db: env.appDb,
      now,
      gate: GATE_OPEN,
      emailProvider: email,
      smsProvider: sms,
      flagEnabled: true
    })
  };
}

export const actionsFor = (env: MoneyEnv, invoiceId: string) =>
  env.tdb
    .admin`select a.id, a.step, a.status, a.channel, a.warning, a.retry_at, a.gate_decision, c.status as case_status
    from collection_actions a join collection_cases c on c.id = a.case_id
    where c.invoice_id = ${invoiceId} order by a.step`;
