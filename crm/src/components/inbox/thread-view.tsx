import { cn } from '@/lib/utils';
import type { ThreadMessage } from '@/server/inbox';

const when = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short'
});
const STATUS: Record<string, string> = {
  queued: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  failed: 'Not sent',
  received: 'Received'
};

export function ThreadView({ messages }: { messages: ThreadMessage[] }) {
  if (messages.length === 0)
    return <p className='text-muted-foreground p-4 text-sm'>No messages yet.</p>;
  return (
    <ol aria-label='Messages' aria-live='polite' className='flex flex-col gap-3 p-4'>
      {messages.map((m) => {
        const out = m.direction === 'outbound';
        return (
          <li
            key={m.id}
            className={cn(
              'flex max-w-[85%] flex-col gap-1',
              out ? 'self-end items-end' : 'self-start'
            )}
          >
            <p
              className={cn(
                'rounded-lg px-3 py-2 text-sm whitespace-pre-wrap break-words',
                out ? 'bg-primary text-primary-foreground' : 'bg-secondary'
              )}
            >
              <span className='sr-only'>{out ? 'You: ' : 'Them: '}</span>
              {m.body}
              {m.hasMedia && (
                <em className='mt-1 block text-xs'>
                  Picture received. Viewing pictures is not available yet.
                </em>
              )}
            </p>
            <span className='text-muted-foreground text-xs'>
              <time dateTime={m.createdAt}>{when.format(new Date(m.createdAt))}</time>
              {out && ` · ${STATUS[m.status] ?? m.status}`}
              {m.errorMessage && ` · ${m.errorMessage}`}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
