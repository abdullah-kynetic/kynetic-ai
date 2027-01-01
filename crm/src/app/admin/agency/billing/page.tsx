import { agencyDate, agencyBillingCycle } from '@/components/agency/format';
import { AgencyEmptyState } from '@/components/agency/page';
import { StatusPill, type Tone } from '@/components/ui/status-pill';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { AgencySubmitButton as Button } from '@/components/agency/motion';
import { Input } from '@/components/ui/input';
import { agencyCaller } from '../caller';
import { getAgencyWorkspace, listAgencyLeads } from '@/server/agency';
import { getAgencyBilling } from '@/server/agency/billing';
import { AgencyWorkspaceMissing } from '../workspace-missing';
import { productionSimulationRefused } from '@/server/agency/production-guard';
import {
  saveTermsAction,
  createInvoiceAction,
  dunningAction,
  simulateInvoiceAction
} from './actions';
export const dynamic = 'force-dynamic';
const invoiceTone: Record<string, Tone> = {
  draft: 'neutral',
  open: 'attention',
  past_due: 'alert',
  paid: 'gain'
};
const invoiceWord: Record<string, string> = {
  draft: 'Draft',
  open: 'Open',
  past_due: 'Past due',
  paid: 'Paid'
};
const usd = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
export default async function AgencyBilling({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const caller = await agencyCaller();
  if (!(await getAgencyWorkspace(caller)))
    return <AgencyWorkspaceMissing pageTitle='Agency billing' />;
  const [{ leads }, data, q] = await Promise.all([
    listAgencyLeads(caller),
    getAgencyBilling(caller),
    searchParams
  ]);
  const deals = leads.flatMap((l) => (l.deal ? [{ id: l.deal.dealId, name: l.firstName }] : []));
  return (
    <div className='space-y-6'>
      <p className='text-muted-foreground text-sm'>
        Custom USD deal terms, invoice drafts and reminder drafts. Saving stays local. This page
        does not charge a card or call Stripe.
      </p>
      {q.error && (
        <p role='alert'>
          {q.error === 'blocked'
            ? 'Live charges and delivery are blocked. Nothing was sent or charged. Terms, drafts and reminders can still be saved.'
            : q.error === 'invoice'
              ? 'That billing period already has an invoice with different terms.'
              : q.error === 'reminder'
                ? 'The reminder draft could not be saved. Nothing was sent.'
                : 'Check the amounts. Installments must add up to the setup fee.'}
        </p>
      )}
      <div className='agency-columns'>
        <form action={saveTermsAction} className='agency-form'>
          <h2 className='font-medium'>Deal pricing</h2>
          <label>
            Deal
            <select name='dealId' required>
              {deals.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor='billing-setup'>
            Setup fee (USD)
            <Input
              id='billing-setup'
              name='setup'
              required
              placeholder='Enter agreed fee'
              inputMode='decimal'
            />
          </label>
          <label htmlFor='billing-monthly'>
            Optional monthly fee (USD)
            <Input id='billing-monthly' name='monthly' inputMode='decimal' />
          </label>
          <label htmlFor='billing-installments'>
            Optional setup installments (USD, comma separated)
            <Input
              id='billing-installments'
              name='installments'
              placeholder='Amounts must total the setup fee'
            />
          </label>
          <Button type='submit' disabled={!deals.length}>
            Save deal terms
          </Button>
        </form>

        <form action={createInvoiceAction} className='agency-form'>
          <h2 className='font-medium'>Create invoice draft</h2>
          <label>
            Deal
            <select name='dealId' required>
              {data.terms.map((t) => (
                <option key={t.deal_id} value={t.deal_id}>
                  {deals.find((d) => d.id === t.deal_id)?.name ?? 'Deal'}
                </option>
              ))}
            </select>
          </label>
          <label>
            Fee
            <select name='kind'>
              <option value='setup'>Setup</option>
              <option value='monthly'>Monthly</option>
            </select>
          </label>
          <label htmlFor='billing-installment'>
            Setup installment number
            <select id='billing-installment' name='installment' defaultValue='0'>
              {Array.from({ length: 12 }, (_, index) => (
                <option key={index} value={index}>
                  Installment {index + 1}
                </option>
              ))}
            </select>
          </label>
          <p className='text-sm'>
            Choose the first installment when the setup fee is paid in full.
          </p>
          <label htmlFor='billing-period'>
            Monthly billing period
            <Input id='billing-period' name='period' type='month' />
          </label>
          <label htmlFor='billing-dueOn'>
            Due date
            <Input id='billing-dueOn' name='dueOn' type='date' required />
          </label>
          <Button type='submit' disabled={!data.terms.length}>
            Create draft
          </Button>
        </form>
      </div>
      <section className='space-y-3' aria-label='Agreed draft terms'>
        <h2 className='font-medium'>Agreed draft terms</h2>
        {data.terms.length === 0 ? (
          <AgencyEmptyState
            title='No deal terms yet'
            description='Pick a deal and save its setup and monthly fee. Nothing is charged.'
          />
        ) : (
          <div className='bg-card overflow-hidden rounded-[var(--radius-card)] border'>
            <Table scrollLabel='Agreed deal terms'>
              <TableHeader className='bg-surface-sunken'>
                <TableRow>
                  <TableHead>Deal</TableHead>
                  <TableHead>Setup</TableHead>
                  <TableHead>Monthly</TableHead>
                  <TableHead>Installments</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.terms.map((t) => (
                  <TableRow key={t.deal_id}>
                    <TableCell className='font-medium'>
                      {t.deal_title ?? deals.find((d) => d.id === t.deal_id)?.name ?? 'Deal'}
                    </TableCell>
                    <TableCell className='tabular-nums'>{usd(t.setup_cents)}</TableCell>
                    <TableCell className='tabular-nums'>
                      {t.monthly_cents ? `${usd(t.monthly_cents)} / month` : 'No recurring fee'}
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      {t.installments.map(usd).join(', ') || 'None'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
      <section className='agency-ledger my-8 space-y-3'>
        <h2 className='font-medium'>Invoices — stub ledger</h2>
        {!data.invoices.length && (
          <AgencyEmptyState
            title='No invoice drafts yet'
            description='Save deal terms, then create a setup or monthly invoice draft. No payment is collected.'
          />
        )}
        {data.invoices.map((i) => (
          <article key={i.id} className='agency-panel space-y-4'>
            <p>
              {agencyBillingCycle(i.cycle_key)} · <strong>{usd(i.amount_cents)}</strong> ·{' '}
              <StatusPill tone={invoiceTone[i.status] ?? 'neutral'}>
                {invoiceWord[i.status] ?? i.status}
              </StatusPill>{' '}
              · Due <time dateTime={String(i.due_on)}>{agencyDate(String(i.due_on))}</time>
            </p>
            {!productionSimulationRefused() && (
              <div className='flex flex-wrap gap-3'>
                {(['invoice.finalized', 'invoice.paid', 'invoice.payment_failed'] as const).map(
                  (type) => (
                    <form
                      key={type}
                      action={simulateInvoiceAction.bind(null, i.id, i.amount_cents, type)}
                    >
                      <Button type='submit' variant='outline'>
                        Simulate {type.replace('invoice.', '').replaceAll('_', ' ')}
                      </Button>
                    </form>
                  )
                )}
              </div>
            )}
          </article>
        ))}
      </section>
      <section className='bg-card my-6 space-y-3 rounded-[var(--radius-card)] border p-5'>
        <h2 className='font-medium'>Overdue reminder drafts</h2>
        <form action={dunningAction}>
          <Button type='submit' variant='outline'>
            Draft overdue reminders
          </Button>
        </form>
        {data.reminders.map((d) => (
          <p key={d.id}>{d.body}</p>
        ))}
        <p>Review drafts before any future manual delivery. Nothing is sent or charged.</p>
      </section>
    </div>
  );
}
