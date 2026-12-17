'use client';

import { Button } from '@/components/ui/button';
import type { RecordingPolicy, RecordingPolicyVersion } from '@/server/calls/recording-policy';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveRecordingPolicyAction } from './actions';

const MODES: { value: RecordingPolicy['twoPartyMode']; label: string; help: string }[] = [
  {
    value: 'disclose_all',
    label: 'Say the disclosure on every call',
    help: 'Recommended. Everyone hears it, wherever they are.'
  },
  {
    value: 'disclose_two_party_only',
    label: 'Say it only to people in all-party consent states',
    help: 'Other callers are not told.'
  },
  {
    value: 'no_recording_two_party',
    label: 'Do not record people in all-party consent states',
    help: 'Calls with them are never recorded.'
  }
];
const RETENTION = [7, 14, 30, 60, 90, 180, 365];

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
}

export function RecordingPolicyForm({
  initial,
  hasPolicy,
  history,
  platformEnabled
}: {
  initial: RecordingPolicy;
  hasPolicy: boolean;
  history: RecordingPolicyVersion[];
  platformEnabled: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initial.recordingEnabled);
  const [text, setText] = useState(initial.disclosureText);
  const [mode, setMode] = useState(initial.twoPartyMode);
  const [days, setDays] = useState(initial.recordingRetentionDays);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setStatus(null);
    start(async () => {
      const r = await saveRecordingPolicyAction({
        recordingEnabled: enabled,
        disclosureText: text,
        twoPartyMode: mode,
        recordingRetentionDays: days
      });
      if (!r.ok) return setStatus({ ok: false, text: r.message });
      setStatus({
        ok: true,
        text: r.changed ? `Saved as version ${r.version}.` : 'Nothing changed.'
      });
      router.refresh();
    });
  };

  return (
    <div className='flex w-full max-w-2xl flex-col gap-6'>
      {!platformEnabled && (
        <div role='status' className='bg-card rounded-xl border p-4 text-sm'>
          <strong>Recording is switched off.</strong> Recording is off until your account is
          approved for it. You can still set the disclosure and retention now.
        </div>
      )}
      <form
        onSubmit={save}
        className='bg-card flex flex-col gap-5 rounded-[var(--radius-card)] border p-4 sm:p-5'
      >
        {status && (
          <div
            role={status.ok ? 'status' : 'alert'}
            className={
              status.ok
                ? 'rounded-lg border p-3 text-sm'
                : 'border-destructive/40 bg-destructive/10 text-destructive rounded-lg border p-3 text-sm'
            }
          >
            {status.text}
          </div>
        )}
        <label className='flex min-h-11 items-center gap-3 text-sm'>
          <input
            type='checkbox'
            checked={enabled && platformEnabled}
            disabled={pending || !platformEnabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          Record calls
        </label>

        <div className='flex flex-col gap-2'>
          <label htmlFor='disclosure-text' className='text-sm font-medium'>
            Disclosure said at the start of each call
          </label>
          <textarea
            id='disclosure-text'
            className='min-h-24 rounded-lg border p-3 text-sm'
            value={text}
            maxLength={600}
            required
            disabled={pending}
            onChange={(e) => setText(e.target.value)}
            aria-describedby='disclosure-help'
          />
          <p id='disclosure-help' className='text-muted-foreground text-xs'>
            {hasPolicy && initial.disclosureVersion
              ? `Current version ${initial.disclosureVersion}. Changing the words makes a new version.`
              : 'No version saved yet.'}
          </p>
          <div className='rounded-lg border p-3 text-sm'>
            <span className='text-muted-foreground block text-xs'>Preview</span>
            <q>{text.trim() || 'Add the words to say.'}</q>
          </div>
        </div>

        <fieldset className='flex flex-col gap-2'>
          <legend className='pb-1 text-sm font-medium'>Callers in all-party consent states</legend>
          {MODES.map((m) => (
            <label key={m.value} className='flex min-h-11 items-start gap-3 text-sm'>
              <input
                type='radio'
                name='two-party-mode'
                value={m.value}
                checked={mode === m.value}
                disabled={pending}
                onChange={() => setMode(m.value)}
                className='mt-1'
              />
              <span>
                {m.label}
                <span className='text-muted-foreground block text-xs'>{m.help}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className='flex flex-col gap-2'>
          <label htmlFor='retention-days' className='text-sm font-medium'>
            Keep recordings for
          </label>
          <select
            id='retention-days'
            className='min-h-11 w-48 rounded-lg border px-3 text-sm'
            value={days}
            disabled={pending}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {RETENTION.map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </div>

        <div>
          <Button type='submit' disabled={pending}>
            Save recording settings
          </Button>
        </div>
      </form>

      <section aria-labelledby='history-heading' className='flex flex-col gap-2'>
        <h2 id='history-heading' className='text-base font-medium'>
          Disclosure history
        </h2>
        {history.length === 0 ? (
          <p className='text-muted-foreground text-sm'>No changes saved yet.</p>
        ) : (
          <div className='overflow-x-auto rounded-lg border'>
            <table className='w-full text-left text-sm'>
              <thead>
                <tr className='border-b'>
                  <th scope='col' className='p-2 font-medium'>
                    Saved
                  </th>
                  <th scope='col' className='p-2 font-medium'>
                    Version
                  </th>
                  <th scope='col' className='p-2 font-medium'>
                    Recording
                  </th>
                  <th scope='col' className='p-2 font-medium'>
                    Words
                  </th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={`${h.version}-${h.changedAt}`} className='border-b last:border-0'>
                    <td className='p-2 whitespace-nowrap'>{when(h.changedAt)}</td>
                    <td className='p-2 font-mono text-xs'>{h.version}</td>
                    <td className='p-2'>{h.recordingEnabled ? 'On' : 'Off'}</td>
                    <td className='p-2'>{h.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
