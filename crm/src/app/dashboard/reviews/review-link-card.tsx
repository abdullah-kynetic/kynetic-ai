'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ReviewLinkResult } from './actions';

// SPEC-2-08 section 10: the "Your Google review link" settings card. The server checks the link's
// shape only; it never calls Google.
export function ReviewLinkCard({
  url,
  connectionStatus,
  canEdit,
  save
}: {
  url: string | null;
  connectionStatus: string;
  canEdit: boolean;
  save: (url: string) => Promise<ReviewLinkResult>;
}) {
  const [value, setValue] = useState(url ?? '');
  const [saved, setSaved] = useState(url);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const feedConnected = connectionStatus === 'connected';
  return (
    <section
      aria-labelledby='review-link-title'
      className='bg-card mt-4 grid gap-3 rounded-lg border p-4'
    >
      <h2 id='review-link-title' className='font-medium'>
        Your Google review link
      </h2>
      {connectionStatus === 'needs_reauth' ? (
        <p role='status' className='text-sm'>
          Reconnect Google to keep review numbers current.
        </p>
      ) : null}
      {!saved ? (
        <div className='text-sm'>
          <p>Add your Google review link. We send it to every customer after a job.</p>
          <ol className='text-muted-foreground mt-1 list-decimal pl-5'>
            <li>Find it in your Google Business Profile.</li>
            <li>Ask for reviews, then copy the link it gives you.</li>
          </ol>
        </div>
      ) : !feedConnected ? (
        <p className='text-muted-foreground text-sm'>
          Link saved. Review numbers are entered by hand until Google is connected.
        </p>
      ) : null}
      <form
        className='grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end'
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            setMsg(null);
            const r = await save(value).catch(
              () =>
                ({ ok: false, message: 'We could not save that. Nothing was changed.' }) as const
            );
            if (r.ok) {
              setSaved(r.url);
              setValue(r.url);
              setMsg({ ok: true, text: 'Saved. Open the link to check it.' });
            } else setMsg({ ok: false, text: r.message });
          });
        }}
      >
        <div className='grid gap-1'>
          <Label htmlFor='google-review-link'>Google review link</Label>
          <Input
            id='google-review-link'
            type='url'
            inputMode='url'
            maxLength={500}
            placeholder='https://g.page/r/…'
            value={value}
            disabled={!canEdit || pending}
            aria-describedby={msg && !msg.ok ? 'google-review-link-error' : undefined}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
        {canEdit ? (
          // Hover uses the brand's derived hover color, which keeps the label at 4.5:1 or more.
          // The default lighter mix drops white on a mid blue brand to 4.41:1 (WCAG 1.4.3).
          <Button
            type='submit'
            className='hover:bg-[var(--primary-hover,var(--primary))]'
            disabled={pending || !value.trim()}
          >
            Save link
          </Button>
        ) : null}
      </form>
      {msg ? (
        <p
          id={msg.ok ? undefined : 'google-review-link-error'}
          role={msg.ok ? 'status' : 'alert'}
          className={msg.ok ? 'text-sm' : 'text-destructive text-sm'}
        >
          {msg.text}
        </p>
      ) : null}
      {saved ? (
        <p className='text-sm'>
          <a href={saved} target='_blank' rel='noopener noreferrer' className='underline'>
            Open your review link
          </a>
        </p>
      ) : null}
      {!canEdit ? (
        <p className='text-muted-foreground text-sm'>Ask an owner to change the review link.</p>
      ) : null}
    </section>
  );
}
