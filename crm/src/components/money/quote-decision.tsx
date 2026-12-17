'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usd } from './format';

type Phase = 'form' | 'saving' | 'accepted' | 'declined' | 'closed' | 'error';

/** Accept form: name, "I agree" checkbox, total shown, sticky 44 px button on a phone. Never auto-submits. */
export function QuoteDecision({ token, totalMinor }: { token: string; totalMinor: number }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [agree, setAgree] = useState(false);
  const [phase, setPhase] = useState<Phase>('form');
  const [message, setMessage] = useState('');

  async function send(path: 'accept' | 'decline') {
    setPhase('saving');
    try {
      const res = await fetch(`/api/public/quotes/${encodeURIComponent(token)}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(path === 'accept' ? { name, email: email || null, agree: true } : {})
      });
      const body = (await res.json()) as { result?: { status: string } };
      const status = body.result?.status;
      if (!res.ok || !status) throw new Error('failed');
      if (status === 'accepted' || status === 'already_accepted') setPhase('accepted');
      else if (status === 'declined') setPhase('declined');
      else {
        setMessage(
          status === 'expired' ? 'This quote has expired.' : 'This quote can no longer be answered.'
        );
        setPhase('closed');
      }
    } catch {
      setMessage('We could not save your answer. Please try again.');
      setPhase('error');
    }
  }

  if (phase === 'accepted')
    return (
      <p role='status' className='font-medium'>
        Thank you. Your acceptance is recorded.
      </p>
    );
  if (phase === 'declined')
    return (
      <p role='status' className='font-medium'>
        You declined this quote.
      </p>
    );
  if (phase === 'closed')
    return (
      <p role='status' className='font-medium'>
        {message}
      </p>
    );

  return (
    <form
      className='grid gap-4'
      onSubmit={(e) => {
        e.preventDefault();
        void send('accept');
      }}
    >
      <div className='grid gap-1'>
        <label htmlFor='accept-name' className='text-sm font-medium'>
          Your full name
        </label>
        <Input
          id='accept-name'
          name='name'
          autoComplete='name'
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className='grid gap-1'>
        <label htmlFor='accept-email' className='text-sm font-medium'>
          Email for your copy (optional)
        </label>
        <Input
          id='accept-email'
          name='email'
          type='email'
          autoComplete='email'
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <label className='flex min-h-11 items-start gap-3 text-sm'>
        <input
          type='checkbox'
          className='mt-1 size-5'
          checked={agree}
          onChange={(e) => setAgree(e.target.checked)}
        />
        <span>I agree to these terms and accept this quote for {usd(totalMinor)}.</span>
      </label>
      {phase === 'error' ? (
        <p role='alert' className='text-alert text-sm'>
          {message}
        </p>
      ) : null}
      <div className='bg-background/95 sticky bottom-0 -mx-4 flex flex-col gap-2 border-t p-4 sm:static sm:mx-0 sm:flex-row sm:border-0 sm:p-0'>
        <Button
          type='submit'
          className='min-h-11 flex-1'
          disabled={!agree || name.trim().length === 0 || phase === 'saving'}
        >
          {phase === 'saving' ? 'Saving…' : `Accept quote for ${usd(totalMinor)}`}
        </Button>
        <Button
          type='button'
          variant='outline'
          className='min-h-11'
          disabled={phase === 'saving'}
          onClick={() => void send('decline')}
        >
          Decline
        </Button>
      </div>
    </form>
  );
}
