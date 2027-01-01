'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { IconLock } from '@tabler/icons-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect } from '@/components/ui/native-select';
import { sendReplyAction } from '@/app/dashboard/messages/inbox-actions';
import type { MessageTemplate, ThreadKey } from '@/server/inbox';

const MAX = 1000;

/** Reply box. One client key per attempt: a double click or a retry cannot send twice (SPEC-1-07-A4). */
export function ReplyBox({
  threadKey,
  templates,
  disabledReason
}: {
  threadKey: ThreadKey;
  templates: MessageTemplate[];
  /** Plain words for why sending is off (unknown number, outbound off, read only). */
  disabledReason: string | null;
}) {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [notice, setNotice] = useState<{
    tone: 'error' | 'ok';
    text: string;
  } | null>(null);
  const [pending, start] = useTransition();
  const key = useRef<string>(crypto.randomUUID());

  const send = () => {
    const text = body.trim();
    if (!text || pending) return;
    setNotice(null);
    start(async () => {
      const r = await sendReplyAction(threadKey, text, key.current);
      if (r.status === 'sent') {
        key.current = crypto.randomUUID();
        setBody('');
        setNotice({ tone: 'ok', text: 'Sent.' });
        router.refresh();
      } else {
        setNotice({ tone: 'error', text: r.message });
      }
    });
  };

  if (disabledReason) {
    return (
      <div className='bg-muted flex items-start gap-2 border-t p-4 text-sm'>
        <IconLock aria-hidden='true' className='mt-0.5 size-4 shrink-0' />
        <p role='status' className='min-w-0'>
          {disabledReason}
        </p>
      </div>
    );
  }
  return (
    <form
      className='border-t p-3'
      aria-label='Reply'
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {templates.length > 0 && (
        <div className='mb-2 flex flex-col gap-1 text-sm'>
          <label htmlFor='reply-template' className='font-medium'>
            Template
          </label>
          <NativeSelect
            id='reply-template'
            value=''
            onChange={(e) => {
              const t = templates.find((x) => x.id === e.target.value);
              if (t) setBody(t.body);
            }}
          >
            <option value=''>Insert a template</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      <label htmlFor='reply-body' className='mb-1 block text-sm font-medium'>
        Reply by text
      </label>
      <Textarea
        id='reply-body'
        value={body}
        maxLength={MAX}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send();
        }}
        aria-describedby='reply-count reply-notice'
      />
      <div className='mt-2 flex items-center justify-between gap-3'>
        <span id='reply-count' className='text-muted-foreground text-xs'>
          {body.length} of {MAX} characters
        </span>
        <Button type='submit' disabled={pending || body.trim().length === 0}>
          {pending ? 'Sending' : 'Send text'}
        </Button>
      </div>
      <p
        id='reply-notice'
        role='status'
        aria-live='polite'
        className={notice?.tone === 'error' ? 'text-destructive mt-2 text-sm' : 'mt-2 text-sm'}
      >
        {notice?.text ?? ''}
      </p>
    </form>
  );
}
