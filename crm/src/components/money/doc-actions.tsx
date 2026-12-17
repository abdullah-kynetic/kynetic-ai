'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { callApi, toMinor } from './api-client';
import { usd } from './format';

function Field({ text, children }: { text: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className='grid gap-1 text-sm'>
      <label htmlFor={id}>{text}</label>
      {children(id)}
    </div>
  );
}

function useAct() {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function act(
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
    after?: (data: unknown) => string | void
  ) {
    setBusy(true);
    setMsg('');
    const res = await callApi(path, 'POST', body ?? {}, headers);
    setBusy(false);
    if (!res.ok) return setMsg(res.message);
    const note = after?.(res.data);
    if (note) setMsg(note);
    router.refresh();
  }
  return { msg, busy, act };
}

const outcome = (data: unknown): string | void => {
  const r = (data as { result?: { status?: string; reason?: string } }).result;
  if (r?.status === 'blocked')
    return `Not sent: ${r.reason ?? 'blocked'}. Nothing went to the customer.`;
  if (r?.status === 'failed') return 'The send failed. Nothing went to the customer.';
  if (r?.status === 'sent') return 'Sent.';
};

export function QuoteActions({
  id,
  status,
  sendEnabled
}: {
  id: string;
  status: string;
  sendEnabled: boolean;
}) {
  const { msg, busy, act } = useAct();
  return (
    <div className='grid gap-2'>
      <div className='flex flex-wrap gap-2'>
        {status === 'draft' ? (
          <>
            <Button
              className='min-h-11'
              disabled={busy || !sendEnabled}
              onClick={() =>
                act(`/api/quotes/${id}/send`, { channel: 'email' }, undefined, outcome)
              }
            >
              Send by email
            </Button>
            <Button
              className='min-h-11'
              variant='outline'
              disabled={busy || !sendEnabled}
              onClick={() => act(`/api/quotes/${id}/send`, { channel: 'sms' }, undefined, outcome)}
            >
              Send by text
            </Button>
          </>
        ) : null}
        {['draft', 'sent', 'viewed'].includes(status) ? (
          <Button
            className='min-h-11'
            variant='outline'
            disabled={busy}
            onClick={() => act(`/api/quotes/${id}/void`)}
          >
            Void quote
          </Button>
        ) : null}
      </div>
      {!sendEnabled && status === 'draft' ? (
        <p className='text-muted-foreground text-sm'>
          Sending is switched off for now. The quote stays a draft.
        </p>
      ) : null}
      {msg ? (
        <p role='status' className='text-sm'>
          {msg}
        </p>
      ) : null}
    </div>
  );
}

export function InvoiceActions({
  id,
  status,
  sendEnabled,
  isOwner
}: {
  id: string;
  status: string;
  sendEnabled: boolean;
  isOwner: boolean;
}) {
  const { msg, busy, act } = useAct();
  return (
    <div className='grid gap-2'>
      <div className='flex flex-wrap gap-2'>
        {status === 'draft' ? (
          <Button
            className='min-h-11'
            disabled={busy}
            onClick={() => act(`/api/invoices/${id}/issue`)}
          >
            Issue invoice
          </Button>
        ) : null}
        {['sent', 'viewed', 'partially_paid', 'overdue', 'issued'].includes(status) ? (
          <>
            <Button
              className='min-h-11'
              disabled={busy || !sendEnabled}
              onClick={() =>
                act(`/api/invoices/${id}/send`, { channel: 'email' }, undefined, outcome)
              }
            >
              Send by email
            </Button>
            <Button
              className='min-h-11'
              variant='outline'
              disabled={busy || !sendEnabled}
              onClick={() =>
                act(`/api/invoices/${id}/send`, { channel: 'sms' }, undefined, outcome)
              }
            >
              Send by text
            </Button>
          </>
        ) : null}
        {isOwner && status !== 'void' ? (
          <Button
            className='min-h-11'
            variant='outline'
            disabled={busy}
            onClick={() => act(`/api/invoices/${id}/void`)}
          >
            Void invoice
          </Button>
        ) : null}
      </div>
      {!sendEnabled ? (
        <p className='text-muted-foreground text-sm'>Sending is switched off for now.</p>
      ) : null}
      {msg ? (
        <p role='status' className='text-sm'>
          {msg}
        </p>
      ) : null}
    </div>
  );
}

/** Record payment dialog (inline). The idempotency key is made once per open form, so a double click records once. */
export function RecordPayment({ id, balanceMinor }: { id: string; balanceMinor: number }) {
  const { msg, busy, act } = useAct();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [key] = useState(() => `manual-${crypto.randomUUID()}`);
  const minor = toMinor(amount);
  if (!open)
    return (
      <Button
        className='min-h-11 justify-self-start'
        variant='outline'
        onClick={() => setOpen(true)}
      >
        Record a payment
      </Button>
    );
  return (
    <form
      className='grid max-w-md gap-3 rounded-lg border p-4'
      onSubmit={(e) => {
        e.preventDefault();
        if (minor && minor <= balanceMinor)
          void act(`/api/invoices/${id}/payments`, {
            amountMinor: minor,
            method,
            reference: reference || null,
            idempotencyKey: key
          });
      }}
    >
      <p className='text-sm'>
        Recorded by you, not verified automatically. Balance {usd(balanceMinor)}.
      </p>
      <Field text='Amount'>
        {(id) => (
          <Input
            id={id}
            inputMode='decimal'
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
      </Field>
      <Field text='Method'>
        {(id) => (
          <select
            id={id}
            className='border-input min-h-11 rounded-md border bg-transparent px-3'
            value={method}
            onChange={(e) => setMethod(e.target.value)}
          >
            {['cash', 'check', 'bank', 'card', 'other'].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field text='Reference (optional)'>
        {(id) => <Input id={id} value={reference} onChange={(e) => setReference(e.target.value)} />}
      </Field>
      {minor && minor > balanceMinor ? (
        <p role='alert' className='text-alert text-sm'>
          That is more than the balance.
        </p>
      ) : null}
      {msg ? (
        <p role='alert' className='text-alert text-sm'>
          {msg}
        </p>
      ) : null}
      <Button type='submit' className='min-h-11' disabled={busy || !minor || minor > balanceMinor}>
        Record payment
      </Button>
    </form>
  );
}

/** Refund dialog: repeats the customer and the amount and makes the owner type the amount. */
export function RefundForm({
  id,
  payment,
  customer
}: {
  id: string;
  payment: { id: string; amountMinor: number };
  customer: string;
}) {
  const { msg, busy, act } = useAct();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [key] = useState(() => `refund-${crypto.randomUUID()}`);
  const minor = toMinor(amount);
  const confirmed = minor !== null && toMinor(typed) === minor;
  if (!open)
    return (
      <Button className='min-h-11' variant='outline' onClick={() => setOpen(true)}>
        Refund {usd(payment.amountMinor)} payment
      </Button>
    );
  return (
    <form
      className='grid max-w-md gap-3 rounded-lg border p-4'
      onSubmit={(e) => {
        e.preventDefault();
        if (minor && confirmed)
          void act(`/api/invoices/${id}/refunds`, {
            paymentId: payment.id,
            amountMinor: minor,
            confirmAmountMinor: minor,
            reason,
            idempotencyKey: key
          });
      }}
    >
      <p className='text-sm'>
        Refund to {customer || 'the customer'} from a {usd(payment.amountMinor)} payment.
      </p>
      <Field text='Amount to refund'>
        {(id) => (
          <Input
            id={id}
            inputMode='decimal'
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
      </Field>
      <Field text='Type the amount again to confirm'>
        {(id) => (
          <Input
            id={id}
            inputMode='decimal'
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        )}
      </Field>
      <Field text='Reason'>
        {(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
      {msg ? (
        <p role='alert' className='text-alert text-sm'>
          {msg}
        </p>
      ) : null}
      <Button type='submit' className='min-h-11' disabled={busy || !confirmed || !reason.trim()}>
        Refund {minor ? usd(minor) : ''}
      </Button>
    </form>
  );
}
