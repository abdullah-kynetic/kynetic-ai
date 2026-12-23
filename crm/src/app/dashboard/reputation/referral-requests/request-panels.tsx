'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { notify } from '@/lib/notify';
import type { ReferralSettings } from '@/server/referral-requests/types';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { askAction, markHappyAction, saveSettingsAction, unmarkHappyAction } from './actions';

type Audience = { contactId: string; contactName: string; note: string }[];
type Option = { id: string; name: string };

const REASON: Record<string, string> = {
  not_in_audience: 'not on your list',
  not_past_client: 'no finished job yet',
  no_documented_consent: 'no recorded consent for text or email',
  opted_out: 'opted out',
  consent_revoked: 'consent withdrawn',
  internal_dnc: 'on the do-not-contact list',
  window: 'already asked recently',
  no_contact: 'contact not found'
};

export function RequestPanels({
  audience,
  contacts,
  settings
}: {
  audience: Audience;
  contacts: Option[];
  settings: ReferralSettings;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [contactId, setContactId] = useState(contacts[0]?.id ?? '');
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [form, setForm] = useState(settings);

  const run = (
    fn: () => Promise<{ ok: boolean; error?: { message: string } } & object>,
    done: string
  ) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        notify.error(('error' in r && r.error?.message) || 'Something went wrong');
        return;
      }
      notify.success(done);
      router.refresh();
    });

  const ask = () =>
    start(async () => {
      const r = await askAction(picked);
      if (!r.ok) {
        notify.error(r.error.message);
        return;
      }
      const queued = r.outcomes.filter((o) => o.status === 'queued').length;
      const refused = r.outcomes.filter((o) => o.status === 'refused');
      if (queued) notify.success(`${queued} request${queued === 1 ? '' : 's'} queued`);
      for (const o of refused)
        if (o.status === 'refused')
          notify.error(
            `${audience.find((a) => a.contactId === o.contactId)?.contactName ?? 'Contact'}: ${REASON[o.reason] ?? o.reason}`
          );
      setPicked([]);
      router.refresh();
    });

  return (
    <div className='grid gap-4 lg:grid-cols-2'>
      <section aria-labelledby='rr-list' className='bg-card rounded-lg border p-4'>
        <h2 id='rr-list' className='text-lg font-medium'>
          Happy past customers
        </h2>
        <p className='text-muted-foreground mt-1 text-sm'>
          You choose who to ask. Each person must have a finished job and a recorded OK to be
          contacted.
        </p>
        <form
          className='mt-3 flex flex-col gap-2'
          onSubmit={(e) => {
            e.preventDefault();
            run(() => markHappyAction(contactId, note), 'Added to your list');
            setNote('');
          }}
        >
          <label htmlFor='rr-contact' className='flex flex-col gap-1 text-sm'>
            <span>Customer</span>
            <NativeSelect
              id='rr-contact'
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
            >
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label htmlFor='rr-note' className='flex flex-col gap-1 text-sm'>
            <span>Why they are a good one to ask (optional)</span>
            <Input
              id='rr-note'
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button type='submit' variant='outline' disabled={pending || !contactId}>
            Add to list
          </Button>
        </form>
        {!audience.length ? (
          <p className='text-muted-foreground mt-4 text-sm'>No one on your list yet.</p>
        ) : (
          <>
            <ul className='mt-4 flex flex-col gap-2'>
              {audience.map((a) => (
                <li key={a.contactId} className='flex items-center justify-between gap-2'>
                  <label className='flex min-h-11 items-center gap-2 text-sm'>
                    <input
                      type='checkbox'
                      checked={picked.includes(a.contactId)}
                      onChange={(e) =>
                        setPicked(
                          e.target.checked
                            ? [...picked, a.contactId]
                            : picked.filter((x) => x !== a.contactId)
                        )
                      }
                    />
                    <span>
                      {a.contactName}
                      {a.note && (
                        <span className='text-muted-foreground block text-xs'>{a.note}</span>
                      )}
                    </span>
                  </label>
                  <Button
                    variant='ghost'
                    disabled={pending}
                    onClick={() =>
                      run(() => unmarkHappyAction(a.contactId), 'Removed from your list')
                    }
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
            <Button
              className='mt-3'
              disabled={pending || !picked.length || picked.length > 25}
              onClick={ask}
            >
              Ask {picked.length || ''} selected
            </Button>
          </>
        )}
      </section>

      <section aria-labelledby='rr-settings' className='bg-card rounded-lg border p-4'>
        <h2 id='rr-settings' className='text-lg font-medium'>
          How it works
        </h2>
        <form
          className='mt-3 flex flex-col gap-3'
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveSettingsAction({
                  ...form,
                  messageTemplate: form.messageTemplate?.trim() || null
                }),
              'Settings saved'
            );
          }}
        >
          <label htmlFor='rr-min' className='flex flex-col gap-1 text-sm'>
            <span>Days after a finished job before asking</span>
            <Input
              id='rr-min'
              type='number'
              min={0}
              max={365}
              value={form.minDaysSinceJob}
              onChange={(e) => setForm({ ...form, minDaysSinceJob: Number(e.target.value) })}
            />
          </label>
          <label htmlFor='rr-window' className='flex flex-col gap-1 text-sm'>
            <span>Days before the same person can be asked again</span>
            <Input
              id='rr-window'
              type='number'
              min={30}
              max={730}
              value={form.windowDays}
              onChange={(e) => setForm({ ...form, windowDays: Number(e.target.value) })}
            />
          </label>
          <label htmlFor='rr-channel' className='flex flex-col gap-1 text-sm'>
            <span>How to reach them</span>
            <NativeSelect
              id='rr-channel'
              value={form.channelPreference}
              onChange={(e) =>
                setForm({
                  ...form,
                  channelPreference: e.target.value as ReferralSettings['channelPreference']
                })
              }
            >
              <option value='sms_then_email'>Text first, then email</option>
              <option value='email_then_sms'>Email first, then text</option>
              <option value='sms'>Text only</option>
              <option value='email'>Email only</option>
            </NativeSelect>
          </label>
          <label htmlFor='rr-template' className='flex flex-col gap-1 text-sm'>
            <span>
              Your own wording (optional, use {'{first_name}'} and {'{business}'})
            </span>
            <Textarea
              id='rr-template'
              maxLength={400}
              value={form.messageTemplate ?? ''}
              onChange={(e) => setForm({ ...form, messageTemplate: e.target.value })}
            />
          </label>
          <Button type='submit' disabled={pending}>
            Save
          </Button>
        </form>
      </section>
    </div>
  );
}
